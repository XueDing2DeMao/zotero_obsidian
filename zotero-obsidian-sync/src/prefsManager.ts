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

export function syncOnPdfCloseEnabled(): boolean {
  return Zotero.Prefs.get(`${PREFIX}syncOnPdfClose`, true) !== false;
}

export function autoFigureScanEnabled(): boolean {
  return Zotero.Prefs.get(`${PREFIX}autoFigureScan`, true) !== false;
}

// Gecko timers accept signed 32-bit millisecond delays.
export const MAX_AUTO_SYNC_MINUTES = Math.floor(0x7fffffff / 60_000);

export function validAutoSyncMinutes(minutes: number): boolean {
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_AUTO_SYNC_MINUTES;
}

export function getAutoSyncMinutes(): number {
  const minutes = Number(Zotero.Prefs.get(`${PREFIX}autoSyncMinutes`, true));
  return validAutoSyncMinutes(minutes) ? minutes : 60;
}
