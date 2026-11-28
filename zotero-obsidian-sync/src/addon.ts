import { ReaderRecognitionAction } from './vision/readerAction';
import { syncRestoredNotes } from './engine/restorations';
import { syncDeletedNotes } from './engine/deletions';
import { getSelectedCollectionKeys } from './syncScope';
/**
 * Plugin orchestrator — attached to the global `Zotero.ObsidianSync`.
 */

import { PluginPrefs, getPrefs, autoSyncEnabled } from './prefsManager';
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
  }

  onMainWindowLoad(window: any): void {
    addToolsMenuItem(window, () => {
      this.syncAllFromPrefs().catch((e) => this.reportError(e));
    });
  }

  onMainWindowUnload(window: any): void {
    removeToolsMenuItem(window);
  }

  async syncAllFromPrefs(): Promise<SyncReport> {
    return this.syncAll(getPrefs(), true, getSelectedCollectionKeys());
  }

  async syncAll(prefs: PluginPrefs, ui: boolean, collectionKeys?: string[], onProgress?: (progress: SyncProgress) => void, onlyItemKey?: string): Promise<SyncReport> {
    return this.runExclusive(async () => {
      if (ui && !onlyItemKey) await this.reconcileNotes(prefs.vaultPath, true);
      const report = await this.engine.syncAll({ ...prefs, collectionKeys, onProgress, onlyItemKey });
      // The preferences pane already shows progress and results inline.
      if (ui && !onProgress) this.showReport(report);
      return report;
    });
  }

  private async runExclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.activeSync) throw new Error('已有同步任务正在进行，请稍候。');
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
      await this.reconcileNotes(prefs.vaultPath, false);
      const collectionKeys = getSelectedCollectionKeys();
      if (this.stopped || !autoSyncEnabled() || !collectionKeys.length) return;
      // Per-item failures are logged by the engine. The timer logs rejected runs.
      await this.engine.syncAll({ ...prefs, collectionKeys });
    });
  }

  showReport(report: SyncReport): void {
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline(report.errors.length ? 'Obsidian 同步完成（有失败项）' : 'Obsidian 同步完成');
    pw.addDescription(
      `共 ${report.total} 条 · 新建 ${report.created} · 更新 ${report.updated}` +
        ` · 无变化 ${report.unchanged}` +
        (report.errors.length ? ` · 错误 ${report.errors.length}` : ''),
    );
    if (report.errors.length) pw.addDescription(report.errors.slice(0, 3).join('；'));
    pw.show();
    pw.startCloseTimer(report.errors.length ? 15000 : 6000);
  }

  reportError(e: any): void {
    Zotero.logError(e);
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline('Zotero → Obsidian 同步失败');
    pw.addDescription(String(e?.message ?? e));
    pw.show();
    pw.startCloseTimer(10000);
  }

  async destroy(reason: any): Promise<void> {
    this.stopped = true;
    this.schedule.stop();
    await this.readerRecognition.stop();
    await this.activeSync?.catch(() => {});
    await this.state.flush();
    Zotero.debug(`ObsidianSync: shutdown (${reason})`);
    void this.ctx;
  }
}
