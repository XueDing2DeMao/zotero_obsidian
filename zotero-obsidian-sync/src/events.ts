/**
 * Notifier wiring (M1: observe + log only; M2 will act on events).
 */

export const OBSERVED_TYPES = [
  'item',
  'collection',
  'collection-item',
  'trash',
];

export class EventObserver {
  private observerId: string | null = null;

  start(): void {
    if (this.observerId) return;
    this.observerId = Zotero.Notifier.registerObserver(
      {
        notify: (
          event: string,
          type: string,
          ids: number[] | string[],
          extraData?: Record<string, any>,
        ) => {
          // M1: diagnostic logging only — M2 turns this into incremental sync.
          Zotero.debug(
            `ObsidianSync event: ${event} ${type} [${ids.join(', ')}]`,
          );
          void extraData;
        },
      },
      OBSERVED_TYPES,
      'zotero-obsidian-sync',
    );
  }

  stop(): void {
    if (this.observerId) {
      Zotero.Notifier.unregisterObserver(this.observerId);
      this.observerId = null;
    }
  }
}
