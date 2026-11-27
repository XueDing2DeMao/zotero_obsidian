import markerCSS from '../../assets/zotero-sync-markers.css';
import css from '../../assets/zotero-tag-pills.css';
import { ensureDir, writeText } from '../vault/fs';
import { configPath } from './obsidianConfig';
const STYLES = { 'zotero-tag-pills': css, 'zotero-sync-markers': markerCSS };
const locks = new Map<string, Promise<unknown>>();
async function readOptional(path: string): Promise<string | null> {
  return await IOUtils.exists(path) ? IOUtils.readUTF8(path) : null;
}
function appearanceSettings(text: string | null): Record<string, any> {
  let data;
  try { data = text === null ? {} : JSON.parse(text); } catch { throw new Error('appearance.json 不是有效 JSON，未覆盖；请修复该文件后重试。'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || (data.enabledCssSnippets !== undefined && (!Array.isArray(data.enabledCssSnippets) || data.enabledCssSnippets.some((v: unknown) => typeof v !== 'string')))) {
    throw new Error('appearance.json 外观配置格式错误，未覆盖原配置。');
  }
  return data;
}
export interface StyleStatus {
  configPath: string;
  configExists: boolean;
  styles: Array<{ name: string; state: 'missing' | 'modified' | 'ok'; enabled: boolean }>;
}
export async function inspectStyles(vault: string, folder?: string): Promise<StyleStatus> {
  const config = configPath(vault, folder);
  const configExists = await IOUtils.exists(config);
  const appearance = appearanceSettings(await readOptional(PathUtils.join(config, 'appearance.json')));
  const styles: StyleStatus['styles'] = [];
  for (const [name, expected] of Object.entries(STYLES)) {
    const text = await readOptional(PathUtils.join(config, 'snippets', `${name}.css`));
    styles.push({ name, state: text === null ? 'missing' : text === expected ? 'ok' : 'modified', enabled: (appearance.enabledCssSnippets ?? []).includes(name) });
  }
  return { configPath: config, configExists, styles };
}
export function describeStyles(status: StyleStatus): string {
  const names: Record<string, string> = { 'zotero-tag-pills': '胶囊标签', 'zotero-sync-markers': '同步标记隐藏' };
  return `配置目录：${status.configPath}${status.configExists ? '' : '（尚不存在）'}\n`
    + status.styles.map(s => `${names[s.name]}：${s.state === 'ok' ? '与内置版本一致' : s.state === 'missing' ? '文件缺失' : '内容不同（自定义或旧版）'}；${s.enabled ? '已启用' : '未启用'}`).join('\n')
    + '\n检查仅验证文件和启用配置，不能确认 Obsidian 当前窗口已加载或主题是否覆盖样式。';
}
/** force repairs back up existing user CSS before replacing only our two files. */
async function install(vault: string, force: boolean, folder?: string): Promise<StyleStatus> {
  const config = configPath(vault, folder);
  const prior = locks.get(config);
  const work = (async () => {
    if (prior) await prior.catch(() => {});
    const path = PathUtils.join(config, 'appearance.json');
    const before = await readOptional(path);
    const appearance = appearanceSettings(before); // Validate before any mutation.
    const snippets = PathUtils.join(config, 'snippets');
    await ensureDir(snippets);
    const backups = PathUtils.join(config, 'zotero-style-backups', `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const backup = async (name: string, text: string) => {
      await ensureDir(backups);
      await IOUtils.writeUTF8(PathUtils.join(backups, name), text, { noOverwrite: true });
    };
    for (const [name, expected] of Object.entries(STYLES)) {
      const target = PathUtils.join(snippets, `${name}.css`);
      const old = await readOptional(target);
      if (old === expected || (old !== null && !force)) continue;
      if (old !== null) await backup(`${name}.css`, old);
      if (await readOptional(target) !== old) throw new Error('样式文件正在被其他程序修改，请稍后重试。');
      await writeText(target, expected);
    }
    const enabled: string[] = appearance.enabledCssSnippets ?? [];
    if (!Object.keys(STYLES).every(name => enabled.includes(name))) {
      appearance.enabledCssSnippets = [...new Set([...enabled, ...Object.keys(STYLES)])];
      if (before !== null) await backup('appearance.json', before);
      if (await readOptional(path) !== before) throw new Error('Obsidian 外观设置正在变更，请稍后重试。');
      await writeText(path, JSON.stringify(appearance, null, 2));
    }
    return inspectStyles(vault, folder);
  })();
  locks.set(config, work);
  try { return await work; } finally { if (locks.get(config) === work) locks.delete(config); }
}
export async function ensureTagStyles(vault: string): Promise<void> {
  await install(vault, false);
}
export async function repairStyles(vault: string, folder?: string): Promise<StyleStatus> {
  return install(vault, true, folder);
}
