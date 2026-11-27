import { ReaderRecognitionAction } from './vision/readerAction';
import { syncRestoredNotes } from './engine/restorations';
import { syncDeletedNotes } from './engine/deletions';
import { getSelectedCollectionKeys } from './syncScope';
/**
 * Plugin orchestrator — attached to the global `Zotero.ObsidianSync`.
 */

import { PluginPrefs, getPrefs, autoSyncEnabled } from './prefsManager';
import { PrefsPane } from './prefsPane';
import { EventObserver } from './events';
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
  private readonly events = new EventObserver(() => { void this.autoSync(); }, () => { this.pendingDeletion = true; });
  private pendingDeletion = false;
  private stopped = false;
  private activeRestore: Promise<number> | null = null;
  private activeDeletion: Promise<number> | null = null;
  private activeSync: Promise<SyncReport> | null = null;
  private readonly state = new StateStore();
  private readonly engine = new SyncEngine(this.state);
  private ctx: AddonContext | null = null;
  private syncRunning = false;
  private readonly readerRecognition = new ReaderRecognitionAction(async parent => {
    if (this.stopped) return '评论已保存；插件已停止，请稍后同步。';
    if (!parent?.isRegularItem?.()) return '评论已保存；该 PDF 没有关联文献，无法同步。';
    if (this.syncRunning) return '评论已保存；当前同步正在运行，请完成后点击“立即同步”。';
    const keys = getSelectedCollectionKeys();
    if (!keys.length || !getPrefs().vaultPath) return '评论已保存；请先配置 Obsidian 笔记库和同步分类，再点击“立即同步”。';
    const report = await this.syncAll(getPrefs(), false, keys, undefined, parent.key);
    if (report.errors.length) return '评论已保存；Obsidian 同步失败，请在设置中重试“立即同步”。';
    return report.total ? '对应文献已同步到 Obsidian。' : '评论已保存；这篇文献不在所选同步分类中，请调整同步范围。';
  });

  async init(ctx: AddonContext): Promise<void> {
    this.stopped = false;
    this.ctx = ctx;
    Zotero.debug(
      `ObsidianSync: init ${ctx.id} v${ctx.version} (Zotero ${Zotero.version})`,
    );
    (this as any).prefsPane = new PrefsPane({
      onCategoriesChanged: () => this.events.schedule(),
      onSyncNow: (prefs, onProgress) => this.syncAll(prefs, true, getSelectedCollectionKeys(), onProgress),
    });
    await this.state.load();
    this.events.start();
    this.readerRecognition.start(ctx.id);
    // Upgrade existing synced notes through the normal scoped, serialized pipeline.
    if (autoSyncEnabled() && this.state.libraryIDs.some(id =>
      Object.values(this.state.library(id).items).some(note => note.status === 'active' && note.templateVersion !== 2))) {
      this.events.schedule();
    }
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
    if (this.syncRunning) {
      throw new Error('已有同步任务正在进行，请稍候。');
    }
    this.syncRunning = true;
    const progressWindow = ui ? new Zotero.ProgressWindow({ closeOnClick: false }) : null;
    let lastProgressTime = 0;
    try {
      progressWindow?.changeHeadline('正在准备 Obsidian 同步…');
      progressWindow?.show();
      this.activeSync = this.engine.syncAll({
        onlyItemKey,
        collectionKeys,
        onProgress: progress => {
          onProgress?.(progress);
          const now = Date.now();
          if (progress.phase !== 'syncing' || now - lastProgressTime > 150 || progress.processed === progress.total) {
            lastProgressTime = now;
            progressWindow?.changeHeadline(progress.phase === 'preparing'
              ? '正在查找所选分类的历史文献…'
              : `同步进度 ${progress.processed}/${progress.total}（${progress.total ? Math.round(progress.processed / progress.total * 100) : 100}%）`);
          }
        },
        vaultPath: prefs.vaultPath,
        rootFolder: prefs.rootFolder,
        unfiledFolder: prefs.unfiledFolder,
        truncateTitle: prefs.truncateTitle,
      });
      const report = await this.activeSync;
      if (ui) this.showReport(report);
      return report;
    } finally {
      progressWindow?.close();
      this.syncRunning = false;
      this.activeSync = null;
    }
  }

  private async autoSync(): Promise<void> {
    if (this.stopped || !autoSyncEnabled() || !getPrefs().vaultPath) return;
    if (this.syncRunning) {
      this.events.schedule();
      return;
    }
    try {
      if (this.pendingDeletion) {
        this.pendingDeletion = false;
        this.syncRunning = true;
        try {
          this.activeDeletion = syncDeletedNotes(this.state, getPrefs().vaultPath);
          const moved = await this.activeDeletion;
          if (moved) {
            const pw = new Zotero.ProgressWindow({ closeOnClick: true });
            pw.changeHeadline('Obsidian 笔记已移入 .trash');
            pw.addDescription(`已移动 ${moved} 篇笔记，可从 Vault 的 .trash 文件夹恢复。`);
            pw.show();
            pw.startCloseTimer(6000);
          }
        } finally {
          this.activeDeletion = null;
          this.syncRunning = false;
        }
      }
      if (this.stopped) return;
      this.syncRunning = true;
      try {
        this.activeRestore = syncRestoredNotes(this.state, getPrefs().vaultPath);
        const restored = await this.activeRestore;
        if (restored) {
          const pw = new Zotero.ProgressWindow({ closeOnClick: true });
          pw.changeHeadline('Obsidian 原笔记已恢复');
          pw.addDescription(`已从 .trash 恢复 ${restored} 篇原笔记，手写内容已保留。原路径被占用时会使用带「恢复」的新文件名。`);
          pw.show();
          pw.startCloseTimer(8000);
        }
      } finally {
        this.activeRestore = null;
        this.syncRunning = false;
      }
      if (this.stopped) return;
      const keys = getSelectedCollectionKeys();
      if (!keys.length) return;
      // Background notifications must not open progress/completion windows.
      // Keep failures visible; explicit user sync still requests UI above.
      const report = await this.syncAll(getPrefs(), false, keys);
      if (report.errors.length) this.showReport(report);
    } catch (e) {
      this.reportError(e);
    }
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
    this.events.stop();
    await this.readerRecognition.stop();
    await this.activeDeletion?.catch(() => {});
    await this.activeRestore?.catch(() => {});
    await this.activeSync?.catch(() => {});
    await this.state.flush();
    Zotero.debug(`ObsidianSync: shutdown (${reason})`);
    void this.ctx;
  }
}
