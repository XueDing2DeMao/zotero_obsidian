import { annotationRegions } from './pdfRegion';

// One owned renderer at a time; never read or modify Zotero.Reader internals.
let pending: Promise<unknown> = Promise.resolve();
export function captureAnnotationImages(attachment: any, position: string): Promise<string[]> {
  const task = pending.catch(() => {}).then(() => capture(attachment, position));
  pending = task;
  return task;
}

async function capture(attachment: any, position: string): Promise<string[]> {
  const regions = annotationRegions({ annotationPosition: position });
  const path = await attachment.getFilePathAsync();
  if (!path) throw new Error('PDF 文件尚未下载');
  const limit = 64 * 1024 * 1024;
  const info = await IOUtils.stat(path);
  if (!info.size || info.size > limit) throw new Error('PDF 文件为空或超过 64 MB');
  const bytes = await IOUtils.read(path, { maxBytes: limit + 1 });
  if (bytes.length > limit) throw new Error('PDF 文件超过 64 MB');
  const win = Zotero.getMainWindow();
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  const payload = JSON.stringify({ type: 'capture', pdf: win.btoa(binary), regions });
  binary = '';
  const frame = win.document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;visibility:hidden;';
  let timer: ReturnType<typeof setTimeout>;
  let listener: (event: any) => void;
  try {
    return await new Promise<string[]>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('PDF 处理超时')), 60000);
      listener = event => {
        if (event.source !== frame.contentWindow || typeof event.data !== 'string') return;
        let reply: any;
        try { reply = JSON.parse(event.data); } catch { return; }
        if (reply.type === 'capture-error') {
          reject(new Error(reply.code === 'password' ? 'PDF 已加密，请先解除密码' : 'PDF 区域渲染失败'));
        } else if (reply.type === 'capture-result') {
          if (!Array.isArray(reply.images) || reply.images.length !== regions.length
            || reply.images.some((image: unknown) => typeof image !== 'string' || !image.startsWith('data:image/png;base64,') || image.length > 20 * 1024 * 1024)) {
            reject(new Error('PDF 截图结果无效'));
          } else resolve(reply.images);
        }
      };
      win.addEventListener('message', listener);
      frame.addEventListener('load', () => {
        if (frame.contentDocument?.documentURI !== 'chrome://obsidian-sync/content/pdf-capture/index.html') return;
        frame.contentWindow.postMessage(payload, '*');
      });
      frame.setAttribute('src', 'chrome://obsidian-sync/content/pdf-capture/index.html');
      win.document.documentElement.appendChild(frame);
    });
  } finally {
    clearTimeout(timer!);
    if (listener!) win.removeEventListener('message', listener);
    frame.remove();
  }
}
