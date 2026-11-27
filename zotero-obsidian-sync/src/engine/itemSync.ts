/**
 * Item → note conversion and conflict-safe file placement.
 */

import { sanitizeTitle, joinVaultPath } from '../paths';
import {
  NoteItemData,
  renderNote,
  updateNote,
  readNoteItemKey,
} from '../template/noteTemplate';
import { CollectionNode, CollectionTree } from './collectionMirror';
import { ItemState, StateStore } from '../state/stateStore';
import { exists, readText, writeText, absPath } from '../vault/fs';

export interface SyncedNoteResult {
  itemKey: string;
  notePath: string;
  action: 'created' | 'updated' | 'unchanged';
}

/** Format one creator for display: "Last, First" or institutional name. */
export function formatCreator(creator: any): string {
  if (!creator) return '';
  const last = (creator.lastName ?? '').trim();
  const first = (creator.firstName ?? '').trim();
  // fieldMode 1 = single-field (institutional) name stored in lastName
  if (!first || creator.fieldMode === 1) return last;
  if (!last) return first;
  return `${last}, ${first}`;
}

export function buildItemData(
  item: any,
  tree: CollectionTree,
  libraryName: string,
  rootFolder: string,
  unfiledFolder: string,
): { data: NoteItemData; primaryCollectionKey: string | null } {
  const title = (item.getField('title') ?? '').trim() || item.key;
  const creators = item.getCreators() ?? [];
  const authors = creators.map(formatCreator).filter((s: string) => s.length > 0);
  const firstAuthor = authors.length > 0 ? authors[0] : '';
  const lastAuthor =
    authors.length > 1 ? authors[authors.length - 1] : firstAuthor;

  const collectionIDs: number[] = item.getCollections?.() ?? [];
  let collectionNodes: CollectionNode[] = collectionIDs
    .map((id) => tree.byID.get(id))
    .filter((c): c is CollectionNode => !!c);
  // deterministic order: by collection path
  collectionNodes = collectionNodes.sort((a, b) =>
    a.path.localeCompare(b.path, 'zh-Hans-CN'),
  );
  const collectionPaths = collectionNodes.map((c) => c.path);

  const itemType = Zotero.ItemTypes.getName(item.itemTypeID) ?? 'item';
  const tags = (item.getTags?.() ?? []).map((t: any) => t.tag as string);

  const primaryNode = collectionNodes[0] ?? null;
  const folderPath = primaryNode
    ? primaryNode.path
    : joinVaultPath(rootFolder, unfiledFolder);

  const data: NoteItemData = {
    title,
    authors,
    firstAuthor,
    lastAuthor,
    authorCount: authors.length,
    doi: (item.getField('DOI') ?? '').trim(),
    itemType,
    libraryName,
    itemKey: item.key,
    collectionPaths,
    primaryCollectionPath: folderPath,
    selectURI: `zotero://select/library/items/${item.key}`,
    itemVersion: item.version ?? 0,
    tags,
    syncedAt: new Date().toISOString(),
  };
  return { data, primaryCollectionKey: primaryNode?.key ?? null };
}

/**
 * Decide the final note path, honoring the "single note per item key" rule:
 *  - preferred: <folder>/<Title>.md
 *  - if that path is occupied by a *different* item (or unparsable),
 *    fall back to <folder>/<Title> (<KEY>).md, which is collision-free.
 */
export async function resolveNotePath(
  vaultPath: string,
  folderPath: string,
  title: string,
  itemKey: string,
  truncateTitle: number,
): Promise<string> {
  const base = sanitizeTitle(title, truncateTitle);
  const preferred = joinVaultPath(folderPath, `${base}.md`);
  if (!(await exists(absPath(vaultPath, preferred)))) {
    return preferred;
  }
  const existing = await readText(absPath(vaultPath, preferred));
  const existingKey = existing ? readNoteItemKey(existing) : null;
  if (existingKey === itemKey) return preferred;
  return joinVaultPath(folderPath, `${base} (${itemKey}).md`);
}

function stripVolatile(content: string): string {
  return content.replace(/^(  synced_at:).*/m, '$1');
}

export async function syncItemNote(
  item: any,
  vaultPath: string,
  tree: CollectionTree,
  libraryID: number,
  libraryName: string,
  rootFolder: string,
  unfiledFolder: string,
  truncateTitle: number,
  state: StateStore,
): Promise<SyncedNoteResult> {
  const { data, primaryCollectionKey } = buildItemData(
    item,
    tree,
    libraryName,
    rootFolder,
    unfiledFolder,
  );

  // 1. remember the previous note path (if any) for this key
  const previous = state.getItem(libraryID, item.key)?.notePath;

  // 2. resolve target path
  let notePath = await resolveNotePath(
    vaultPath,
    data.primaryCollectionPath ?? joinVaultPath(rootFolder, unfiledFolder),
    data.title,
    item.key,
    truncateTitle,
  );

  // 3. If we had a previous path that still belongs to us but differs,
  //    prefer the previously-known path to avoid duplicate notes.
  if (
    previous &&
    previous !== notePath &&
    (await exists(absPath(vaultPath, previous)))
  ) {
    const prevContent = await readText(absPath(vaultPath, previous));
    const prevKey = prevContent ? readNoteItemKey(prevContent) : null;
    if (prevKey === item.key) {
      notePath = previous;
    }
  }

  const abs = absPath(vaultPath, notePath);
  const existing = await readText(abs);
  const existingKey = existing ? readNoteItemKey(existing) : null;

  let content: string;
  let action: SyncedNoteResult['action'];
  if (!existing || existingKey !== item.key) {
    content = renderNote(data);
    action = 'created';
  } else {
    content = updateNote(existing, data);
    action =
      stripVolatile(content) === stripVolatile(existing) ? 'unchanged' : 'updated';
  }

  await writeText(abs, content);

  const itemState: ItemState = {
    notePath,
    primaryCollection: primaryCollectionKey,
    collections: (item.getCollections?.() ?? [])
      .map((id: number) => tree.byID.get(id)?.key)
      .filter((k?: string): k is string => !!k),
    itemVersion: item.version ?? 0,
    annotations: state.getItem(libraryID, item.key)?.annotations ?? {},
    status: 'active',
  };
  state.upsertItem(libraryID, item.key, itemState);

  return { itemKey: item.key, notePath, action };
}
