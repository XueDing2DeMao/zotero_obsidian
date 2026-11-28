import { autoSyncEnabled, getAutoSyncMinutes } from './prefsManager';

const NEXT_RUN = 'extensions.obsidianSync.nextAutoSyncAt';

export class AutoSyncSchedule {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private onDue: () => Promise<void>) {}

  start(reset = false): void {
    this.stop();
    if (!autoSyncEnabled()) return;
    const now = Date.now();
    const interval = getAutoSyncMinutes() * 60_000;
    // Keep the deadline across short Zotero sessions. A missed interval runs once.
    const saved = Number(Zotero.Prefs.get(NEXT_RUN, true));
    const deadline = !reset && Number.isSafeInteger(saved) && saved > 0
      ? Math.min(saved, now + interval) : now + interval;
    if (deadline !== saved) Zotero.Prefs.set(NEXT_RUN, String(deadline), true);
    this.timer = setTimeout(() => {
      this.start(true);
      return this.onDue().catch(error => Zotero.logError(error));
    }, Math.max(0, deadline - now));
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
