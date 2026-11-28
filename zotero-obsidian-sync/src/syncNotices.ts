import type { SyncReport } from './engine/syncEngine';

const HTML = 'http://www.w3.org/1999/xhtml';

export class SyncNotices {
  private timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();

  show(message: string, preferredWindow?: Window): void {
    const win = preferredWindow && !preferredWindow.closed ? preferredWindow : Zotero.getMainWindow();
    const doc: Document | undefined = win?.document;
    if (!doc?.documentElement) return;
    let region = doc.getElementById('zos-sync-notices');
    if (!region) {
      region = doc.createElementNS(HTML, 'div');
      region.id = 'zos-sync-notices';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('aria-relevant', 'additions');
      region.style.cssText = 'position:fixed;right:16px;bottom:18px;z-index:2147483647;display:grid;gap:5px;max-width:min(420px,85vw);pointer-events:none';
      doc.documentElement.append(region);
    }
    const notice = doc.createElementNS(HTML, 'div') as HTMLElement;
    notice.style.cssText = 'padding:8px 12px;border-radius:7px;background:Canvas;color:CanvasText;border:1px solid GrayText;box-shadow:0 2px 8px #0002;font:13px/1.4 system-ui;overflow-wrap:anywhere';
    notice.textContent = message;
    region.append(notice);
    this.timers.set(notice, setTimeout(() => this.remove(notice), 3500));
  }

  async run(label: string, work: () => Promise<SyncReport>, win?: Window): Promise<SyncReport> {
    this.show(`开始同步 · ${label}`, win);
    try {
      const report = await work();
      const result = report.errors.length ? `同步有 ${report.errors.length} 项失败 · ${report.errors[0]}`
        : `同步完成 · ${label}（新建 ${report.created}，更新 ${report.updated}，无变化 ${report.unchanged}）`;
      this.show(result, win);
      return report;
    } catch (error) {
      this.show(`同步失败 · ${error instanceof Error ? error.message : String(error)}`, win);
      throw error;
    }
  }

  private remove(notice: HTMLElement): void {
    const region = notice.parentElement;
    notice.remove();
    if (!region?.childElementCount) region?.remove();
    this.timers.delete(notice);
  }

  stop(): void {
    for (const [notice, timer] of this.timers) {
      clearTimeout(timer);
      this.remove(notice);
    }
  }
}
