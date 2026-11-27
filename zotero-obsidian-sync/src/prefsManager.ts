/**
 * Preference access (full paths, default branch seeded by prefs.js).
 */

export interface PluginPrefs {
  vaultPath: string;
  rootFolder: string;
  unfiledFolder: string;
  truncateTitle: number;
}

const PREFIX = 'extensions.obsidianSync.';

export function getPrefs(): PluginPrefs {
  return {
    vaultPath: String(Zotero.Prefs.get(`${PREFIX}vaultPath`, true) ?? ''),
    rootFolder:
      String(Zotero.Prefs.get(`${PREFIX}rootFolder`, true) ?? '') || 'Zotero',
    unfiledFolder:
      String(Zotero.Prefs.get(`${PREFIX}unfiledFolder`, true) ?? '') ||
      '未分类',
    truncateTitle: Number(
      Zotero.Prefs.get(`${PREFIX}truncateTitle`, true) ?? 120,
    ),
  };
}

export function setPref(name: keyof PluginPrefs, value: string | number): void {
  Zotero.Prefs.set(`${PREFIX}${name}`, value, true);
}

export function autoSyncEnabled(): boolean {
  return Zotero.Prefs.get(`${PREFIX}autoSync`, true) !== false;
}
