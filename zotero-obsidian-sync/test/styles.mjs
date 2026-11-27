import assert from 'node:assert/strict';
import { build } from 'esbuild';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await fs.mkdtemp(join(tmpdir(), 'zos-styles-'));
try {
  for (const [name, source] of [['styles', 'tagStyles'], ['config', 'obsidianConfig']]) {
    await build({ entryPoints: [`src/template/${source}.ts`], bundle: true, platform: 'browser', format: 'esm', loader: { '.css': 'text' }, outfile: join(dir, `${name}.mjs`) });
  }
  const { inspectStyles, repairStyles, ensureTagStyles } = await import(pathToFileURL(join(dir, 'styles.mjs')));
  const { saveConfigFolder, getConfigFolder } = await import(pathToFileURL(join(dir, 'config.mjs')));
  const prefs = new Map();
  globalThis.Zotero = { isWin: false, Prefs: { get: k => prefs.get(k), set: (k,v) => prefs.set(k,v) } };
  globalThis.PathUtils = { join, parent: dirname, filename: basename, isAbsolute };
  let writes = 0;
  globalThis.IOUtils = {
    exists: async p => { try { await fs.access(p); return true; } catch(e) { if (e.code === 'ENOENT') return false; throw e; } },
    readUTF8: p => fs.readFile(p, 'utf8'),
    writeUTF8: async (p, text) => { writes++; await fs.writeFile(p, text); },
    makeDirectory: p => fs.mkdir(p, { recursive: true }),
  };
  const vault = join(dir, 'vault'); await fs.mkdir(vault);
  const anotherVault = join(dir, 'other'); await fs.mkdir(anotherVault);
  assert.equal(getConfigFolder(vault), '.obsidian');
  const missing = await inspectStyles(vault);
  assert.equal(writes, 0);
  assert.equal(missing.configExists, false);
  assert.ok(missing.styles.every(s => s.state === 'missing' && !s.enabled));
  assert.equal(saveConfigFolder(vault, join(vault, '.obsidian-work')), '.obsidian-work');
  assert.equal(getConfigFolder(anotherVault), '.obsidian');
  assert.throws(() => saveConfigFolder(vault, '../outside'));
  assert.throws(() => saveConfigFolder(vault, join(anotherVault, '.obsidian')));
  assert.throws(() => saveConfigFolder(vault, '.trash'));
  const config = join(vault, '.obsidian-work');
  await fs.mkdir(join(config, 'snippets'), {recursive:true});
  const appearancePath = join(config, 'appearance.json');
  const before = JSON.stringify({ theme: 'moonstone', baseFontSize: 17, enabledCssSnippets: ['user-style'] });
  await fs.writeFile(appearancePath, before);
  const userCSS = '/* user customized tag styles */';
  const cssPath = join(config, 'snippets/zotero-tag-pills.css');
  await fs.writeFile(cssPath, userCSS);
  await fs.writeFile(join(config, 'snippets/user-style.css'), 'untouched');
  await ensureTagStyles(vault);
  assert.equal(await fs.readFile(cssPath, 'utf8'), userCSS, 'normal sync preserves custom CSS');
  let status = await inspectStyles(vault);
  assert.equal(status.styles[0].state, 'modified');
  assert.ok(status.styles.every(s => s.enabled));
  status = await repairStyles(vault);
  assert.ok(status.styles.every(s => s.state === 'ok' && s.enabled));
  const after = JSON.parse(await fs.readFile(appearancePath, 'utf8'));
  assert.equal(after.baseFontSize, 17); assert.equal(after.theme, 'moonstone');
  assert.ok(after.enabledCssSnippets.includes('user-style'));
  assert.equal(await fs.readFile(join(config, 'snippets/user-style.css'), 'utf8'), 'untouched');
  const backupDirs = await fs.readdir(join(config, 'zotero-style-backups'));
  const backups = [];
  for (const folder of backupDirs) for (const file of await fs.readdir(join(config, 'zotero-style-backups',folder))) backups.push(await fs.readFile(join(config,'zotero-style-backups',folder,file),'utf8'));
  assert.ok(backups.includes(userCSS)); assert.ok(backups.includes(before));
  const previousWrites = writes;
  await Promise.all([repairStyles(vault), repairStyles(vault), ensureTagStyles(vault)]);
  assert.equal(writes, previousWrites, 'idempotent repair');
  await fs.writeFile(appearancePath, '{invalid');
  await fs.writeFile(cssPath, 'must not be overwritten');
  await assert.rejects(repairStyles(vault), /有效 JSON/);
  assert.equal(await fs.readFile(cssPath,'utf8'), 'must not be overwritten');
  assert.equal(await fs.readFile(appearancePath,'utf8'), '{invalid');
  assert.equal(await IOUtils.exists(join(vault,'.obsidian')), false, 'custom directory never writes default config');
  console.log('✅ configuration directories, read-only checks, repair backups and setting preservation passed');
} finally { await fs.rm(dir,{recursive:true,force:true}); }
