/**
 * Plugin state persisted at
 *   <Zotero data directory>/zotero-obsidian-sync/state.json
 *
 * Design (§4.1): item key is the sync primary key; file names are never
 * authoritative. Saves are debounced so bursts of annotation events don't
 * hammer the disk.
 */

export interface ItemState {
  notePath: string; // vault-relative, '/' separators
  filenameBase?: string; // Last applied metadata-derived filename, without suffix
  primaryCollection: string | null; // collection key
  collections: string[]; // collection keys
  itemVersion: number;
  templateVersion?: number;
  annotations: Record<string, number>; // annotationKey -> rendered version
  status: 'active' | 'trashed' | 'orphaned';
  deletedAt?: number | null;
  trashPath?: string | null; // vault-relative backup of the complete original note
}

export interface LibraryState {
  items: Record<string, ItemState>;
  collections: Record<string, { path: string; version: number }>;
}

export interface SyncState {
  schema: 1;
  vaultPath: string;
  rootFolder: string;
  libraries: Record<string, LibraryState>;
}

export function emptyState(): SyncState {
  return { schema: 1, vaultPath: '', rootFolder: 'Zotero', libraries: {} };
}

function statePath(): string {
  return PathUtils.join(
    Zotero.DataDirectory.dir,
    'zotero-obsidian-sync',
    'state.json',
  );
}

export class StateStore {
  private data: SyncState = emptyState();
  private saveTimer: any = null;
  private dirty = false;

  async load(): Promise<void> {
    try {
      const text = await IOUtils.readUTF8(statePath());
      const parsed = JSON.parse(text);
      if (parsed && parsed.schema === 1) this.data = parsed;
    } catch {
      this.data = emptyState();
    }
  }

  get libraryIDs(): string[] {
    return Object.keys(this.data.libraries);
  }

  library(libraryID: number | string): LibraryState {
    const key = String(libraryID);
    if (!this.data.libraries[key]) {
      this.data.libraries[key] = { items: {}, collections: {} };
    }
    return this.data.libraries[key];
  }

  get vaultPath(): string {
    return this.data.vaultPath;
  }

  setVaultPath(vaultPath: string): void {
    this.data.vaultPath = vaultPath;
    this.scheduleSave();
  }

  get rootFolder(): string {
    return this.data.rootFolder || 'Zotero';
  }

  setRootFolder(rootFolder: string): void {
    this.data.rootFolder = rootFolder;
    this.scheduleSave();
  }

  upsertItem(
    libraryID: number | string,
    itemKey: string,
    item: ItemState,
  ): void {
    this.library(libraryID).items[itemKey] = item;
    this.scheduleSave();
  }

  getItem(
    libraryID: number | string,
    itemKey: string,
  ): ItemState | undefined {
    return this.library(libraryID).items[itemKey];
  }

  upsertCollection(
    libraryID: number | string,
    collectionKey: string,
    value: { path: string; version: number },
  ): void {
    this.library(libraryID).collections[collectionKey] = value;
    this.scheduleSave();
  }

  private scheduleSave(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save()
        .catch((e) => Zotero.logError(e))
        .then(() => {
          this.dirty = false;
        });
    }, 2000);
  }

  async save(): Promise<void> {
    const path = statePath();
    await IOUtils.makeDirectory(PathUtils.parent(path), {
      createAncestors: true,
      ignoreExisting: true,
    });
    await IOUtils.writeUTF8(path, JSON.stringify(this.data, null, 2), {
      mode: 'overwrite',
      tmpPath: `${path}.tmp`,
    });
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.dirty) {
      await this.save();
      this.dirty = false;
    }
  }
}
