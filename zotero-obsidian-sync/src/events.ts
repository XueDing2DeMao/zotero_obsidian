/** Debounce Zotero notifications; reconcile the small test collection after commits. */
export const OBSERVED_TYPES = ['item', 'item-tag', 'collection', 'collection-item', 'trash'];

export class EventObserver {
  private observerId: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private onChange: () => void, private onDeletion: () => void = () => {}) {}

  schedule(): void {
    if (!this.observerId) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onChange();
    }, 1500);
  }

  start(): void {
    if (this.observerId) return;
    this.observerId = Zotero.Notifier.registerObserver({
      notify: (event: string, type: string) => {
        if (type === 'item' && (event === 'trash' || event === 'delete')) this.onDeletion();
        if (['add', 'modify', 'delete', 'trash', 'restore', 'remove'].includes(event)) {
          this.schedule();
        }
      },
    }, OBSERVED_TYPES, 'zotero-obsidian-sync');
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.observerId) Zotero.Notifier.unregisterObserver(this.observerId);
    this.observerId = null;
  }
}
