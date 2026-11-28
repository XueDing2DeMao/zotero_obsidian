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
  private readonly readerSync = new ReaderSync((id, manual, win) => this.syncReaderPDF(id, manual, win));
  private stopped = false;
  private activeSync: Promise<unknown> | null = null;
  private readonly state = new StateStore();
  private readonly engine = new SyncEngine(this.state);
  private ctx: AddonContext | null = null;
  private readonly readerRecognition = new ReaderRecognitionAction(async parent => {
    if (this.stopped) return '正文已保存；插件已停止，请稍后同步。';
    if (!parent?.isRegularItem?.()) return '正文已保存；该 PDF 没有关联文献，无法同步。';
    if (this.activeSync) return '正文已保存；当前同步正在运行，请完成后点击“立即同步”。';
    const keys = getSelectedCollectionKeys();
    if (!keys.length || !getPrefs().vaultPath) return '正文已保存；请先配置 Obsidian 笔记库和同步分类，再点击“立即同步”。';
    const report = await this.syncAll(getPrefs(), false, keys, undefined, parent.key);
    if (report.errors.length) return '正文已保存；Obsidian 同步失败，请在设置中重试“立即同步”。';
    return report.total ? '对应文献已同步到 Obsidian。' : '正文已保存；这篇文献不在所选同步分类中，请调整同步范围。';
  });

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

  private async syncReaderPDF(id: number, manual: boolean, win?: Window): Promise<string> {
    const [file] = await Zotero.Items.getAsync([id]);
    if (!file?.isPDFAttachment?.()) return '';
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
          this.notices.show(reason, win);
          throw new Error(reason);
        }
        return reason;
      }
      const label = parent.getField('title') || '当前文献';
      const report = await this.notices.run(label, () =>
        this.engine.syncAll({ ...prefs, collectionKeys: keys, onlyItemKey: parent.key }), win);
      if (report.errors.length) throw new Error(report.errors[0]);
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
    this.readerSync.stop();
    await this.readerRecognition.stop();
    await this.activeSync?.catch(() => {});
    this.notices.stop();
    await this.state.flush();
    Zotero.debug(`ObsidianSync: shutdown (${reason})`);
    void this.ctx;
  }
}
