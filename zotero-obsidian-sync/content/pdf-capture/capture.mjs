// All PDF.js objects, DOM objects and render options live in this same window.
// Only JSON strings cross the boundary to the plugin. No reader/private APIs.
const token = location.hash.slice(1);
const reply = value => parent.postMessage(JSON.stringify({ ...value, token }), '*');
let loading, renderTask, busy = false;
addEventListener('unload', () => {
  renderTask?.cancel();
  void loading?.destroy();
});

addEventListener('message', async event => {
  if ((event.source !== null && event.source !== parent) || typeof event.data !== 'string' || busy) return;
  let request;
  try { request = JSON.parse(event.data); } catch { return; }
  if (request.type !== 'capture' || !token || request.token !== token) return;
  busy = true;
  const images = [];
  const hints = [];
  let phase = 'module';
  try {
    const { getDocument, GlobalWorkerOptions } = await import('./pdf.mjs');
    const { scriptHints } = await import('./script-layout.mjs');
    GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.mjs', import.meta.url).href;
    phase = 'render';
    const binary = atob(request.pdf);
    const data = Uint8Array.from(binary, ch => ch.charCodeAt(0));
    loading = getDocument({ data, isEvalSupported: false, useSystemFonts: false,
      cMapUrl: new URL('./cmaps/', import.meta.url).href, cMapPacked: true,
      standardFontDataUrl: new URL('./standard_fonts/', import.meta.url).href });
    const pdf = await loading.promise;
    for (const region of request.regions) {
      if (!Number.isInteger(region.pageIndex) || region.pageIndex < 0 || region.pageIndex >= pdf.numPages) throw new Error('page');
      const page = await pdf.getPage(region.pageIndex + 1);
      // Text geometry is optional: scanned PDFs still go through vision.
      try { hints.push(...scriptHints((await page.getTextContent()).items, region.rects)); } catch {}
      const [px1, py1, px2, py2] = page.view;
      const bounds = [Math.max(px1, Math.min(...region.rects.map(r => r[0])) - 8),
        Math.max(py1, Math.min(...region.rects.map(r => r[1])) - 10),
        Math.min(px2, Math.max(...region.rects.map(r => r[2])) + 8),
        Math.min(py2, Math.max(...region.rects.map(r => r[3])) + 10)];
      if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) throw new Error('bounds');
      const scale = Math.min(4, 3200 / Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]));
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
        images.push(canvas.toDataURL('image/png'));
      } finally {
        renderTask = undefined;
        canvas.width = canvas.height = 0;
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
