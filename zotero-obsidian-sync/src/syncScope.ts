const PREF = 'extensions.obsidianSync.collectionKeys';

/** Persist stable keys, so renaming a collection does not change its selection. */
export function getSelectedCollectionKeys(): string[] {
  const raw = Zotero.Prefs.get(PREF, true);
  if (raw === undefined || raw === null || raw === '') {
    // Preserve the previous test scope on upgrade, without widening it.
    const matches = Zotero.Collections.getByLibrary(Zotero.Libraries.userLibraryID, true)
      .filter(c => c.name === 'Obsidian 测试');
    const keys = matches.length === 1 ? [matches[0].key] : [];
    saveSelectedCollectionKeys(keys);
    return keys;
  }
  try {
    const value = JSON.parse(String(raw));
    return Array.isArray(value) ? [...new Set(value.filter(k => typeof k === 'string'))] : [];
  } catch { return []; }
}

export function saveSelectedCollectionKeys(keys: string[]): void {
  Zotero.Prefs.set(PREF, JSON.stringify([...new Set(keys)]), true);
}
