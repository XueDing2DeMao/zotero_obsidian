import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename, dirname, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'zos-prefs-'));
try {
  await build({ entryPoints: ['src/prefsPane.ts'], bundle: true, format: 'esm', platform: 'browser', loader: { '.css': 'text' }, outfile: join(dir, 'prefs.mjs') });
  const { PrefsPane } = await import(pathToFileURL(join(dir, 'prefs.mjs')));
  const values = new Map();
  globalThis.Zotero = { isMac: true, Prefs: { get: k => values.get(k), set: (k, v) => values.set(k, v) }, logError: e => { throw e; } };
  globalThis.Zotero.Libraries = { userLibraryID: 1 };
  const collections = [{ id: 11, key: 'COLL0001', name: 'Obsidian 测试', parentID: false }, { id: 12, key: 'COLL0002', name: 'Sub', parentID: 11 }, { id: 13, key: 'COLL0003', name: 'Grand:child', parentID: 12 }];
  globalThis.Zotero.Collections = { getByLibrary: (_, recursive = false) => recursive ? collections : collections.filter(c => !c.parentID) };
  globalThis.PathUtils = { join, filename: basename, parent: dirname, isAbsolute };
  globalThis.Components = { classes: { '@mozilla.org/process/environment;1': { getService: () => ({ get: () => '/test-home' }) } }, interfaces: {} };
  let vaults = { one: { path: '/vault/文献', open: true }, two: { path: '/vault/other' } };
  globalThis.IOUtils = { exists: async () => false, readUTF8: async () => JSON.stringify({ vaults }) };
  class Element {
    style = {};
    children = []; listeners = {}; value = ''; textContent = ''; attributes = {};
    removeAttribute(k) { delete this.attributes[k]; }
    setAttribute(k, v) { this.attributes[k] = v; }
    appendChild(e) { this.children.push(e); }
    replaceChildren() { this.children = []; }
    addEventListener(k, fn) { (this.listeners[k] ??= []).push(fn); }
    async fire(k) { for (const fn of this.listeners[k] ?? []) await fn(); }
  }
  const markup = readFileSync('preferences.xhtml', 'utf8');
  assert.match(markup, /<menulist id="zos-vault-select" native="true"/);
  const makeElements = () => Object.fromEntries([...markup.matchAll(/id="([^"]+)"/g)].map(m => [m[1], new Element()]));
  let elements = makeElements();
  const window = { document: { getElementById: id => elements[id], createElementNS: () => new Element(), createXULElement: tag => { assert.equal(tag, 'menuitem'); return new Element(); } } };
  let categoriesChanged = 0;
  let syncRequests = 0;
  const pane = new PrefsPane({
    onCategoriesChanged: () => { categoriesChanged++; },
    onSyncNow: async (prefs, onProgress) => {
      syncRequests++;
      assert.deepEqual(JSON.parse(values.get('extensions.obsidianSync.collectionKeys')), ['COLL0002']);
      onProgress({ phase: 'syncing', processed: 1, total: 2, title: 'Historical paper' });
      assert.equal(elements['zos-progress'].value, 50);
      assert.match(elements['zos-status'].textContent, /1\/2.*50%.*Historical paper/);
      onProgress({ phase: 'done', processed: 2, total: 2, title: '' });
      return { total: 2, created: 1, updated: 0, unchanged: 1, errors: [] };
    },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  pane.onPaneLoad(window);
  await settle();
  assert.equal(elements['zos-vault-popup'].children.length, 3);
  assert.ok(elements['zos-vault-popup'].children.some(e => e.attributes.label === '文献（使用中）'));
  elements['zos-vault-select'].value = '/vault/文献';
  await elements['zos-vault-select'].fire('command');
  assert.equal(elements['zos-vault-path'].value, '/vault/文献');
  assert.equal(values.get('extensions.obsidianSync.vaultPath'), '/vault/文献');
  await elements['zos-vault-refresh'].fire('click');
  await settle();
  assert.equal(elements['zos-vault-select'].value, '/vault/文献');
  pane.onPaneLoad(window);
  assert.equal(elements['zos-vault-select'].listeners.command.length, 1);
  elements = makeElements(); // Zotero can recreate a pane in the same window.
  pane.onPaneLoad(window);
  await settle();
  assert.equal(elements['zos-vault-select'].listeners.command.length, 1);
  vaults = {};
  await elements['zos-vault-refresh'].fire('click');
  await settle();
  assert.equal(elements['zos-vault-popup'].children.length, 1);
  assert.match(elements['zos-status'].textContent, /未发现笔记库/);
  assert.equal(elements['zos-vault-path'].value, '/vault/文献');
  assert.equal(elements['zos-color-ffd400'].value, '创新点');
  elements['zos-color-ffd400'].value = '研究贡献';
  elements['zos-color-ff6666'].value = '局限性';
  await elements['zos-save-settings'].fire('click');
  assert.equal(categoriesChanged, 1);
  const saved = JSON.parse(values.get('extensions.obsidianSync.annotationCategories'));
  assert.equal(saved['#ffd400'], '研究贡献');
  assert.equal(saved['#ff6666'], '局限性');
  elements = makeElements();
  pane.onPaneLoad(window);
  await settle();
  assert.equal(elements['zos-color-ffd400'].value, '研究贡献');
  elements['zos-color-ffd400'].value = '';
  await elements['zos-save-settings'].fire('click');
  assert.equal(JSON.parse(values.get('extensions.obsidianSync.annotationCategories'))['#ffd400'], '');
  assert.equal(elements['zos-deletion-policy'].value, 'ask');
  elements['zos-deletion-policy'].value = 'keep';
  await elements['zos-deletion-policy'].fire('command');
  assert.equal(values.get('extensions.obsidianSync.deletionPolicy'), 'keep');
  values.set('extensions.obsidianSync.deletionPolicy', 'trash');
  await elements['zos-deletion-policy'].fire('popupshowing');
  assert.equal(elements['zos-deletion-policy'].value, 'trash');
  elements['zos-deletion-policy'].value = 'ask';
  await elements['zos-deletion-policy'].fire('command');
  assert.equal(values.get('extensions.obsidianSync.deletionPolicy'), 'ask');
  assert.equal(elements['zos-config-folder'].value, '.obsidian');
  elements['zos-config-folder'].value = '.obsidian-work';
  const configBeforeCheck = values.get('extensions.obsidianSync.configFolders');
  await elements['zos-style-check'].fire('click');
  assert.match(elements['zos-style-status'].textContent, /文件缺失/);
  assert.equal(values.get('extensions.obsidianSync.configFolders'), configBeforeCheck, 'check is read-only');
  await elements['zos-save-settings'].fire('click');
  assert.equal(JSON.parse(values.get('extensions.obsidianSync.configFolders'))['/vault/文献'], '.obsidian-work');
  elements['zos-config-folder'].value = '../outside';
  await elements['zos-save-settings'].fire('click');
  assert.match(elements['zos-status'].textContent, /保存失败/);
  assert.equal(JSON.parse(values.get('extensions.obsidianSync.configFolders'))['/vault/文献'], '.obsidian-work');
  elements['zos-config-folder'].value = '.obsidian-work';
  let pickerCancelled = false;
  globalThis.ChromeUtils = { importESModule: () => ({ FilePicker: class {
    modeGetFolder = 2; returnOK = 0; file = '/vault/文献/.obsidian-picker';
    init() {} async show() { return pickerCancelled ? 1 : 0; }
  } }) };
  await elements['zos-config-choose'].fire('click');
  assert.equal(elements['zos-config-folder'].value, '.obsidian-picker');
  pickerCancelled = true;
  await elements['zos-config-choose'].fire('click');
  assert.equal(elements['zos-config-folder'].value, '.obsidian-picker');
  let rows = elements['zos-collections'].children;
  const checkbox = row => row.children[1].children[0];
  assert.equal(rows.length, 3);
  assert.equal(elements['zos-scope-count'].textContent, '已选 1 个分类');
  assert.equal(rows[2].style.paddingLeft, '40px');
  assert.equal(rows[2].children[1].children[1].textContent, ' Grand:child');
  assert.equal(rows[2].attributes.title, 'Obsidian 测试/Sub/Grand child');
  assert.equal(checkbox(rows[2]).checked, false);
  assert.equal(rows[0].style.paddingLeft, '0px');
  assert.equal(rows[1].style.paddingLeft, '20px');
  assert.equal(rows[1].attributes.title, 'Obsidian 测试/Sub');
  assert.equal(checkbox(rows[1]).checked, false, 'selecting a parent must not select its child');
  assert.equal(checkbox(rows[0]).checked, true, 'migrated previous test selection');
  assert.equal(rows[0].style.display, 'flex');
  assert.equal(rows[1].style.display, 'none', 'children start collapsed');
  assert.equal(rows[2].style.display, 'none', 'grandchildren start collapsed');
  assert.equal(rows[0].children[0].attributes['aria-expanded'], 'false');
  await rows[0].children[0].fire('click');
  assert.equal(rows[1].style.display, 'flex');
  assert.equal(rows[2].style.display, 'none', 'nested branches also start collapsed');
  await elements['zos-refresh-collections'].fire('click');
  rows = elements['zos-collections'].children;
  assert.equal(rows[1].style.display, 'flex', 'refresh preserves expanded branches');
  assert.equal(rows[2].style.display, 'none');
  await rows[0].children[0].fire('click');
  assert.equal(rows[1].style.display, 'none');
  assert.equal(rows[0].children[0].attributes['aria-expanded'], 'false');
  assert.equal(checkbox(rows[0]).checked, true, 'collapse does not uncheck parent');
  await rows[0].children[0].fire('click');
  assert.equal(rows[1].style.display, 'flex');
  assert.equal(rows[2].style.display, 'none', 'nested collapse survives parent reopening');
  await rows[1].children[0].fire('click');
  assert.equal(rows[2].style.display, 'flex');
  checkbox(rows[0]).checked = false;
  checkbox(rows[1]).checked = true;
  await checkbox(rows[1]).fire('change');
  assert.equal(elements['zos-scope-count'].textContent, '已选 1 个分类');
  await rows[0].children[0].fire('click');
  assert.equal(rows[1].style.display, 'none');
  await elements['zos-refresh-collections'].fire('click');
  rows = elements['zos-collections'].children;
  assert.equal(rows[1].style.display, 'none', 'refresh preserves collapsed branches');
  assert.equal(checkbox(rows[1]).checked, true, 'hidden selection survives refresh');

  await elements['zos-save-settings'].fire('click');
  assert.deepEqual(JSON.parse(values.get('extensions.obsidianSync.collectionKeys')), ['COLL0002']);
  await elements['zos-sync-now'].fire('click');
  assert.equal(syncRequests, 1);
  assert.equal(elements['zos-progress'].value, 100);
  assert.equal(elements['zos-progress'].hidden, true);
  assert.match(elements['zos-status'].textContent, /完成：共 2 条/);
  assert.equal(elements['zos-sync-now'].attributes.disabled, undefined);
  checkbox(rows[1]).checked = false;
  await elements['zos-sync-now'].fire('click');
  assert.equal(syncRequests, 1, 'empty scope must not trigger full sync');
  assert.match(elements['zos-status'].textContent, /请先选择/);
  elements['zos-vision-enabled'].checked = true;
  elements['zos-vision-key'].value = '';
  await elements['zos-save-settings'].fire('click');
  assert.match(elements['zos-status'].textContent, /API Key/);
  assert.notEqual(values.get('extensions.obsidianSync.vision.enabled'), true);
  elements['zos-vision-key'].value = 'test-only-key';
  elements['zos-vision-model'].value = 'vision-test';
  await elements['zos-save-settings'].fire('click');
  assert.equal(values.get('extensions.obsidianSync.vision.enabled'), true);
  assert.equal(values.get('extensions.obsidianSync.vision.model'), 'vision-test');
  elements['zos-vision-endpoint'].value = 'http://insecure.example/v1/responses';
  await elements['zos-save-settings'].fire('click');
  assert.match(elements['zos-status'].textContent, /HTTPS/);
  assert.equal(values.get('extensions.obsidianSync.vision.endpoint'), 'https://api.openai.com/v1/responses');
  console.log('✅ preference menu, scope, progress and color settings tests passed');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
