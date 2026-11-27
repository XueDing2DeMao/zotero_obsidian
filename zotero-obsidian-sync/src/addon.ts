/**
 * Plugin orchestrator — attached to the global `Zotero.ObsidianSync`.
 */

import { PluginPrefs, getPrefs } from './prefsManager';
import { PrefsPane } from './prefsPane';
import { EventObserver } from './events';
import { SyncEngine, SyncReport } from './engine/syncEngine';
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
  private readonly events = new EventObserver();
  private readonly state = new StateStore();
  private readonly engine = new SyncEngine(this.state);
  private ctx: AddonContext | null = null;
  private syncRunning = false;

  async init(ctx: AddonContext): Promise<void> {
    this.ctx = ctx;
    Zotero.debug(
      `ObsidianSync: init ${ctx.id} v${ctx.version} (Zotero ${Zotero.version})`,
    );
    (this as any).prefsPane = new PrefsPane({
      onSyncNow: (prefs) => this.syncAll(prefs, false),
    });
    await this.state.load();
    this.events.start();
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
    return this.syncAll(getPrefs(), true);
  }

  async syncAll(prefs: PluginPrefs, ui: boolean): Promise<SyncReport> {
    if (this.syncRunning) {
      throw new Error('已有同步任务正在进行，请稍候。');
    }
    this.syncRunning = true;
    try {
      const report = await this.engine.syncAll({
        vaultPath: prefs.vaultPath,
        rootFolder: prefs.rootFolder,
        unfiledFolder: prefs.unfiledFolder,
        truncateTitle: prefs.truncateTitle,
      });
      if (ui) this.showReport(report);
      return report;
    } finally {
      this.syncRunning = false;
    }
  }

  showReport(report: SyncReport): void {
    const pw = new Zotero.ProgressWindow({ closeOnClick: true });
    pw.changeHeadline('Zotero → Obsidian 同步');
    pw.addDescription(
      `共 ${report.total} 条 · 新建 ${report.created} · 更新 ${report.updated}` +
        ` · 无变化 ${report.unchanged}` +
        (report.errors.length ? ` · 错误 ${report.errors.length}` : ''),
    );
    pw.show();
    pw.startCloseTimer(6000);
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
    this.events.stop();
    await this.state.flush();
    Zotero.debug(`ObsidianSync: shutdown (${reason})`);
    void this.ctx;
  }
}
