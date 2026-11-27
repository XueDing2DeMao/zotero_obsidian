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
  const all = Zotero.Collections.getByLibrary(libraryID, false) ?? [];
  const byID = new Map<number, CollectionNode>();
  const byKey = new Map<string, CollectionNode>();

  // First pass: register nodes with unresolved parents.
  for (const col of all) {
    const node: CollectionNode = {
      id: col.id,
      key: col.key,
      name: sanitizeFolderName(col.name ?? ''),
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
      return joinVaultPath(rootFolder, node.name);
    }
    seen.add(node.id);
    let path: string;
    if (node.parentID == null) {
      path = joinVaultPath(rootFolder, node.name);
    } else {
      const parent = byID.get(node.parentID);
      path = parent
        ? joinVaultPath(resolvePath(parent, seen), node.name)
        : joinVaultPath(rootFolder, node.name);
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
