import { publicationPages } from '../engine/pdfCitation';
import { annotationRegions, type Rect, type Region } from './pdfRegion';
import type { ScriptHint } from './scriptLayout';
export interface AnnotationCapture { images: string[]; scriptHints: ScriptHint[] }

export interface DetectedFigure {
  id: string;
  tag: string;
  comment: string;
  pageLabel: string;
  pageIndex: number;
  rect: Rect;
  thumbnail: string;
}
export type ScanProgress = (page: number, total: number) => void;

// Only one PDF.js worker is rendered at a time, including background annotation jobs.
let pending: Promise<void> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = pending.then(job);
  pending = next.then(() => {}, () => {});
  return next;
}

async function readPDF(attachment: any, requireLocal: boolean, hash = false, signal?: AbortSignal) {
  const path = await attachment.getFilePathAsync();
  if (!path || (requireLocal && !await IOUtils.exists(path))) throw new Error('PDF 文件尚未下载，请先下载附件再重试');
  const limit = 64 * 1024 * 1024;
  const info = await IOUtils.stat(path);
  if (!info.size || info.size > limit) throw new Error('PDF 文件为空或超过 64 MB');
  const bytes = await IOUtils.read(path, { maxBytes: limit + 1 });
  if (bytes.length > limit) throw new Error('PDF 文件超过 64 MB');
  const win = Zotero.getMainWindow();
  // Encode in multiples of three so only the final piece has base64 padding.
  const chunks: string[] = [];
  const size = 3 * 8192;
  for (let i = 0; i < bytes.length; i += size) {
    if (i && i % (32 * size) === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
    }
    chunks.push(win.btoa(String.fromCharCode(...bytes.subarray(i, i + size))));
  }
  const digest = hash ? new Uint8Array(await win.crypto.subtle.digest('SHA-256', new Uint8Array(bytes))) : undefined;
  return { encoded: chunks.join(''), digest };
}

async function inFrame<T>(request: object, decode: (reply: any) => T,
  signal?: AbortSignal, progress?: ScanProgress): Promise<T> {
  signal?.throwIfAborted();
  const win = Zotero.getMainWindow();
  // Gecko may hide MessageEvent.source. Authenticate the owned frame using a per-job token.
  const token: string = win.crypto.randomUUID();
  const frameURL = `chrome://obsidian-sync/content/pdf-capture/index.html#${token}`;
  const frame = win.document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;visibility:hidden;';
  let timer: ReturnType<typeof setTimeout>;
  let listener: (event: any) => void;
  let cancel: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      let sent = false;
      cancel = () => reject(new Error('已取消 PDF 处理'));
      signal?.addEventListener('abort', cancel, { once: true });
      const armTimeout = () => {
        clearTimeout(timer);
        timer = setTimeout(() => reject(new Error('PDF 区域处理超时')), 60000);
      };
      timer = setTimeout(() => reject(new Error('PDF 识别组件加载超时')), 15000);
      listener = event => {
        if ((event.source !== null && event.source !== frame.contentWindow) || typeof event.data !== 'string') return;
        let reply: any;
        try { reply = JSON.parse(event.data); } catch { return; }
        if (reply.token !== token || frame.contentDocument?.documentURI !== frameURL) return;
        if (reply.type === 'capture-ready' && !sent) {
          sent = true;
          armTimeout();
          frame.contentWindow.postMessage(JSON.stringify({ ...request, token }), '*');
          return;
        }
        if (!sent) return;
        if (reply.type === 'capture-error') {
          reject(new Error(reply.code === 'password' ? 'PDF 已加密，请先解除密码'
            : reply.code === 'module' ? 'PDF 识别组件初始化失败，请重新安装插件并重启 Zotero' : 'PDF 区域渲染失败'));
        } else if (reply.type === 'scan-progress' && progress
          && Number.isInteger(reply.page) && Number.isInteger(reply.total) && reply.page >= 1 && reply.page <= reply.total) {
          armTimeout();
          progress(reply.page, reply.total);
        } else if (reply.type === 'capture-result') {
          try { resolve(decode(reply)); } catch (error) { reject(error); }
        }
      };
      win.addEventListener('message', listener);
      frame.setAttribute('src', frameURL);
      win.document.documentElement.appendChild(frame);
    });
  } finally {
    if (cancel) signal?.removeEventListener('abort', cancel);
    clearTimeout(timer!);
    if (listener!) win.removeEventListener('message', listener);
    frame.remove();
  }
}

function crop(pdf: string, regions: Region[], exactCrop: boolean, signal?: AbortSignal): Promise<AnnotationCapture> {
  return inFrame({ type: 'capture', pdf, regions, exactCrop }, reply => {
    if (!Array.isArray(reply.images) || reply.images.length !== regions.length
      || reply.images.some((image: unknown) => typeof image !== 'string' || !image.startsWith('data:image/png;base64,') || image.length > 20 * 1024 * 1024)) {
      throw new Error('PDF 截图结果无效');
    }
    const hints = Array.isArray(reply.scriptHints) ? reply.scriptHints.filter((hint: any) =>
      hint && typeof hint.plain === 'string' && hint.plain.length <= 20
      && typeof hint.latex === 'string' && hint.latex.length <= 40
      && ['sub', 'sup'].includes(hint.kind) && typeof hint.repair === 'boolean'
      && Number.isInteger(hint.count) && hint.count > 0 && hint.count < 10000).slice(0, 128) : [];
    return { images: reply.images, scriptHints: hints };
  }, signal);
}

export function captureAnnotationImages(attachment: any, position: string, exactCrop = false): Promise<AnnotationCapture> {
  return enqueue(async () => {
    const regions = annotationRegions({ annotationPosition: position });
    return crop((await readPDF(attachment, exactCrop)).encoded, regions, exactCrop);
  });
}

export async function scanFigures(attachment: ZoteroItem, signal: AbortSignal, progress: ScanProgress) {
  // Keep thumbnails and a digest in the gallery, without retaining every full PDF.
  // Queue the file read as well as PDF.js work when several readers open together.
  const { figures, digest } = await enqueue(async () => {
    signal.throwIfAborted();
    const { encoded, digest } = await readPDF(attachment, true, true, signal);
    const figures = await inFrame({ type: 'scan', pdf: encoded, publicationPages: publicationPages(attachment.topLevelItem) }, reply => {
      if (!Array.isArray(reply.figures) || !reply.figures.every((f: DetectedFigure) =>
        f && /^[a-z0-9-]{1,64}$/.test(f.id) && typeof f.tag === 'string' && typeof f.comment === 'string'
        && typeof f.pageLabel === 'string' && Number.isSafeInteger(f.pageIndex) && f.pageIndex >= 0
        && typeof f.thumbnail === 'string' && (!f.thumbnail || f.thumbnail.startsWith('data:image/png;base64,'))
        && Array.isArray(f.rect) && f.rect.length === 4 && f.rect.every(Number.isFinite)
        && f.rect[2] > f.rect[0] && f.rect[3] > f.rect[1])) throw new Error('PDF 插图识别结果无效');
      return reply.figures as DetectedFigure[];
    }, signal, progress);
    return { figures, digest };
  });
  return { figures, render: async (ids: string[], signal: AbortSignal, progress: (count: number) => void) => {
    signal.throwIfAborted();
    const current = await readPDF(attachment, true, true, signal);
    if (!current.digest!.every((byte, i) => byte === digest![i])) throw new Error('PDF 已更改，请点击“重新识别”');
    const byID = new Map(figures.map(f => [f.id, f]));
    const bytes: Uint8Array[] = [];
    // Bound message sizes while sharing a worker and PDF document for adjacent crops.
    for (let i = 0; i < ids.length; i += 3) {
      const regions = ids.slice(i, i + 3).map(id => {
        const figure = byID.get(id);
        if (!figure) throw new Error('找不到所选插图');
        return { pageIndex: figure.pageIndex, rects: [figure.rect] };
      });
      const { images } = await enqueue(() => crop(current.encoded, regions, true, signal));
      for (const image of images) {
        const raw = Zotero.getMainWindow().atob(image.split(',')[1]);
        bytes.push(Uint8Array.from(raw, (c: string) => c.charCodeAt(0)));
      }
      progress(bytes.length);
    }
    return bytes;
  } };
}
