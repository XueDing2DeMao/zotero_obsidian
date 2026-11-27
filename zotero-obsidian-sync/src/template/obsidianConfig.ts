const PREF = 'extensions.obsidianSync.configFolders';
function mappings(): Record<string, string> {
  const raw = Zotero.Prefs.get(PREF, true);
  if (!raw) return {};
  const result = JSON.parse(String(raw));
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('配置目录设置损坏，未覆盖原设置。');
  return result;
}
export function getConfigFolder(vault: string): string {
  return mappings()[vault] ?? '.obsidian';
}
export function configFolderName(vault: string, input: string): string {
  if (!vault || !PathUtils.isAbsolute(vault)) throw new Error('请先设置 Vault 的完整路径。');
  let name = input.trim() || '.obsidian';
  if (PathUtils.isAbsolute(name)) {
    const canonical = (path: string) => {
      const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
      return Zotero.isWin ? normalized.toLowerCase() : normalized;
    };
    if (canonical(PathUtils.parent(name)) !== canonical(vault)) throw new Error('请选择当前 Vault 根目录下的配置文件夹。');
    name = PathUtils.filename(name);
  }
  if (!/^\.[^./\\][^/\\]*$/.test(name) || ['.trash', '.git', '.zotero-obsidian-sync'].includes(name)) {
    throw new Error('配置目录应为 Vault 下以点开头的文件夹，例如 .obsidian 或 .obsidian-work。');
  }
  return name;
}
export function configPath(vault: string, folder = getConfigFolder(vault)): string {
  return PathUtils.join(vault, configFolderName(vault, folder));
}
export function saveConfigFolder(vault: string, input: string): string {
  const name = configFolderName(vault, input);
  const all = mappings();
  all[vault] = name;
  Zotero.Prefs.set(PREF, JSON.stringify(all), true);
  return name;
}
