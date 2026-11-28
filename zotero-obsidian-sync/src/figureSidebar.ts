import { mountFigureGallery, type Discover } from './figurePicker';
import type { FigureBatch } from './engine/figureResults';

const icon = 'chrome://obsidian-sync/content/icons/icon-16.png';
type Gallery = ReturnType<typeof mountFigureGallery>;
type Section = { body: HTMLElement; doc: Document; item?: ZoteroItem; setEnabled: (enabled: boolean) => void };

export class FigureSidebar {
  private paneID = '';
  private galleries = new Map<HTMLElement, { pdfID: number; parentID: number; gallery: Gallery }>();
  private windows = new Map<Window, () => void>();
  private standalone = new Map<Document, () => void>();

  constructor(private discover: (pdfID: number) => Discover,
    private commit: (pdfID: number, batch: FigureBatch) => Promise<void>) {}

  start(pluginID: string) {
    const manager = (Zotero as any).ItemPaneManager;
    if (!manager) return;
    this.paneID = manager.registerSection({
      paneID: 'obsidian-figures', pluginID,
      header: { l10nID: 'zos-figures-section', icon },
      sidenav: { l10nID: 'zos-figures-sidenav', icon },
      onInit: ({ doc }: Section) => this.watch(doc),
      onItemChange: (section: Section) => this.bind(section),
      onRender: (section: Section) => { this.bind(section); },
      onDestroy: ({ body }: Section) => this.release(body),
    });
  }

  private bind({ body, doc, item, setEnabled }: Section) {
    const win = doc.defaultView as any;
    const tabID = body.closest('item-details')?.getAttribute('data-tab-id');
    const reader = tabID && (Zotero as any).Reader.getByTabID(tabID);
    const id = reader?.itemID || (tabID && win.Zotero_Tabs?._getTab(tabID)?.tab?.data?.itemID);
    const pdf = id && (Zotero.Items as any).get(id);
    const enabled = !!(pdf?.isPDFAttachment?.() && pdf.parentItemID && pdf.parentItemID === item?.id);
    setEnabled(enabled);
    const current = this.galleries.get(body);
    if (current && (!enabled || current.pdfID !== id || current.parentID !== item?.id)) this.release(body);
    if (enabled && !this.galleries.has(body)) {
      const gallery = mountFigureGallery(body, this.discover(id), batch => this.commit(id, batch));
      this.galleries.set(body, { pdfID: id, parentID: item!.id, gallery });
    }
  }

  private release(body: HTMLElement) {
    this.galleries.get(body)?.gallery.destroy();
    this.galleries.delete(body);
  }

  private watch(doc: Document) {
    const win = doc.defaultView!;
    if (this.windows.has(win)) return;
    (win as any).MozXULElement.insertFTLIfNeeded('obsidian-sync-figures.ftl');
    const clicked = (event: MouseEvent) => {
      const button = (event.target as Element)?.closest?.('.btn[data-pane]');
      if (event.button !== 0 || button?.getAttribute('data-pane') !== this.paneID) return;
      const details = (win as any).ZoteroContextPane?.sidenav?.container;
      this.activate(details);
    };
    const cleanup = () => {
      doc.removeEventListener('click', clicked, true);
      win.removeEventListener('unload', cleanup);
      this.windows.delete(win);
    };
    doc.addEventListener('click', clicked, true);
    win.addEventListener('unload', cleanup, { once: true });
    this.windows.set(win, cleanup);
  }

  private activate(details: any) {
    const pane = details?.getEnabledPane?.(this.paneID);
    const section = pane?.querySelector('collapsible-section');
    if (!section) return false;
    section.open = true;
    pane.render();
    const body = section.querySelector('[data-type="body"]');
    const entry = this.galleries.get(body);
    entry?.gallery.open();
    return !!entry;
  }

  async open(pdfID: number, win: any, signal: AbortSignal) {
    const context = win.ZoteroContextPane;
    if (!context?.sidenav) {
      // Zotero 7/8 standalone PDF windows have a reader hbox and no item pane.
      const reader = win.document.getElementById('zotero-reader');
      if (!reader?.parentElement) throw new Error('请在 Zotero 阅读器标签页中打开插图侧栏');
      if (this.standalone.has(win.document)) return;
      const doc = win.document;
      const host = doc.createElementNS('http://www.w3.org/1999/xhtml', 'aside');
      host.style.cssText = 'box-sizing:border-box;width:340px;max-width:45vw;padding:10px;overflow:auto;background:Canvas;color:CanvasText';
      const close = doc.createElementNS('http://www.w3.org/1999/xhtml', 'button');
      close.textContent = '关闭插图侧栏';
      host.append(close);
      reader.parentElement.append(host);
      const gallery = mountFigureGallery(host, this.discover(pdfID), batch => this.commit(pdfID, batch));
      const cleanup = () => {
        signal.removeEventListener('abort', cleanup);
        gallery.destroy(); host.remove(); this.standalone.delete(doc);
      };
      close.onclick = cleanup;
      signal.addEventListener('abort', cleanup, { once: true });
      this.standalone.set(doc, cleanup);
      gallery.open();
      return;
    }
    const tabs = win.Zotero_Tabs, tabID = tabs.selectedID;
    if (context.collapsed) context.collapsed = false;
    const inner = win.document.getElementById('zotero-context-pane-inner');
    if (inner) inner.mode = 'item';
    // The context for a newly opened or moved tab is created asynchronously by Zotero.
    for (let i = 0; i < 40; i++) {
      if (signal.aborted || tabs.selectedID !== tabID) return;
      const details = context.sidenav.container;
      if (details?.dataset.tabId === tabID && this.activate(details)) {
        await details.scrollToPane(this.paneID, 'instant');
        return;
      }
      await new Promise(resolve => win.setTimeout(resolve, 50));
    }
    throw new Error('此 PDF 没有关联的文献插图侧栏');
  }

  stop() {
    for (const cleanup of this.standalone.values()) cleanup();
    for (const cleanup of this.windows.values()) cleanup();
    for (const body of this.galleries.keys()) this.release(body);
    if (this.paneID) (Zotero as any).ItemPaneManager.unregisterSection(this.paneID);
    this.paneID = '';
  }
}
