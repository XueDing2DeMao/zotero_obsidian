import pluginIcon from '../content/icons/icon-48.png';
import { syncOnPdfCloseEnabled } from './prefsManager';

// Reader edits can take a second to reach Zotero's annotation save transaction.
const SAVE_DELAY_MS = 1200;
const LABEL = 'Obsidian · 同步或导入插图';

type ReaderMenu = Element & {
  openPopup(anchor: Element, position: string): void;
  hidePopup(): void;
};

export class ReaderSync {
  private tabs = new Map<string, { itemID: number; reader?: { tabID: string } }>();
  private closeTimers = new Map<string | Window, ReturnType<typeof setTimeout>>();
  private windows = new Map<Window, () => void>();
  private buttons = new Map<HTMLButtonElement, () => void>();
  private observerID: string | null = null;
  private stopped = true;

  constructor(private syncPDF: (id: number, manual: boolean, win?: Window) => Promise<string>,
    private importFigure: (itemID: number, doc: Document, signal: AbortSignal, win: Window) => Promise<void>) {}

  start(pluginID: string): void {
    this.stopped = false;
    const manager = (Zotero as any).Reader;
    manager?.registerEventListener('renderToolbar', this.toolbar, pluginID);
    this.observerID = Zotero.Notifier.registerObserver(this, ['tab'], 'obsidian-sync-pdf-close');
    for (const win of Zotero.getMainWindows()) {
      for (const tab of win.Zotero_Tabs?._tabs ?? []) this.remember(tab.id, tab.type, tab.data?.itemID);
    }
    for (const reader of manager?._readers ?? []) {
      if (reader.type !== 'pdf') continue;
      Promise.resolve(reader._initPromise).then(() => {
        if (!reader._isUninitialized) this.mount(reader, reader._iframeWindow?.document);
      }).catch(error => Zotero.logError(error));
    }
  }

  private remember(tabID: string, type: string, itemID: number): void {
    if (/^reader(?:-|$)/.test(type) && itemID && this.tabs.get(tabID)?.itemID !== itemID) {
      this.tabs.set(tabID, { itemID });
    }
  }

  notify(event: string, type: string, ids: string[], data: Record<string, any> = {}): void {
    if (this.stopped || type !== 'tab') return;
    for (const id of ids) {
      if (event === 'add' || event === 'load') {
        // Zotero unloads an idle tab by closing and re-adding the same tab ID.
        this.cancelClose(id);
        const tab = data[id];
        if (tab) this.remember(id, tab.type, tab.itemID ?? tab.data?.itemID);
      } else if (event === 'close') {
        const tab = this.tabs.get(id);
        this.tabs.delete(id);
        // Moving a live reader to another window closes only its old tab container.
        if (tab && (!tab.reader || tab.reader.tabID === id)) this.afterClose(id, tab.itemID);
      }
    }
  }

  private cancelClose(key: string | Window): void {
    const timer = this.closeTimers.get(key);
    if (timer !== undefined) clearTimeout(timer);
    this.closeTimers.delete(key);
  }

  private afterClose(key: string | Window, itemID: number): void {
    if (this.stopped || !syncOnPdfCloseEnabled()) return;
    this.cancelClose(key);
    this.closeTimers.set(key, setTimeout(() => {
      this.closeTimers.delete(key);
      if (this.stopped || (Zotero as any).closing || !syncOnPdfCloseEnabled()) return;
      void this.syncPDF(itemID, false).catch(e => Zotero.logError(e));
    }, SAVE_DELAY_MS));
  }

  private toolbar = (event: any) => this.mount(event.reader, event.reader?._iframeWindow?.document ?? event.doc, event.append);

  private mount(reader: any, doc?: Document, append?: (node: HTMLElement) => void): void {
    if (this.stopped || reader?.type !== 'pdf' || reader._isTransient?.() || !doc) return;
    const itemID = Number(reader.itemID);
    if (reader.tabID) this.tabs.set(reader.tabID, { itemID, reader });
    else {
      // Zotero 7/8 also have standalone reader windows without a tab ID.
      const win = reader._window as Window | undefined;
      if (win?.document.documentURI.endsWith('/reader.xhtml') && !this.windows.has(win)) {
        const onUnload = (event: Event) => {
          if (event.target !== win.document) return;
          this.windows.get(win)?.();
          this.afterClose(win, itemID);
        };
        win.addEventListener('unload', onUnload);
        this.windows.set(win, () => {
          win.removeEventListener('unload', onUnload);
          this.windows.delete(win);
        });
      }
    }
    const tools = doc.querySelector('.toolbar .center');
    if ((!tools && !append) || doc.querySelector('.zos-sync-current-pdf')) return;
    for (const [old, cleanup] of this.buttons) if (!old.isConnected) cleanup();
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'toolbar-button zos-sync-current-pdf';
    button.title = LABEL;
    button.setAttribute('aria-label', LABEL);
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.style.position = 'relative';
    const icon = doc.createElement('img');
    icon.src = pluginIcon;
    icon.alt = '';
    icon.width = icon.height = 16;
    button.append(icon);
    const status = doc.createElement('span');
    status.setAttribute('aria-hidden', 'true');
    status.style.cssText = 'position:absolute;right:0;bottom:0;font:bold 10px/1 sans-serif;background:Canvas;color:CanvasText;border-radius:3px';
    button.append(status);
    button.addEventListener('mousedown', event => {
      if (event.button === 0) event.preventDefault(); // Keep the current PDF selection/focus.
    });
    const win = doc.defaultView!;
    const controller = new win.AbortController();
    let popup: ReaderMenu | null = null;

    const run = async (action: 'sync' | 'figures') => {
      if (controller.signal.aborted || button.hasAttribute('aria-busy')) return;
      button.setAttribute('aria-busy', 'true');
      button.setAttribute('aria-disabled', 'true');
      button.title = action === 'sync' ? '正在同步当前文献…' : '正在打开插图侧栏…';
      status.textContent = '…';
      let result = '';
      try {
        if (action === 'sync') {
          // Allow the last edit in the reader to finish saving before exporting.
          await new Promise(resolve => setTimeout(resolve, SAVE_DELAY_MS));
          if (controller.signal.aborted) return;
          result = await this.syncPDF(itemID, true, reader._window);
          status.textContent = '✓';
        } else {
          await this.importFigure(itemID, doc, controller.signal, reader._window);
          status.textContent = '';
        }
      } catch (error: any) {
        result = String(error?.message ?? error);
        status.textContent = '!';
      } finally {
        button.removeAttribute('aria-busy');
        button.removeAttribute('aria-disabled');
        button.title = result ? LABEL + '。' + result : LABEL;
      }
    };

    const openMenu = () => {
      if (controller.signal.aborted || button.hasAttribute('aria-busy')) return;
      if (popup?.isConnected) {
        popup.hidePopup();
        return;
      }
      // Use the current reader window even if this tab moved since it was mounted.
      const hostDoc = (reader._window ?? Zotero.getMainWindow()).document;
      const menu: ReaderMenu = hostDoc.createXULElement('menupopup');
      menu.classList.add('zos-reader-menu');
      for (const [action, label] of [['sync', '同步'], ['figures', '导入插图']] as const) {
        const item = hostDoc.createXULElement('menuitem');
        item.setAttribute('label', label);
        item.addEventListener('command', () => void run(action));
        menu.append(item);
      }
      menu.addEventListener('popuphidden', () => {
        menu.remove();
        if (popup === menu) {
          popup = null;
          button.setAttribute('aria-expanded', 'false');
        }
      }, { once: true });
      (reader._popupset ?? hostDoc.documentElement).append(menu);
      popup = menu;
      button.setAttribute('aria-expanded', 'true');
      menu.openPopup(button, 'after_start');
    };
    button.addEventListener('click', event => {
      event.stopPropagation();
      openMenu();
    });
    button.addEventListener('keydown', event => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      event.stopPropagation();
      if (!popup?.isConnected) openMenu();
    });
    if (tools) tools.append(button);
    else append!(button);
    const cleanup = () => {
      win.removeEventListener('pagehide', cleanup);
      controller.abort();
      const menu = popup;
      menu?.hidePopup();
      menu?.remove();
      button.remove();
      this.buttons.delete(button);
    };
    this.buttons.set(button, cleanup);
    win.addEventListener('pagehide', cleanup);
  }

  stop(): void {
    this.stopped = true;
    (Zotero as any).Reader?.unregisterEventListener('renderToolbar', this.toolbar);
    if (this.observerID !== null) Zotero.Notifier.unregisterObserver(this.observerID);
    this.observerID = null;
    for (const key of this.closeTimers.keys()) this.cancelClose(key);
    for (const cleanup of this.windows.values()) cleanup();
    for (const cleanup of this.buttons.values()) cleanup();
    this.tabs.clear();
  }
}
