import { recognizeImages, recognitionFailure } from './annotationVision';
import { captureAnnotationImages } from './captureAnnotation';
import { getVisionSettings, validateVisionSettings } from './settings';
import { ensureDir } from '../vault/fs';

const SIDEBAR_CARD = '[data-sidebar-annotation-id]';
const RECOGNIZE = 'button.zos-recognize-annotation';
const IMPORT = 'button.zos-import-image';
const BUTTON = RECOGNIZE + ', ' + IMPORT;

export interface ReaderImageImports {
  selected(attachmentID: number, annotationKey: string): Promise<boolean>;
  change(attachmentID: number, annotationKey: string, include: boolean): Promise<void>;
}

function showImageSelection(button: HTMLButtonElement, selected: boolean): void {
  button.disabled = false;
  button.setAttribute('aria-pressed', String(selected));
  button.textContent = selected ? '已导入 · 移除' : '导入到 Obsidian';
  button.title = selected ? '从文献笔记移除嵌入，保留 PNG 文件' : '将这张图片及图注导入 Obsidian 文献笔记';
  button.setAttribute('aria-label', button.title);
}

export class ReaderRecognitionAction {
  private active = new Map<string, Promise<void>>();
  private stopped = false;
  private buttons = new Set<HTMLButtonElement>();
  private sidebars = new Map<Document, () => void>();
  private statuses = new Map<string, { text: string; title: string }>();
  private setStatus(id: string, text: string, title: string): void {
    this.statuses.set(id, { text, title });
    for (const button of this.buttons) {
      if (button.dataset.recognitionID !== id) continue;
      button.textContent = '𝑥₂' + text;
      button.title = title;
      button.setAttribute('aria-label', title);
    }
  }
  constructor(private onSaved: (parent: any) => Promise<string>,
    private capture = captureAnnotationImages, private imageImports?: ReaderImageImports) {}
  private createButton(doc: Document, attachmentID: number, annotationKey: string): HTMLButtonElement {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'icon zos-recognize-annotation';
    button.textContent = '𝑥₂';
    button.title = '识别公式与上下标 → 写入标注正文并同步';
    button.setAttribute('aria-label', button.title);
    button.style.cssText = 'font-size:14px;min-width:24px;cursor:pointer;';
    button.disabled = this.active.has(`${attachmentID}-${annotationKey}`);
    button.dataset.recognitionID = `${attachmentID}-${annotationKey}`;
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.run(attachmentID, annotationKey).catch(() => {});
    });
    this.buttons.add(button);
    const status = this.statuses.get(button.dataset.recognitionID!);
    if (status) this.setStatus(button.dataset.recognitionID!, status.text, status.title);
    return button;
  }

  private createImageButton(doc: Document, attachmentID: number, key: string): HTMLButtonElement {
    const imports = this.imageImports!;
    const id = `image-${attachmentID}-${key}`;
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'zos-import-image';
    button.dataset.imageID = id;
    button.style.cssText = 'font:inherit;font-size:11px;padding:0 3px;white-space:nowrap;cursor:pointer;';
    showImageSelection(button, false);
    button.disabled = true;
    this.buttons.add(button);
    // Read the saved selection even for restored readers and remounted cards.
    const refresh = async () => {
      await this.active.get(id);
      const selected = await imports.selected(attachmentID, key);
      if (button.disabled && !this.active.has(id)) showImageSelection(button, selected);
    };
    void refresh().catch(() => { if (button.disabled && !this.active.has(id)) showImageSelection(button, false); });
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (this.stopped || this.active.has(id) || button.disabled) return;
      const include = button.getAttribute('aria-pressed') !== 'true';
      const matching = () => [...this.buttons].filter(b => b.dataset.imageID === id);
      for (const b of matching()) {
        b.disabled = true;
        b.textContent = include ? '正在导入…' : '正在移除…';
      }
      const work = imports.change(attachmentID, key, include).then(() => {
        for (const b of matching()) showImageSelection(b, include);
      }, error => {
        for (const b of matching()) {
          showImageSelection(b, !include);
          b.title = String(error?.message ?? error);
          b.setAttribute('aria-label', b.textContent + '。' + b.title);
        }
      }).finally(() => { this.active.delete(id); });
      this.active.set(id, work);
    });
    return button;
  }

  private fillCard(card: Element, attachmentID: number): void {
    const key = card.getAttribute('data-sidebar-annotation-id');
    const more = card.querySelector('header button.more');
    if (!key || !more) return;
    const image = !!this.imageImports && !!card.querySelector('header .icon-image');
    const text = !!card.querySelector('header .icon-highlight, header .icon-underline');
    const old = card.querySelector<HTMLButtonElement>(BUTTON);
    if (old && ((image && old.dataset.imageID === `image-${attachmentID}-${key}`)
      || (text && old.dataset.recognitionID === `${attachmentID}-${key}`))) return;
    // A slot can exist before the reader inserts its type icon.
    if (!image && !text && !card.querySelector('header .icon-note, header .icon-ink, header .icon-image, header .icon-text')) return;
    if (old) { old.remove(); this.buttons.delete(old); }
    if (image) more.before(this.createImageButton(card.ownerDocument, attachmentID, key));
    else if (text) more.before(this.createButton(card.ownerDocument, attachmentID, key));
  }

  private watchSidebar(reader: any, doc: Document): void {
    if (this.stopped || reader?.type !== 'pdf') return;
    // Use the same wrapped document for startup and content-originated render events.
    doc = reader._iframeWindow?.document ?? doc;
    if (!doc || this.sidebars.has(doc)) return;
    const root = doc.getElementById('reader-ui');
    const win = doc.defaultView;
    if (!root || !win) return;
    const attachmentID = Number(reader.itemID);
    const Observer: typeof MutationObserver = Zotero.getMainWindow()?.MutationObserver ?? win.MutationObserver;
    const observer = new Observer(records => {
      const cards = new Set<Element>();
      for (const record of records) {
        const parent = (record.target as Element).closest?.(SIDEBAR_CARD);
        if (parent) cards.add(parent);
        else for (const node of record.addedNodes) {
          if (node.nodeType !== 1) continue;
          const el = node as Element;
          if (el.matches(SIDEBAR_CARD)) cards.add(el);
          else for (const card of el.querySelectorAll(SIDEBAR_CARD)) cards.add(card);
        }
      }
      for (const card of cards) if (card.isConnected) this.fillCard(card, attachmentID);
      if (records.some(record => record.removedNodes.length)) {
        for (const button of this.buttons) if (!button.isConnected) this.buttons.delete(button);
      }
    });
    const cleanup = () => {
      observer.disconnect();
      win.removeEventListener('pagehide', cleanup);
      this.sidebars.delete(doc);
      for (const button of this.buttons) {
        if (button.ownerDocument === doc) {
          button.remove();
          this.buttons.delete(button);
        }
      }
    };
    observer.observe(root, { childList: true, subtree: true });
    this.sidebars.set(doc, cleanup);
    win.addEventListener('pagehide', cleanup);
    // Readers can be restored before the plugin registers its first render hook.
    for (const card of root.querySelectorAll(SIDEBAR_CARD)) this.fillCard(card, attachmentID);
  }

  private toolbar = (event: any) => this.watchSidebar(event.reader, event.doc);
  private handler = (event: any) => {
    const data = event.params?.annotation;
    if (this.stopped || !data?.id || event.reader?.type !== 'pdf'
      || (!['highlight', 'underline'].includes(data.type) && !(data.type === 'image' && this.imageImports))) return;
    this.watchSidebar(event.reader, event.doc);
    const attachmentID = Number(event.reader.itemID);
    const card = event.doc.getElementById(`page_${data.id}`)?.closest(SIDEBAR_CARD);
    if (card) {
      this.fillCard(card, attachmentID);
      if (card.querySelector(BUTTON)) return;
    }
    // Use the official slot when a reader version has different header markup.
    event.append(data.type === 'image' ? this.createImageButton(event.doc, attachmentID, String(data.id))
      : this.createButton(event.doc, attachmentID, String(data.id)));
  };

  start(pluginID: string): void {
    this.stopped = false;
    const manager = (Zotero as any).Reader;
    manager?.registerEventListener('renderSidebarAnnotationHeader', this.handler, pluginID);
    manager?.registerEventListener('renderToolbar', this.toolbar, pluginID);
    for (const reader of manager?._readers ?? []) {
      if (reader.type !== 'pdf') continue;
      Promise.resolve(reader._initPromise).then(() => {
        if (!reader._isUninitialized) this.watchSidebar(reader, reader._iframeWindow?.document);
      }).catch(error => Zotero.logError(error));
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    const manager = (Zotero as any).Reader;
    manager?.unregisterEventListener('renderSidebarAnnotationHeader', this.handler);
    manager?.unregisterEventListener('renderToolbar', this.toolbar);
    for (const cleanup of this.sidebars.values()) cleanup();
    for (const button of this.buttons) button.remove();
    this.buttons.clear();
    await Promise.allSettled(this.active.values());
    this.statuses.clear();
  }
  run(attachmentID: number, annotationKey: string): Promise<void> {
    const id = `${attachmentID}-${annotationKey}`;
    if (this.stopped) return Promise.resolve();
    if (this.active.has(id)) return this.active.get(id)!;
    for (const button of this.buttons) if (button.dataset.recognitionID === id) button.disabled = true;
    this.setStatus(id, '…', '正在准备识别当前标注');
    const work = this.recognize(attachmentID, annotationKey).catch(() => {
      this.setStatus(id, '!', '识别未完成，请重试；原正文保留');
    }).finally(() => {
      this.active.delete(id);
      for (const button of this.buttons) if (button.dataset.recognitionID === id) button.disabled = false;
    });
    this.active.set(id, work);
    return work;
  }
  private async recognize(attachmentID: number, annotationKey: string): Promise<void> {
    const id = `${attachmentID}-${annotationKey}`;
    let pw: InstanceType<typeof Zotero.ProgressWindow> | undefined;
    let stage = '配置检查';
    let saved = false;
    try {
      pw = new Zotero.ProgressWindow({ closeOnClick: false });
      const settings = getVisionSettings();
      if (!settings.enabled) throw new Error('请先在 Obsidian 同步设置中勾选“允许手动调用视觉模型”');
      validateVisionSettings(settings);
      const [attachment] = await Zotero.Items.getAsync([attachmentID]);
      const annotation: any = await Zotero.Items.getByLibraryAndKeyAsync(attachment.libraryID, annotationKey);
      if (!annotation || annotation.deleted || annotation.parentItemID !== attachmentID
        || !['highlight', 'underline'].includes(annotation.annotationType)
        || annotation.annotationIsExternal || !annotation.isEditable?.()) {
        throw new Error('请选择一条可编辑的 PDF 高亮或下划线标注');
      }
      const position = annotation.annotationPosition;
      const originalText = annotation.annotationText;
      stage = 'PDF 截图';
      this.setStatus(id, '…', '正在读取当前高亮区域');
      pw.changeHeadline('正在读取当前高亮区域…');
      pw.show();
      const capture = await this.capture(attachment, position);
      if (this.stopped) return;
      pw.changeHeadline('正在识别公式与上下标…');
      stage = '模型识别';
      this.setStatus(id, '…', '正在识别公式与上下标，请稍候');
      const markdown = await recognizeImages(capture.images, String(originalText || ''), settings, capture.scriptHints);
      if (this.stopped) return;
      if (annotation.deleted || !annotation.isEditable?.()
        || annotation.annotationPosition !== position || annotation.annotationText !== originalText) {
        throw new Error('识别期间高亮已变更，请重新选择后识别');
      }
      stage = '标注备份';
      const dir = PathUtils.join(Zotero.DataDirectory.dir, 'zotero-obsidian-sync', 'annotation-comment-backups');
      await ensureDir(dir);
      const backup = PathUtils.join(dir, `${attachment.libraryID}-${annotationKey}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
      await IOUtils.writeUTF8(backup, JSON.stringify({ key: annotationKey, text: originalText,
        position, comment: String(annotation.annotationComment || '') }, null, 2), { noOverwrite: true });
      if (this.stopped || annotation.deleted) return;
      if (!annotation.isEditable?.() || annotation.annotationPosition !== position || annotation.annotationText !== originalText) {
        throw new Error('识别期间高亮已变更，请重新选择后识别');
      }
      stage = '正文写入';
      this.setStatus(id, '…', '正在保存识别结果到标注正文');
      const before = originalText;
      const next = markdown.trim();
      if (next !== before) {
        annotation.annotationText = next;
        try { await annotation.saveTx(); }
        catch (error) { annotation.annotationText = before; throw error; }
      }
      saved = true;
      const parent = (await Zotero.Items.getAsync([(attachment as any).parentItemID]))[0];
      stage = 'Obsidian 同步';
      this.setStatus(id, '…', '正文已保存，正在同步到 Obsidian');
      const message = await this.onSaved(parent);
      pw.changeHeadline('识别结果已写入当前高亮正文');
      pw.addDescription(message);
      this.setStatus(id, '✓', `识别结果已写入当前正文。${message} 点击可重新识别。`);
    } catch (error: any) {
      const detail = stage === '配置检查' || /^(请选择|截图|识别期间|PDF 文件|PDF 已加密|PDF 区域|PDF 处理|PDF 截图|PDF 识别组件)/.test(error?.message || '')
        ? String(error?.message || '配置不可用') : recognitionFailure(stage, error);
      const headline = saved ? '正文已保存，Obsidian 尚未同步' : '当前高亮识别失败，原正文未修改';
      this.setStatus(id, '!', `${headline}：${detail}。点击可重试。`);
      pw?.show();
      pw?.changeHeadline(headline);
      pw?.addDescription(detail);
    } finally {
      pw?.startCloseTimer(12000);
    }
  }
}
