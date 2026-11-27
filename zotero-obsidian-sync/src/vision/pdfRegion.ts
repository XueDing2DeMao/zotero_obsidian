export type Rect = [number, number, number, number];
export interface Region { pageIndex: number; rects: Rect[] }
export function annotationRegions(annotation: any): Region[] {
  const position = JSON.parse(annotation.annotationPosition || '{}');
  const valid = (rects: any): rects is Rect[] => Array.isArray(rects) && rects.length > 0 && rects.every(
    r => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && r[2] > r[0] && r[3] > r[1]);
  if (!Number.isInteger(position.pageIndex) || position.pageIndex < 0 || !valid(position.rects)) {
    throw new Error('标注缺少有效 PDF 区域坐标');
  }
  const regions = [{ pageIndex: position.pageIndex, rects: position.rects }];
  if (position.nextPageRects) {
    if (!valid(position.nextPageRects)) throw new Error('跨页标注坐标无效');
    regions.push({ pageIndex: position.pageIndex + 1, rects: position.nextPageRects });
  }
  return regions;
}

export function hasMathText(text: string): boolean {
  return /[\p{Sm}⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿᵀᵃᵇᶜᵈᵉᵢⱼ₀-₟∑∏∫√∞≈≠≤≥±×÷∂∇α-ωΑ-Ω^]|<\/?(?:sub|sup)>|\$[^$]+\$|\\(?:frac|sum|int|sqrt)|\b(?:[A-Za-z]{1,4}\d+[A-Za-z0-9]*|[A-Za-z]+[_][A-Za-z0-9]+|[A-Za-z]{1,3}[-−]\d+|\d+(?:\.\d+)?\s*[×x]\s*10[-+]?\d+)\b/u.test(text);
}

/** PDF.js text-item geometry, in unrotated PDF coordinates. Conservative: uncertain layouts use vision. */
export function needsVision(items: any[], rects: Rect[]): boolean {
  const selected = items.filter(item => {
    if (!item.str?.trim() || !Array.isArray(item.transform)) return false;
    const [a, b, c, d, x, y] = item.transform;
    const height = Math.hypot(c, d) || Math.hypot(a, b);
    return rects.some(r => x <= r[2] + 3 && x + Math.abs(item.width) >= r[0] - 3
      && y - height * 0.3 <= r[3] + 3 && y + height >= r[1] - 3);
  });
  // Empty text layer (scanned / outlined equations) cannot be classified as ordinary text.
  if (!selected.length) return true;
  if (selected.some(item => hasMathText(item.str))) return true;
  for (const item of selected) {
    const [a, b, c, d] = item.transform;
    if (Math.abs(b) > 0.1 || Math.abs(c) > 0.1 || !a || !d) return true;
  }
  const glyphs = selected.map(item => ({ x: item.transform[4], y: item.transform[5],
    size: Math.hypot(item.transform[2], item.transform[3]), width: Math.abs(item.width) }));
  return glyphs.some(a => glyphs.some(b => {
    if (a === b) return false;
    const size = Math.max(a.size, b.size);
    const gap = Math.max(a.x - b.x - b.width, b.x - a.x - a.width, 0);
    const shift = Math.abs(a.y - b.y);
    return gap < size * 1.5 && shift < size * 0.85
      && (shift > size * 0.12 || Math.min(a.size, b.size) < size * 0.8);
  }));
}

export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF 处理超时')), ms);
    })]);
  } finally { clearTimeout(timer!); }
}

/** Uses Zotero's own preview reader and PDF.js; no external PDF/OCR installation. */
export class PDFRegionReader {
  private browser: any;
  private reader: any;
  private pdf: any;
  private pdfWindow: any;
  private ownsReader = false;
  private pages = new Map<number, any>();
  private texts = new Map<number, any[]>();
  async open(attachment: any): Promise<void> {
    const win = Zotero.getMainWindow();
    if (!(Zotero as any).Reader?.openPreview || !win?.document) throw new Error('当前 Zotero 无法创建 PDF 预览');
    // Reuse a fully initialized reader without selecting tabs or changing its location.
    const existing = (Zotero as any).Reader._readers?.find((reader: any) =>
      reader.itemID === attachment.id && !reader._isTabClosed
      && reader._internalReader?._primaryView?._iframeWindow?.PDFViewerApplication?.pdfDocument);
    if (existing) {
      this.reader = existing;
      this.bindPDF();
      return;
    }
    this.browser = win.document.createXULElement('browser');
    this.browser.setAttribute('type', 'content');
    this.browser.setAttribute('style', 'position:fixed;left:-10000px;top:0;width:1000px;height:800px;');
    this.browser.setAttribute('remote', 'false');
    const browser = this.browser;
    const loaded = new Promise<void>(resolve => {
      this.browser.addEventListener('load', (event: any) => {
        if (event.target === browser.contentDocument
          && browser.contentDocument?.documentURI === 'resource://zotero/reader/reader.html') resolve();
      }, true);
    });
    win.document.documentElement.appendChild(this.browser);
    this.browser.setAttribute('src', 'resource://zotero/reader/reader.html');
    await withTimeout(loaded, 20000);
    this.reader = await (Zotero as any).Reader.openPreview(attachment.id, this.browser);
    this.ownsReader = true;
    if (!await withTimeout(this.reader._open({}), 30000)) throw new Error('无法打开 PDF 预览');
    this.bindPDF();
  }
  private bindPDF(): void {
    const win = this.reader._internalReader?._primaryView?._iframeWindow;
    this.pdfWindow = win?.wrappedJSObject ?? win;
    this.pdf = this.pdfWindow?.PDFViewerApplication?.pdfDocument;
    if (!this.pdf) throw new Error('当前 Zotero PDF 读取接口不可用');
  }
  /** Content PDF.js cannot read privileged chrome objects across Gecko compartments. */
  private options(values: Record<string, any>): any {
    const win = this.pdfWindow;
    const result = new win.Object();
    for (const [key, value] of Object.entries(values)) result[key] = value;
    return result;
  }
  private async page(index: number): Promise<any> {
    if (!this.pages.has(index)) this.pages.set(index, await withTimeout(this.pdf.getPage(index + 1), 20000));
    return this.pages.get(index);
  }
  async inspect(region: Region): Promise<boolean> {
    if (!this.texts.has(region.pageIndex)) {
      const page = await this.page(region.pageIndex);
      const text: any = await withTimeout(page.getTextContent(), 20000);
      this.texts.set(region.pageIndex, text.items);
    }
    return needsVision(this.texts.get(region.pageIndex)!, region.rects);
  }
  async capture(region: Region): Promise<string> {
    const page = await this.page(region.pageIndex);
    const rects = region.rects;
    const [px1, py1, px2, py2] = page.view;
    const bounds = [Math.max(px1, Math.min(...rects.map(r => r[0])) - 8),
      Math.max(py1, Math.min(...rects.map(r => r[1])) - 10),
      Math.min(px2, Math.max(...rects.map(r => r[2])) + 8),
      Math.min(py2, Math.max(...rects.map(r => r[3])) + 10)];
    if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) throw new Error('标注坐标超出 PDF 页面');
    const scale = Math.min(3, 2400 / Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]));
    const viewport = page.getViewport(this.options({ scale }));
    const contentBounds = new this.pdfWindow.Array(...bounds);
    const r = viewport.convertToViewportRectangle(contentBounds);
    const x = Math.min(r[0], r[2]), y = Math.min(r[1], r[3]);
    const doc = this.pdfWindow.document;
    const canvas = doc.createElement('canvas');
    canvas.width = Math.ceil(Math.abs(r[2] - r[0]));
    canvas.height = Math.ceil(Math.abs(r[3] - r[1]));
    const task = page.render(this.options({ canvasContext: canvas.getContext('2d'),
      viewport: page.getViewport(this.options({ scale, offsetX: -x, offsetY: -y })),
      annotationMode: 0, background: 'rgb(255,255,255)' }));
    try {
      await withTimeout(task.promise, 30000);
      return canvas.toDataURL('image/png');
    } catch (error) { task.cancel(); throw error; }
    finally { canvas.width = canvas.height = 0; }
  }
  close(): void {
    try { if (this.ownsReader) this.reader?.uninit(); } catch { /* Preview may be partially initialized. */ }
    this.browser?.remove();
    this.browser = this.reader = this.pdf = this.pdfWindow = undefined;
    this.ownsReader = false;
    this.pages.clear(); this.texts.clear();
  }
}
