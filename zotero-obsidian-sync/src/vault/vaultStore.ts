/**
 * Obsidian vault discovery.
 *
 * Obsidian registers vaults in `obsidian.json` next to its app data:
 *   macOS:   ~/Library/Application Support/obsidian/obsidian.json
 *   Windows: %APPDATA%\obsidian\obsidian.json
 *   Linux:   ~/.config/obsidian/obsidian.json
 * Structure: { "vaults": { "<id>": { "path": "...", "open": true } } }
 */

import { readText } from './fs';

export interface VaultInfo {
  id: string;
  path: string;
  name: string;
  open?: boolean;
}

function envVar(name: string): string {
  const env = Components.classes[
    '@mozilla.org/process/environment;1'
  ].getService(Components.interfaces.nsIEnvironment);
  return env.get(name);
}

export function getObsidianConfigPath(): string {
  if (Zotero.isWin) {
    return PathUtils.join(envVar('APPDATA') ?? '', 'obsidian', 'obsidian.json');
  }
  const home = envVar('HOME') ?? '';
  if (Zotero.isMac) {
    return PathUtils.join(
      home,
      'Library',
      'Application Support',
      'obsidian',
      'obsidian.json',
    );
  }
  return PathUtils.join(home, '.config', 'obsidian', 'obsidian.json');
}

export async function discoverVaults(): Promise<VaultInfo[]> {
  const cfgPath = getObsidianConfigPath();
  const text = await readText(cfgPath);
  if (!text) return [];
  try {
    const json = JSON.parse(text);
    const vaults = json?.vaults;
    if (!vaults || typeof vaults !== 'object') return [];
    return Object.entries(vaults)
      .filter(([, v]: any) => typeof v?.path === 'string' && v.path)
      .map(([id, v]: any) => ({
        id,
        path: v.path,
        name: PathUtils.filename(v.path) || v.path,
        open: !!v.open,
      }))
      .sort((a: VaultInfo, b: VaultInfo) =>
        a.name.localeCompare(b.name, 'zh-Hans-CN'),
      );
  } catch (e) {
    Zotero.logError(e);
    return [];
  }
}

/**
 * Verify the vault is usable by creating/removing a probe file.
 * Returns null on success, otherwise a human-readable error.
 */
export async function testVaultWritable(
  vaultPath: string,
): Promise<string | null> {
  if (!vaultPath) return '未设置 Vault 路径';
  try {
    await IOUtils.makeDirectory(vaultPath, {
      createAncestors: false,
      ignoreExisting: true,
    });
  } catch {
    return `目录不存在或不可访问：${vaultPath}`;
  }
  const probe = PathUtils.join(vaultPath, `.zos-probe-${Date.now()}.tmp`);
  try {
    await IOUtils.writeUTF8(probe, 'ok');
    await IOUtils.remove(probe, { ignoreAbsent: true });
    return null;
  } catch (e: any) {
    return `无写入权限：${e?.message ?? e}`;
  }
}
