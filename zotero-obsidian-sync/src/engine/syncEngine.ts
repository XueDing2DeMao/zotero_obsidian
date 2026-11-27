/**
 * Full-library sync engine (M1): mirrors the collection tree into the vault
 * and creates/updates one note per top-level regular item.
 */

import { joinVaultPath } from '../paths';
import { buildCollectionTree, ensureFolderPath } from './collectionMirror';
import { syncItemNote } from './itemSync';
import { StateStore } from '../state/stateStore';
import { testVaultWritable } from '../vault/vaultStore';

export interface SyncOptions {
  vaultPath: string;
  rootFolder: string;
  unfiledFolder: string;
  truncateTitle: number;
}

export interface SyncReport {
  total: number;
  created: number;
  updated: number;
  unchanged: number;
  errors: string[];
}

export class SyncEngine {
  constructor(private state: StateStore) {}

  async syncAll(options: SyncOptions): Promise<SyncReport> {
    const report: SyncReport = {
      total: 0,
      created: 0,
      updated: 0,
      unchanged: 0,
      errors: [],
    };

    const writableError = await testVaultWritable(options.vaultPath);
    if (writableError) throw new Error(writableError);

    this.state.setVaultPath(options.vaultPath);
    this.state.setRootFolder(options.rootFolder);

    const libraryID = Zotero.Libraries.userLibraryID;
    const libraryName =
      Zotero.Libraries.get(libraryID)?.name ?? 'My Library';

    // Ensure root + unfiled folders exist.
    const rootPath = joinVaultPath(options.rootFolder);
    await ensureFolderPath(
      options.vaultPath,
      rootPath,
      this.state,
      libraryID,
      null,
    );
    await ensureFolderPath(
      options.vaultPath,
      joinVaultPath(options.rootFolder, options.unfiledFolder),
      this.state,
      libraryID,
      null,
    );

    // Top-level items of the user library (trashed excluded by default).
    const search = new Zotero.Search();
    search.libraryID = libraryID;
    search.addCondition('noChildren', 'true');
    const ids = await search.search();
    let items = await Zotero.Items.getAsync(ids);
    items = items.filter(
      (item: any) => item.isRegularItem() && !item.deleted,
    );
    report.total = items.length;
    Zotero.debug(`ObsidianSync: full sync of ${items.length} items`);

    const tree = buildCollectionTree(libraryID, options.rootFolder);

    // Materialize every collection folder so the hierarchy is complete
    // even before its items are written.
    for (const node of tree.byID.values()) {
      await ensureFolderPath(
        options.vaultPath,
        node.path,
        this.state,
        libraryID,
        node.key,
      );
    }

    const batchSize = 100;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      try {
        const result = await syncItemNote(
          item,
          options.vaultPath,
          tree,
          libraryID,
          libraryName,
          options.rootFolder,
          options.unfiledFolder,
          options.truncateTitle,
          this.state,
        );
        if (result.action === 'created') report.created++;
        else if (result.action === 'updated') report.updated++;
        else report.unchanged++;
      } catch (e: any) {
        Zotero.logError(e);
        report.errors.push(`${item.key}: ${e?.message ?? e}`);
      }
      if ((i + 1) % batchSize === 0) {
        Zotero.debug(
          `ObsidianSync: ${i + 1}/${items.length} processed`,
        );
        // yield to the event loop between batches
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await this.state.flush();
    return report;
  }
}
