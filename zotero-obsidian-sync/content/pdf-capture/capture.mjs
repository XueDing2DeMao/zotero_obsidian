// All PDF.js objects, DOM objects and render options live in this same window.
// Only JSON strings cross the boundary to the plugin. No reader/private APIs.
const token = location.hash.slice(1);
const reply = value => parent.postMessage(JSON.stringify({ ...value, token }), '*');
let loading, renderTask, busy = false;
addEventListener('unload', () => {
  renderTask?.cancel();
  void loading?.destroy();
});

async function renderCrop(page, bounds, maxEdge) {
  const length = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]) * page.userUnit;
  const scale = Math.min(4, maxEdge / length);
  const viewport = page.getViewport({ scale });
  const r = viewport.convertToViewportRectangle(bounds);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(Math.abs(r[2] - r[0]));
  canvas.height = Math.ceil(Math.abs(r[3] - r[1]));
  try {
    renderTask = page.render({ canvasContext: canvas.getContext('2d'),
      viewport: page.getViewport({ scale, offsetX: -Math.min(r[0], r[2]), offsetY: -Math.min(r[1], r[3]) }),
      annotationMode: 0, background: 'rgb(255,255,255)' });
    await renderTask.promise;
    return canvas.toDataURL('image/png');
  } finally {
    renderTask = undefined;
    canvas.width = canvas.height = 0;
  }
}

addEventListener('message', async event => {
  if ((event.source !== null && event.source !== parent) || typeof event.data !== 'string' || busy) return;
  let request;
  try { request = JSON.parse(event.data); } catch { return; }
  if (!['capture', 'scan'].includes(request.type) || !token || request.token !== token) return;
  busy = true;
  const images = [];
  const hints = [];
  let phase = 'module';
  try {
    const pdfjs = await import('./pdf.mjs');
    const { getDocument, GlobalWorkerOptions } = pdfjs;
    const layout = request.exactCrop || request.type === 'scan' ? null : await import('./script-layout.mjs');
    GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.mjs', import.meta.url).href;
    phase = 'render';
    // Decode large documents in chunks and give the reader time to handle input.
    const encoded = request.pdf;
    const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
    const data = new Uint8Array(encoded.length / 4 * 3 - padding);
    const chunk = 512 * 1024;
    for (let i = 0; i < encoded.length; i += chunk) {
      const binary = atob(encoded.slice(i, i + chunk));
      const offset = i / 4 * 3;
      for (let j = 0; j < binary.length; j++) data[offset + j] = binary.charCodeAt(j);
      if (i + chunk < encoded.length) await new Promise(resolve => setTimeout(resolve, 0));
    }
    loading = getDocument({ data, isEvalSupported: false, useSystemFonts: false,
      cMapUrl: new URL('./cmaps/', import.meta.url).href, cMapPacked: true,
      standardFontDataUrl: new URL('./standard_fonts/', import.meta.url).href });
    const pdf = await loading.promise;
    if (request.type === 'scan') {
      const { detectPageFigures } = await import('./figures.mjs');
      const figures = [], labels = await pdf.getPageLabels();
      const range = request.publicationPages;
      const first = range && range[1] - range[0] + 1 === pdf.numPages ? range[0] : null;
      for (let n = 1; n <= pdf.numPages; n++) {
        reply({ type: 'scan-progress', page: n, total: pdf.numPages });
        const page = await pdf.getPage(n);
        try {
          const found = await detectPageFigures(page, n - 1, labels?.[n - 1], pdfjs, first ? String(first + n - 1) : undefined);
          for (const figure of found) {
            let thumbnail = '';
            try { thumbnail = await renderCrop(page, figure.rect, 420); }
            catch { /* Keep the candidate available if its thumbnail fails. */ }
            figures.push({ ...figure, thumbnail });
          }
        } finally { page.cleanup(); }
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      await loading.destroy();
      loading = undefined;
      reply({ type: 'capture-result', figures });
      return;
    }
    for (const region of request.regions) {
      if (!Number.isInteger(region.pageIndex) || region.pageIndex < 0 || region.pageIndex >= pdf.numPages) throw new Error('page');
      const page = await pdf.getPage(region.pageIndex + 1);
      // Text geometry is optional: scanned PDFs still go through vision.
      if (layout) {
        try { hints.push(...layout.scriptHints((await page.getTextContent()).items, region.rects)); } catch {}
      }
      const padX = request.exactCrop ? 0 : 8;
      const padY = request.exactCrop ? 0 : 10;
      const [px1, py1, px2, py2] = page.view;
      const bounds = [Math.max(px1, Math.min(...region.rects.map(r => r[0])) - padX),
        Math.max(py1, Math.min(...region.rects.map(r => r[1])) - padY),
        Math.min(px2, Math.max(...region.rects.map(r => r[2])) + padX),
        Math.min(py2, Math.max(...region.rects.map(r => r[3])) + padY)];
      if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) throw new Error('bounds');
      try { images.push(await renderCrop(page, bounds, 3200)); }
      finally {
        page.cleanup();
      }
    }
    // Finish worker cleanup before the host removes this frame on receiving the result.
    await loading.destroy();
    loading = undefined;
    reply({ type: 'capture-result', images, scriptHints: hints });
  } catch (error) {
    reply({ type: 'capture-error', code: error?.name === 'PasswordException' ? 'password' : phase });
  } finally {
    await loading?.destroy();
    loading = undefined;
  }
});
reply({ type: 'capture-ready' });
