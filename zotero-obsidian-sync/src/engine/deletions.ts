import { StateStore } from '../state/stateStore';
import { readNoteItemKey } from '../template/noteTemplate';
import { absPath, moveToTrash, readText } from '../vault/fs';

const PREF = 'extensions.obsidianSync.deletionPolicy';
export type DeletionPolicy = 'ask' | 'trash' | 'keep';
export function getDeletionPolicy(): DeletionPolicy {
  const value = Zotero.Prefs.get(PREF, true);
  return value === 'trash' || value === 'keep' ? value : 'ask';
}
export function setDeletionPolicy(value: DeletionPolicy): void {
  Zotero.Prefs.set(PREF, value, true);
}

/** Only a user-initiated sync may ask for a deletion decision. */
export async function syncDeletedNotes(state: StateStore, vaultPath: string, allowPrompt = true): Promise<number> {
  if (!vaultPath || state.vaultPath !== vaultPath) return 0;
  if (!allowPrompt && getDeletionPolicy() === 'ask') return 0;
  const candidates: Array<{ libraryID: number; key: string; path: string }> = [];
  for (const libraryID of state.libraryIDs) {
    for (const [key, note] of Object.entries(state.library(libraryID).items)) {
      if (note.status !== 'active') continue;
      const source = await Zotero.Items.getByLibraryAndKeyAsync(Number(libraryID), key);
      if (source && !source.deleted) continue;
      // Never follow a path outside the configured vault or touch an unrelated note.
      if (!note.notePath || PathUtils.isAbsolute(note.notePath)
        || note.notePath.split(/[\\/]/).some(part => part === '..' || part === '.')) continue;
      const content = await readText(absPath(vaultPath, note.notePath));
      if (content === null || readNoteItemKey(content) !== key) continue;
      candidates.push({ libraryID: Number(libraryID), key, path: note.notePath });
    }
  }
  if (!candidates.length) return 0;
  let policy = getDeletionPolicy();
  if (policy === 'ask') {
    if (!allowPrompt) return 0;
    const prompt = Services.prompt;
    const remember = { value: false };
    const flags = prompt.BUTTON_POS_0 * prompt.BUTTON_TITLE_IS_STRING
      + prompt.BUTTON_POS_1 * prompt.BUTTON_TITLE_IS_STRING + prompt.BUTTON_POS_1_DEFAULT;
    const answer = prompt.confirmEx(
      Zotero.getMainWindow(), 'Zotero 文献已删除',
      `检测到 ${candidates.length} 篇已同步文献被移入 Zotero 回收站或永久删除。\n\n是否将对应 Obsidian 笔记移入 Vault 的 .trash？其中的手写内容也会随整篇笔记移动，可从 .trash 恢复。\n\n`
        + candidates.slice(0, 8).map(c => c.path).join('\n')
        + (candidates.length > 8 ? '\n…' : ''),
      flags, '移入 .trash', '保留笔记', null,
      '以后不再提醒（记住本次选择，可在设置中更改）', remember,
    );
    policy = answer === 0 ? 'trash' : 'keep';
    if (remember.value && (answer === 0 || answer === 1)) setDeletionPolicy(policy);
  }
  let moved = 0;
  for (const candidate of candidates) {
    // The user may restore an item while a dialog is open. Check again.
    const source = await Zotero.Items.getByLibraryAndKeyAsync(candidate.libraryID, candidate.key);
    if (source && !source.deleted) continue;
    const note = state.getItem(candidate.libraryID, candidate.key)!;
    let trashPath: string | null = null;
    if (policy === 'trash') {
      const content = await readText(absPath(vaultPath, candidate.path));
      if (!content || readNoteItemKey(content) !== candidate.key) continue;
      const destination = await moveToTrash(vaultPath, candidate.path, `${candidate.key}-${Date.now()}`);
      if (!destination) continue;
      trashPath = `.trash/${PathUtils.filename(destination)}`;
      moved++;
    }
    state.upsertItem(candidate.libraryID, candidate.key, {
      ...note, trashPath, status: policy === 'trash' ? 'trashed' : 'orphaned', deletedAt: Date.now(),
    });
  }
  await state.flush();
  return moved;
}
