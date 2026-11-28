import { mountFigureGallery, type Discover } from './figurePicker';
import { autoFigureScanEnabled } from './prefsManager';
import type { FigureBatch } from './engine/figureResults';

const icon = 'chrome://obsidian-sync/content/icons/icon-16.png';
const HTML = 'http://www.w3.org/1999/xhtml';
type Section = { body: HTMLElement; doc: Document; item?: ZoteroItem; setEnabled: (enabled: boolean) => void };
type Session = {
  pdfID: number;
  parentID: number;
  host: HTMLElement;
  gallery: ReturnType<typeof mountFigureGallery>;
  readerDoc?: Document;
  detachReader?: () => void;
};

export class FigureSidebar {
  private paneID = '';
  private sessions = new Map<string | Document, Session>();
  private windows = new Map<Window, () => void>();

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
      onRender: (section: Section) => this.bind(section),
      onDestroy: ({ body }: Section) => this.unbind(body),
    });
  }

  private session(key: string | Document, pdf: ZoteroItem, doc: Document): Session {
    const current = this.sessions.get(key);
    if (current?.pdfID === pdf.id && current.parentID === pdf.parentItemID && current.host.ownerDocument === doc) return current;
    this.release(key);
    // A collapsed or not-yet-rendered Zotero section can attach this same gallery later.
    const host = doc.createElementNS(HTML, 'div') as HTMLElement;
    const gallery = mountFigureGallery(host, this.discover(pdf.id), batch => this.commit(pdf.id, batch));
    const entry = { pdfID: pdf.id, parentID: pdf.parentItemID!, host, gallery };
    this.sessions.set(key, entry);
    return entry;
  }

  readerOpened(reader: any, readerDoc: Document) {
    const doc: Document = reader._window?.document;
    const pdf = (Zotero.Items as any).get(reader.itemID);
    if (!doc || !pdf?.isPDFAttachment?.() || !pdf.parentItemID || pdf.deleted || pdf.libraryID !== Zotero.Libraries.userLibraryID) return;
    const standalone = !reader.tabID && doc.getElementById('zotero-reader')?.parentElement;
    if (!reader.tabID && !standalone) return;
    const key = reader.tabID || doc;
    const entry = this.session(key, pdf, doc);
    if (entry.readerDoc === readerDoc) return;
    entry.detachReader?.();
    entry.readerDoc = readerDoc;
    const rail = standalone && this.standaloneControl(standalone, entry.host);
    const close = () => this.release(key);
    readerDoc.defaultView!.addEventListener('pagehide', close, { once: true });
    entry.detachReader = () => {
      readerDoc.defaultView?.removeEventListener('pagehide', close);
      if (rail) rail.remove();
    };
    if (autoFigureScanEnabled()) entry.gallery.startAutomatic();
  }

  private bind({ body, doc, item, setEnabled }: Section) {
    const tabID = body.closest('item-details')?.getAttribute('data-tab-id');
    const reader = tabID && (Zotero as any).Reader.getByTabID(tabID);
    const id = reader?.itemID || (tabID && (doc.defaultView as any).Zotero_Tabs?._getTab(tabID)?.tab?.data?.itemID);
    const pdf = id && (Zotero.Items as any).get(id);
    const enabled = !!(tabID && pdf?.isPDFAttachment?.() && !pdf.deleted && pdf.parentItemID
      && pdf.parentItemID === item?.id && pdf.libraryID === Zotero.Libraries.userLibraryID);
    setEnabled(enabled);
    if (!enabled) { this.unbind(body); return; }
    const entry = this.session(tabID!, pdf, doc);
    if (entry.host.parentElement !== body) body.replaceChildren(entry.host);
  }

  private unbind(body: HTMLElement) {
    if (!body.firstElementChild) return;
    for (const [key, entry] of this.sessions) {
      if (entry.host.parentElement !== body) continue;
      if (entry.readerDoc) entry.host.remove();
      else this.release(key);
      break;
    }
  }

  private release(key: string | Document) {
    const entry = this.sessions.get(key);
    if (!entry) return;
    entry.detachReader?.();
    entry.gallery.destroy();
    entry.host.remove();
    this.sessions.delete(key);
  }

  cancelAutomatic() {
    for (const entry of this.sessions.values()) entry.gallery.cancelAutomatic();
  }

  // Zotero 7/8 standalone reader windows have no native item sidebar.
  private standaloneControl(container: Element, host: HTMLElement) {
    const doc = host.ownerDocument;
    const rail = doc.createElementNS(HTML, 'div') as HTMLElement;
    const button = doc.createElementNS(HTML, 'button') as HTMLButtonElement;
    button.title = '文献插图';
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-expanded', 'false');
    const img = doc.createElementNS(HTML, 'img') as HTMLImageElement;
    img.src = icon; img.alt = ''; img.width = img.height = 16;
    button.append(img);
    rail.append(button);
    host.style.cssText = 'box-sizing:border-box;width:340px;max-width:45vw;padding:10px;overflow:auto;background:Canvas;color:CanvasText';
    host.hidden = true;
    container.append(host, rail);
    button.onclick = () => {
      host.hidden = !host.hidden;
      button.setAttribute('aria-expanded', String(!host.hidden));
    };
    return rail;
  }

  private watch(doc: Document) {
    const win = doc.defaultView!;
    if (this.windows.has(win)) return;
    (win as any).MozXULElement.insertFTLIfNeeded('obsidian-sync-figures.ftl');
    const clicked = (event: MouseEvent) => {
      const button = (event.target as Element)?.closest?.('.btn[data-pane]');
      if (event.button !== 0 || button?.getAttribute('data-pane') !== this.paneID) return;
      const details = (win as any).ZoteroContextPane?.sidenav?.container;
      const section = details?.getEnabledPane?.(this.paneID)?.querySelector('collapsible-section');
      if (section) section.open = true;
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

  stop() {
    for (const cleanup of this.windows.values()) cleanup();
    for (const key of this.sessions.keys()) this.release(key);
    if (this.paneID) (Zotero as any).ItemPaneManager.unregisterSection(this.paneID);
    this.paneID = '';
  }
}
