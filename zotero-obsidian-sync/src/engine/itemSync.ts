import { journalLabel, JournalRanks } from './journalMetrics';
import { restoreItemNote } from './restorations';
import type { ImageImportChange } from './annotationImages';
import { updateAnnotations } from './annotations';
/**
 * Item → note conversion and conflict-safe file placement.
 */

import { sanitizeTitle, joinVaultPath, literatureFilename } from '../paths';
import {
  NoteItemData,
  renderNote,
  updateNote,
  readNoteItemKey,
  needsTemplateMigration,
} from '../template/noteTemplate';
import { CollectionNode, CollectionTree } from './collectionMirror';
import { ItemState, StateStore } from '../state/stateStore';
import { exists, readText, writeText, absPath, ensureDir } from '../vault/fs';

export interface SyncedNoteResult {
  itemKey: string;
  notePath: string;
  action: 'created' | 'updated' | 'unchanged';
  movedFrom?: string;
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
  journalRanks?: JournalRanks,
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
    journal: journalLabel(item, journalRanks),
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
  let candidate = joinVaultPath(folderPath, `${base}.md`);
  let suffix = 0;
  while (await exists(absPath(vaultPath, candidate))) {
    const content = await readText(absPath(vaultPath, candidate));
    if (content && readNoteItemKey(content) === itemKey) return candidate;
    candidate = joinVaultPath(folderPath, `${base} (${itemKey}${suffix ? `-${suffix}` : ''}).md`);
    suffix++;
  }
  return candidate;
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
  journalRanks?: JournalRanks,
  manualVision = false,
  imageChange?: ImageImportChange,
): Promise<SyncedNoteResult> {
  await restoreItemNote(state, vaultPath, libraryID, item.key);
  const { data, primaryCollectionKey } = buildItemData(
    item,
    tree,
    libraryName,
    rootFolder,
    unfiledFolder,
    journalRanks,
  );

  // 1. remember the previous note path (if any) for this key
  const previous = state.getItem(libraryID, item.key)?.notePath;
  if (previous && await exists(absPath(vaultPath, previous))) {
    const previousContent = await readText(absPath(vaultPath, previous));
    if (!previousContent || readNoteItemKey(previousContent) !== item.key) {
      throw new Error('已同步笔记的文献标识或属性无法识别，已停止更新以保护原文：' + previous);
    }
  }

  const creators = item.getCreators() ?? [];
  const authorID = (Zotero as any).CreatorTypes?.getID?.('author');
  const author = creators.find((c: any) => c.creatorType === 'author' || (authorID !== undefined && c.creatorTypeID === authorID)) ?? creators[0];
  const filenameBase = literatureFilename(String(item.getField('date') ?? ''), author, data.title);

  // 2. resolve target path
  let notePath = await resolveNotePath(
    vaultPath,
    data.primaryCollectionPath ?? joinVaultPath(rootFolder, unfiledFolder),
    filenameBase,
    item.key,
    Number.MAX_SAFE_INTEGER,
  );

  let movedFrom: string | undefined;
  if (previous && await exists(absPath(vaultPath, previous))) {
    const previousFolder = previous.slice(0, previous.lastIndexOf('/'));
    const targetFolder = data.primaryCollectionPath ?? joinVaultPath(rootFolder, unfiledFolder);
    if (notePath === previous || (previousFolder === targetFolder && state.getItem(libraryID, item.key)?.filenameBase === filenameBase)) {
      // Preserve collision suffixes while naming metadata and folder remain unchanged.
      notePath = previous;
    } else {
      // Even a second file with the same item key may contain different handwriting.
      // Do not overwrite it when relocating the tracked original.
      const base = notePath.replace(/\.md$/i, '');
      let suffix = 1;
      while (await exists(absPath(vaultPath, notePath))) {
        notePath = `${base} (迁移 ${item.key}-${suffix++}).md`;
      }
      movedFrom = previous;
    }
  }

  const abs = absPath(vaultPath, notePath);
  const existing = await readText(absPath(vaultPath, movedFrom ?? notePath));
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

  content = await updateAnnotations(content, item, vaultPath, manualVision, {
    notePath: abs,
    previousNotePath: movedFrom ? absPath(vaultPath, movedFrom) : undefined,
    change: imageChange,
  });
  if (existing && existingKey === item.key) {
    action = stripVolatile(content) === stripVolatile(existing) ? 'unchanged' : 'updated';
  }
  if (movedFrom) action = 'updated';
  if (action !== 'unchanged') {
    // First vision update gets a complete, immutable pre-upgrade note backup.
    if (existing && content.includes('<!-- zos:vision:')) {
      const backupDir = PathUtils.join(vaultPath, '.zotero-obsidian-sync', 'pre-vision-backups');
      await ensureDir(backupDir);
      const backup = PathUtils.join(backupDir, `${libraryID}-${item.key}.md`);
      if (!await exists(backup)) await IOUtils.writeUTF8(backup, existing, { noOverwrite: true });
    }
    if (existing && existingKey === item.key && needsTemplateMigration(existing)) {
      const backupDir = PathUtils.join(vaultPath, '.zotero-obsidian-sync', 'template-v2-backups');
      await ensureDir(backupDir);
      const backup = PathUtils.join(backupDir, `${libraryID}-${item.key}.md`);
      if (!await exists(backup)) await IOUtils.writeUTF8(backup, existing, { noOverwrite: true });
    }
    // Rendering an uncached figure can take seconds. Keep edits made in Obsidian during the render.
    if (await readText(absPath(vaultPath, movedFrom ?? notePath)) !== existing) {
      throw new Error('同步期间文献笔记已更改，请重新同步');
    }
    if (movedFrom) {
      await ensureDir(PathUtils.parent(abs));
      await IOUtils.move(absPath(vaultPath, movedFrom), abs, { noOverwrite: true });
      const oldState = state.getItem(libraryID, item.key)!;
      state.upsertItem(libraryID, item.key, { ...oldState, notePath });
      await state.flush();
    }
    await writeText(abs, content);
  }

  const itemState: ItemState = {
    notePath,
    filenameBase,
    primaryCollection: primaryCollectionKey,
    collections: (item.getCollections?.() ?? [])
      .map((id: number) => tree.byID.get(id)?.key)
      .filter((k?: string): k is string => !!k),
    itemVersion: item.version ?? 0,
    templateVersion: 2,
    annotations: state.getItem(libraryID, item.key)?.annotations ?? {},
    status: 'active',
  };
  state.upsertItem(libraryID, item.key, itemState);

  return { itemKey: item.key, notePath, action, movedFrom };
}
