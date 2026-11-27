import { StateStore } from '../state/stateStore';
import { readNoteItemKey } from '../template/noteTemplate';
import { absPath, exists, readText, ensureDir } from '../vault/fs';

function safeRelative(path: string): boolean {
  return !!path && !PathUtils.isAbsolute(path) && !path.split(/[\\/]/).some(part => part === '..' || part === '.');
}

/** Restore the entire original file before any metadata or annotation update. */
export async function restoreItemNote(state: StateStore, vaultPath: string, libraryID: number, key: string): Promise<boolean> {
  if (state.vaultPath !== vaultPath) return false;
  const note = state.getItem(libraryID, key);
  if (!note || (note.status !== 'trashed' && note.status !== 'orphaned')) return false;
  const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
  if (!item || item.deleted) return false;
  if (!safeRelative(note.notePath) || note.notePath.startsWith('.trash/')) throw new Error(`无法恢复 ${key}：原笔记路径无效。`);
  const original = absPath(vaultPath, note.notePath);
  if (note.status === 'orphaned') {
    const content = await readText(original);
    if (content && readNoteItemKey(content) === key) {
      state.upsertItem(libraryID, key, { ...note, status: 'active', deletedAt: null, trashPath: null });
    }
    return false;
  }

  let backup = note.trashPath;
  if (backup && (!safeRelative(backup) || !backup.startsWith('.trash/'))) {
    throw new Error(`无法恢复 ${key}：回收站路径无效。`);
  }
  if (!backup) {
    // Compatibility with versions that recorded deletion but not the backup path.
    const trash = PathUtils.join(vaultPath, '.trash');
    const matches: string[] = [];
    if (await exists(trash)) {
      for (const path of await IOUtils.getChildren(trash)) {
        if (!PathUtils.filename(path).includes(`-${key}-`)) continue;
        const content = await readText(path);
        if (content && readNoteItemKey(content) === key) matches.push(`.trash/${PathUtils.filename(path)}`);
      }
    }
    if (matches.length > 1) throw new Error(`无法自动恢复 ${key}：.trash 中存在多个备份，请手动确认。`);
    backup = matches[0];
  }
  const backupContent = backup ? await readText(absPath(vaultPath, backup)) : null;
  if (!backupContent) {
    // Also handles a manual restore or an interrupted move before state was saved.
    const content = await readText(original);
    if (content && readNoteItemKey(content) === key) {
      state.upsertItem(libraryID, key, { ...note, status: 'active', deletedAt: null, trashPath: null });
      await state.flush();
      return false;
    }
    throw new Error(`无法恢复 ${key}：.trash 中的原笔记已不存在或无法读取；未创建空白替代笔记。`);
  }
  if (readNoteItemKey(backupContent) !== key) throw new Error(`无法恢复 ${key}：回收站笔记标识不匹配。`);
  let destination = note.notePath;
  const base = note.notePath.replace(/\.md$/i, '');
  let suffix = 0;
  while (await exists(absPath(vaultPath, destination))) {
    destination = `${base} (恢复 ${key}${suffix ? `-${suffix}` : ''}).md`;
    suffix++;
  }
  // Persist the destination before moving, so retry after interruption finds it.
  state.upsertItem(libraryID, key, { ...note, notePath: destination, trashPath: backup });
  await state.flush();
  await ensureDir(PathUtils.parent(absPath(vaultPath, destination)));
  await IOUtils.move(absPath(vaultPath, backup!), absPath(vaultPath, destination), { noOverwrite: true });
  state.upsertItem(libraryID, key, { ...note, notePath: destination, status: 'active', deletedAt: null, trashPath: null });
  await state.flush();
  return true;
}

export async function syncRestoredNotes(state: StateStore, vaultPath: string): Promise<number> {
  if (!vaultPath || state.vaultPath !== vaultPath) return 0;
  let restored = 0;
  const errors: string[] = [];
  for (const libraryID of state.libraryIDs) {
    for (const [key, note] of Object.entries(state.library(libraryID).items)) {
      if (note.status !== 'trashed' && note.status !== 'orphaned') continue;
      try {
        if (await restoreItemNote(state, vaultPath, Number(libraryID), key)) restored++;
      } catch (e: any) { errors.push(e?.message ?? String(e)); }
    }
  }
  await state.flush();
  if (errors.length) throw new Error(`恢复完成 ${restored} 篇，失败 ${errors.length} 篇：\n${errors.join('\n')}`);
  return restored;
}
