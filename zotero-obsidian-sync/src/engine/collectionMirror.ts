/**
 * Collection tree → vault folder tree mirror.
 */

import { sanitizeFolderName, joinVaultPath } from '../paths';
import { ensureDir } from '../vault/fs';
import { StateStore } from '../state/stateStore';

export interface CollectionNode {
  id: number;
  key: string;
  name: string;
  path: string; // vault-relative folder path
  parentID: number | null;
}

export interface CollectionTree {
  byID: Map<number, CollectionNode>;
  byKey: Map<string, CollectionNode>;
}

export function buildCollectionTree(
  libraryID: number,
  rootFolder: string,
): CollectionTree {
  const all = Zotero.Collections.getByLibrary(libraryID, true) ?? [];
  const byID = new Map<number, CollectionNode>();
  const byKey = new Map<string, CollectionNode>();

  // First pass: register nodes with unresolved parents.
  for (const col of all) {
    const node: CollectionNode = {
      id: col.id,
      key: col.key,
      name: col.name ?? '',
      path: '',
      parentID: col.parentID || null,
    };
    byID.set(col.id, node);
    byKey.set(col.key, node);
  }

  // Second pass: resolve paths from the root down.
  const resolvePath = (node: CollectionNode, seen = new Set<number>()): string => {
    if (node.path) return node.path;
    if (seen.has(node.id)) {
      Zotero.debug(`ObsidianSync: collection cycle at ${node.key}`);
      return joinVaultPath(rootFolder, sanitizeFolderName(node.name));
    }
    seen.add(node.id);
    let path: string;
    if (node.parentID == null) {
      path = joinVaultPath(rootFolder, sanitizeFolderName(node.name));
    } else {
      const parent = byID.get(node.parentID);
      path = parent
        ? joinVaultPath(resolvePath(parent, seen), sanitizeFolderName(node.name))
        : joinVaultPath(rootFolder, sanitizeFolderName(node.name));
    }
    node.path = path;
    return path;
  };

  for (const node of byID.values()) resolvePath(node);
  return { byID, byKey };
}

/**
 * Ensure a vault-relative folder exists; record it in state.
 * Returns the absolute path.
 */
export async function ensureFolderPath(
  vaultPath: string,
  relativeFolder: string,
  state: StateStore,
  libraryID: number,
  collectionKey: string | null,
  collectionVersion = 0,
): Promise<string> {
  const abs = PathUtils.join(vaultPath, ...relativeFolder.split('/'));
  await ensureDir(abs);
  if (collectionKey) {
    state.upsertCollection(libraryID, collectionKey, {
      path: relativeFolder,
      version: collectionVersion,
    });
  }
  return abs;
}

/** Remove only obsolete empty folders, never user files or current hierarchy. */
export async function cleanEmptyFolders(vaultPath: string, oldPaths: Set<string>, protectedPaths: Set<string>): Promise<void> {
  const candidates = new Set<string>();
  for (const path of oldPaths) {
    if (PathUtils.isAbsolute(path) || path.split('/').some(part => part === '..' || part.startsWith('.'))) continue;
    const parts = path.split('/').filter(Boolean);
    while (parts.length) { candidates.add(parts.join('/')); parts.pop(); }
  }
  for (const path of [...candidates].sort((a, b) => b.split('/').length - a.split('/').length)) {
    if (protectedPaths.has(path)) continue;
    const absolute = PathUtils.join(vaultPath, ...path.split('/'));
    try {
      if (await IOUtils.exists(absolute) && (await IOUtils.getChildren(absolute)).length === 0) {
        await IOUtils.remove(absolute); // Non-recursive: a concurrent new file prevents removal.
      }
    } catch (e) { Zotero.debug(`ObsidianSync: retained directory ${path}: ${String(e)}`); }
  }
}
