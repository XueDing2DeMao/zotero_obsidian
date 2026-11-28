import type { ImageImportChange } from './annotationImages';
import { loadJournalRanks } from './journalMetrics';
import { ensureTagStyles } from '../template/tagStyles';
/**
 * Full-library sync engine (M1): mirrors the collection tree into the vault
 * and creates/updates one note per top-level regular item.
 */

import { joinVaultPath } from '../paths';
import { buildCollectionTree, ensureFolderPath, cleanEmptyFolders } from './collectionMirror';
import { syncItemNote } from './itemSync';
import { StateStore } from '../state/stateStore';
import { testVaultWritable } from '../vault/vaultStore';

export interface SyncOptions {
  onlyItemKey?: string;
  imageChange?: ImageImportChange;
  vaultPath: string;
  rootFolder: string;
  unfiledFolder: string;
  truncateTitle: number;
  collectionKeys?: string[];
  onProgress?: (progress: SyncProgress) => void;
}

export interface SyncProgress {
  phase: 'preparing' | 'syncing' | 'done';
  processed: number;
  total: number;
  title: string;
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

    const libraryID = Zotero.Libraries.userLibraryID;
    const tree = buildCollectionTree(libraryID, options.rootFolder);
    options.onProgress?.({ phase: 'preparing', processed: 0, total: 0, title: '' });
    const selectedKeys = options.collectionKeys === undefined ? undefined : [...new Set(options.collectionKeys)];
    if (selectedKeys) {
      if (!selectedKeys.length) throw new Error('请先选择至少一个 Zotero 分类。');
      const missing = selectedKeys.filter(key => !tree.byKey.has(key));
      if (missing.length) throw new Error(`所选分类已不存在，请刷新分类列表并重新保存：${missing.join(', ')}`);
      const allowed = new Set(selectedKeys.map(key => tree.byKey.get(key)!.id));
      for (const [id, node] of tree.byID) {
        if (!allowed.has(id)) {
          tree.byID.delete(id);
          tree.byKey.delete(node.key);
        }
      }
    }

    // Reader actions already know the item key. Avoid searching every selected collection.
    const target = options.onlyItemKey ? await Zotero.Items.getByLibraryAndKeyAsync(libraryID, options.onlyItemKey) : undefined;
    if (options.onlyItemKey && (!target || !target.isRegularItem() || target.deleted ||
      (selectedKeys && !target.getCollections().some(id => tree.byID.has(id))))) return report;
    const targetCollections = target ? new Set(target.getCollections()) : undefined;
    const oldFolders = new Set<string>();
    const protectedFolders = new Set<string>();
    const protect = (path: string) => {
      const parts = path.split('/').filter(Boolean);
      while (parts.length) { protectedFolders.add(parts.join('/')); parts.pop(); }
    };
    protect(options.rootFolder);
    if (!selectedKeys) protect(joinVaultPath(options.rootFolder, options.unfiledFolder));
    for (const node of tree.byID.values()) {
      protect(node.path);
      if ((!targetCollections || targetCollections.has(node.id)) && this.state.vaultPath === options.vaultPath) {
        const old = this.state.library(libraryID).collections[node.key]?.path;
        if (old && old !== node.path) oldFolders.add(old);
      }
    }

    const writableError = await testVaultWritable(options.vaultPath);
    if (writableError) throw new Error(writableError);

    await ensureTagStyles(options.vaultPath);
    this.state.setVaultPath(options.vaultPath);
    this.state.setRootFolder(options.rootFolder);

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
    if (!selectedKeys) await ensureFolderPath(
      options.vaultPath,
      joinVaultPath(options.rootFolder, options.unfiledFolder),
      this.state,
      libraryID,
      null,
    );

    // Query exactly the checked collections. Full paths were resolved before filtering.
    const items: ZoteroItem[] = target ? [target] : [];
    if (!target) {
      const idSet = new Set<number>();
      for (const key of selectedKeys ?? [undefined]) {
        const search = new Zotero.Search();
        search.libraryID = libraryID;
        search.addCondition('noChildren', 'true');
        if (key) {
          search.addCondition('collection', 'is', key);
        }
        for (const id of await search.search()) idSet.add(id);
      }
      const ids = [...idSet];
      for (let offset = 0; offset < ids.length; offset += 100) {
        const batch = await Zotero.Items.getAsync(ids.slice(offset, offset + 100));
        items.push(...batch.filter(item => item.isRegularItem() && !item.deleted
          && (!selectedKeys || item.getCollections().some(id => tree.byID.has(id)))));
        await new Promise(r => setTimeout(r, 0));
      }
    }
    report.total = items.length;
    options.onProgress?.({ phase: 'syncing', processed: 0, total: items.length, title: '' });

    // Materialize every collection folder so the hierarchy is complete
    // even before its items are written. Reader actions only need the current item's folders.
    for (const node of tree.byID.values()) {
      if (targetCollections && !targetCollections.has(node.id)) continue;
      await ensureFolderPath(
        options.vaultPath,
        node.path,
        this.state,
        libraryID,
        node.key,
      );
    }

    const journalRanks = await loadJournalRanks();
    const batchSize = 10;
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
          journalRanks,
          false,
          target ? options.imageChange : undefined,
        );
        if (result.movedFrom) oldFolders.add(result.movedFrom.slice(0, result.movedFrom.lastIndexOf('/')));
        if (result.action === 'created') report.created++;
        else if (result.action === 'updated') report.updated++;
        else report.unchanged++;
      } catch (e: any) {
        Zotero.logError(e);
        report.errors.push(`${item.key}: ${e?.message ?? e}`);
      }
      options.onProgress?.({ phase: 'syncing', processed: i + 1, total: items.length, title: item.getField('title') || item.key });
      if ((i + 1) % batchSize === 0) {
        Zotero.debug(
          `ObsidianSync: ${i + 1}/${items.length} processed`,
        );
        // yield to the event loop between batches
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await this.state.flush();
    await cleanEmptyFolders(options.vaultPath, oldFolders, protectedFolders);
    options.onProgress?.({ phase: 'done', processed: items.length, total: items.length, title: '' });
    return report;
  }
}
