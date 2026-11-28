import { figureChoices, type FigureBatch, type PickedFigure } from './engine/figureResults';
import { FigureSidebar } from './figureSidebar';
import { readImageImports } from './engine/annotationImages';
import { readNoteItemKey } from './template/noteTemplate';
import { absPath, readText } from './vault/fs';
import { ReaderSync } from './readerSync';
import { SyncNotices } from './syncNotices';
import { ReaderRecognitionAction } from './vision/readerAction';
import { syncRestoredNotes } from './engine/restorations';
import { syncDeletedNotes } from './engine/deletions';
import { getSelectedCollectionKeys } from './syncScope';
/**
 * Plugin orchestrator — attached to the global `Zotero.ObsidianSync`.
 */

import { PluginPrefs, getPrefs, autoSyncEnabled, syncOnPdfCloseEnabled } from './prefsManager';
import { PrefsPane } from './prefsPane';
import { AutoSyncSchedule } from './autoSyncSchedule';
import { SyncEngine, SyncReport, SyncProgress } from './engine/syncEngine';
import { StateStore } from './state/stateStore';
import { addToolsMenuItem, removeToolsMenuItem } from './menu';

export interface AddonContext {
  id: string;
  version: string;
  rootURI: string;
}

export class ObsidianSyncAddon {
  readonly prefs = {
    onPaneLoad: (window: any) => this.prefsPane.onPaneLoad(window),
  };
  private readonly prefsPane!: PrefsPane;
  private readonly schedule = new AutoSyncSchedule(() => this.autoSync());
  private readonly notices = new SyncNotices();
  private readonly figureSidebar = new FigureSidebar(id => async (scanSignal, progress, addGroup) => {
    const [pdf] = await Zotero.Items.getAsync([id]);
    if (!pdf?.isPDFAttachment?.() || pdf.libraryID !== Zotero.Libraries.userLibraryID) throw new Error('请选择个人文库中的 PDF');
    const parent = pdf.parentItemID && (await Zotero.Items.getAsync([pdf.parentItemID]))[0];
    if (!parent || !getPrefs().vaultPath || !parent.getCollections().some(c =>
      getSelectedCollectionKeys().includes(Zotero.Collections.get(c)?.key ?? ''))) {
      throw new Error('请先配置 Obsidian 笔记库，并勾选此篇文献所在的分类');
    }
    const note = await this.trackedNote(pdf, parent);
    const attachments = await Zotero.Items.getAsync(parent.getAttachments());
    const pdfs = [pdf, ...attachments.filter(a => a.key !== pdf.key && !a.deleted && a.isPDFAttachment?.())];
    for (const [i, attachment] of pdfs.entries()) {
      scanSignal.throwIfAborted();
      const group = await figureChoices(attachment, note?.content ?? '', note?.path, scanSignal,
        (page, total) => progress(i + 1, pdfs.length, page, total));
      if (!scanSignal.aborted) addGroup(group, pdfs.length > 1);
    }
  }, async (id, batch) => { await this.syncReaderPDF(id, true, undefined, batch); });
  private readonly readerSync = new ReaderSync((id, manual, win) => this.syncReaderPDF(id, manual, win),
    (id, _doc, signal, win) => this.figureSidebar.open(id, win, signal));
  private stopped = false;
  private activeSync: Promise<unknown> | null = null;
  private readonly state = new StateStore();
  private readonly engine = new SyncEngine(this.state);
  private ctx: AddonContext | null = null;
  private readonly imageSelections = new Map<string, Promise<Set<string>>>();
  private readonly readerRecognition = new ReaderRecognitionAction(async parent => {
    if (this.stopped) return '正文已保存；插件已停止，请稍后同步。';
    if (!parent?.isRegularItem?.()) return '正文已保存；该 PDF 没有关联文献，无法同步。';
    if (this.activeSync) return '正文已保存；当前同步正在运行，请完成后点击“立即同步”。';
    const keys = getSelectedCollectionKeys();
    if (!keys.length || !getPrefs().vaultPath) return '正文已保存；请先配置 Obsidian 笔记库和同步分类，再点击“立即同步”。';
    const report = await this.syncAll(getPrefs(), false, keys, undefined, parent.key);
    if (report.errors.length) return '正文已保存；Obsidian 同步失败，请在设置中重试“立即同步”。';
    return report.total ? '对应文献已同步到 Obsidian。' : '正文已保存；这篇文献不在所选同步分类中，请调整同步范围。';
  }, undefined, {
    selected: async (id, key) => (await this.selectedImages(id)).has(key),
    change: async (id, key, include) => { await this.syncReaderPDF(id, true, undefined, { key, include }); },
  });

  private async trackedNote(pdf: ZoteroItem, parent: ZoteroItem) {
    const relative = this.state.getItem(pdf.libraryID, parent.key)?.notePath;
    const vault = getPrefs().vaultPath;
    if (!relative || !vault) return;
    const path = absPath(vault, relative);
    const content = await readText(path);
    if (content && readNoteItemKey(content) === parent.key) return { content, path };
  }

  private selectedImages(attachmentID: number): Promise<Set<string>> {
    const vault = getPrefs().vaultPath;
    const id = vault + '/' + attachmentID;
    const pending = this.imageSelections.get(id);
    if (pending) return pending;
    const load = async () => {
      const selected = new Set<string>();
      if (!vault) return selected;
      const [file] = await Zotero.Items.getAsync([attachmentID]);
      if (!file?.parentItemID) return selected;
      const [parent] = await Zotero.Items.getAsync([file.parentItemID]);
      const note = parent && await this.trackedNote(file, parent);
      if (note) {
        for (const id of readImageImports(note.content).keys()) {
          const [attachment, key] = id.split('/');
          if (attachment === file.key) selected.add(key);
        }
      }
      return selected;
    };
    // Cards in one reader render together. Share the read only while it is in flight.
    const reading = load().finally(() => this.imageSelections.delete(id));
    this.imageSelections.set(id, reading);
    return reading;
  }

  async init(ctx: AddonContext): Promise<void> {
    this.stopped = false;
    this.ctx = ctx;
    Zotero.debug(
      `ObsidianSync: init ${ctx.id} v${ctx.version} (Zotero ${Zotero.version})`,
    );
    (this as any).prefsPane = new PrefsPane({
      onScheduleChanged: () => this.schedule.start(true),
      onSyncNow: (prefs, onProgress) => this.syncAll(prefs, true, getSelectedCollectionKeys(), onProgress),
    });
    await this.state.load();
    this.schedule.start();
    this.readerRecognition.start(ctx.id);
    this.figureSidebar.start(ctx.id);
    this.readerSync.start(ctx.id);
  }

  onMainWindowLoad(window: any): void {
    addToolsMenuItem(window, () => {
      this.syncAllFromPrefs().catch(e => Zotero.logError(e));
    });
  }

  onMainWindowUnload(window: any): void {
    removeToolsMenuItem(window);
  }

  async syncAllFromPrefs(): Promise<SyncReport> {
    return this.syncAll(getPrefs(), true, getSelectedCollectionKeys());
  }

  async syncAll(prefs: PluginPrefs, ui: boolean, collectionKeys?: string[], onProgress?: (progress: SyncProgress) => void, onlyItemKey?: string): Promise<SyncReport> {
    return this.runExclusive(() => {
      const work = async () => {
        if (ui && !onlyItemKey) await this.reconcileNotes(prefs.vaultPath, true);
        return this.engine.syncAll({ ...prefs, collectionKeys, onProgress, onlyItemKey });
      };
      return ui || onlyItemKey ? this.notices.run(onlyItemKey ? '当前文献' : '所选分类', work,
        typeof Services !== 'undefined' ? Services.focus?.activeWindow : undefined) : work();
    });
  }

  private async syncReaderPDF(id: number, manual: boolean, win?: Window,
    image?: { key: string; include: boolean } | PickedFigure | FigureBatch): Promise<string> {
    const [file] = await Zotero.Items.getAsync([id]);
    if (!file?.isPDFAttachment?.()) {
      if (image) throw new Error('未找到图片标注所属的 PDF');
      return '';
    }
    await Zotero.DB?.waitForTransaction();
    return this.runExclusive(async () => {
      if (!manual && !syncOnPdfCloseEnabled()) return '';
      const [parent] = file.parentItemID ? await Zotero.Items.getAsync([file.parentItemID]) : [];
      const prefs = getPrefs();
      const keys = getSelectedCollectionKeys();
      let reason = '';
      if (!parent?.isRegularItem() || parent.deleted || file.deleted) reason = '该 PDF 没有关联可同步的文献。';
      else if (!prefs.vaultPath) reason = '请先在 Obsidian 同步设置中选择笔记库。';
      else if (parent.libraryID !== Zotero.Libraries.userLibraryID ||
        !parent.getCollections().some(id => keys.includes(Zotero.Collections.get(id)?.key ?? ''))) {
        reason = '这篇文献不在所选同步分类中。';
      }
      if (reason) {
        if (manual) {
          if (!image || !('figures' in image)) this.notices.show(reason, win);
          throw new Error(reason);
        }
        return reason;
      }
      const label = parent.getField('title') || '当前文献';
      const sync = () => this.engine.syncAll({ ...prefs, collectionKeys: keys, onlyItemKey: parent.key,
          imageChange: image && ('figures' in image ? image : 'figureID' in image
            ? { figures: [{ ...image, attachmentKey: file.key }] }
            : { attachmentKey: file.key, annotationKey: image.key, include: image.include }) });
      const report = image && 'figures' in image ? await sync() : await this.notices.run(label, sync, win);
      if (report.errors.length) throw new Error(report.errors[0]);
      if (image && !report.total) throw new Error('该文献已移出同步范围');
      return '已同步 · ' + label;
    });
  }

  private async runExclusive<T>(work: () => Promise<T>): Promise<T> {
    // A PDF can close during a full sync. Read its final edits once the writer is free.
    while (this.activeSync) await this.activeSync.catch(() => {});
    if (this.stopped) throw new Error('插件已停止同步。');
    const task = work();
    this.activeSync = task;
    try {
      return await task;
    } finally {
      this.activeSync = null;
    }
  }

  private async reconcileNotes(vaultPath: string, allowPrompt: boolean): Promise<void> {
    await syncDeletedNotes(this.state, vaultPath, allowPrompt);
    await syncRestoredNotes(this.state, vaultPath);
  }

  private async autoSync(): Promise<void> {
    if (this.stopped || this.activeSync || !autoSyncEnabled()) return;
    const prefs = getPrefs();
    if (!prefs.vaultPath) return;
    await this.runExclusive(async () => {
      const collectionKeys = getSelectedCollectionKeys();
      if (!collectionKeys.length) {
        await this.reconcileNotes(prefs.vaultPath, false);
        return;
      }
      await this.notices.run('定时同步所选分类', async () => {
        await this.reconcileNotes(prefs.vaultPath, false);
        return this.engine.syncAll({ ...prefs, collectionKeys });
      });
    });
  }

  async destroy(reason: any): Promise<void> {
    this.stopped = true;
    this.schedule.stop();
    this.figureSidebar.stop();
    this.readerSync.stop();
    await this.readerRecognition.stop();
    await this.activeSync?.catch(() => {});
    this.notices.stop();
    await this.state.flush();
    Zotero.debug(`ObsidianSync: shutdown (${reason})`);
    void this.ctx;
  }
}
