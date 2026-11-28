/**
 * End-to-end smoke test: run the real built bundle against a stubbed
 * Zotero/IOUtils/PathUtils environment backed by the real Node filesystem.
 * Validates the full sync path: collection tree → folders → notes.
 */
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { webcrypto } from 'node:crypto';
import { readFileSync, renameSync, existsSync, mkdirSync, writeFileSync, rmSync, statSync, readdirSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, isAbsolute, normalize } from 'node:path';
import { readFileSync as rf } from 'node:fs';

const work = join(tmpdir(), `zos-smoke-${Date.now()}`);
const vault = join(work, 'vault');
const dataDir = join(work, 'zotero-data');
mkdirSync(vault, { recursive: true });
mkdirSync(dataDir, { recursive: true });

// ---------------- platform stubs ----------------
globalThis.PathUtils = {
  join: (...parts) => join(...parts.filter((p) => p !== '')),
  filename: (p) => basename(p),
  parent: (p) => dirname(p),
  normalize: (p) => normalize(p),
  isAbsolute: (p) => isAbsolute(p),
};

globalThis.IOUtils = {
  async getChildren(path) { return readdirSync(path).map(name => join(path, name)); },
  async exists(path) {
    return existsSync(path);
  },
  async readUTF8(path) {
    return readFileSync(path, 'utf-8');
  },
  async writeUTF8(path, contents) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, 'utf-8');
  },
  async makeDirectory(path, options = {}) {
    if (existsSync(path) && options.ignoreExisting) return;
    mkdirSync(path, { recursive: !!options.createAncestors });
  },
  async move(src, dest, options = {}) {
    if (options.noOverwrite && existsSync(dest)) throw new Error('Destination already exists');
    mkdirSync(dirname(dest), { recursive: true });
    const fs = await import('node:fs');
    fs.renameSync(src, dest);
  },
  async remove(path, options = {}) {
    if (!existsSync(path) && options.ignoreAbsent) return;
    if (statSync(path).isDirectory()) rmdirSync(path); else rmSync(path);
  },
};

globalThis.Components = {
  classes: {
    '@mozilla.org/process/environment;1': {
      getService: () => ({ get: (name) => process.env[name] ?? '' }),
    },
  },
  interfaces: { nsIEnvironment: {} },
};

// ---------------- Zotero stub ----------------
const collections = [
  { id: 11, key: 'COLL0001', name: '深度学习', parentID: false, libraryID: 1, version: 1 },
  { id: 12, key: 'COLL0002', name: 'Transformer', parentID: 11, libraryID: 1, version: 1 },
];

function makeItem(key, id, fields, creators, collectionIDs, version) {
  return {
    id,
    key,
    version,
    libraryID: 1,
    itemTypeID: 19, // journalArticle-ish
    deleted: false,
    getField: (f) => fields[f] ?? (f === 'date' ? '2024' : ''),
    getCreators: () => creators,
    getTags: () => [],
    getCollections: () => collectionIDs,
    isRegularItem: () => true,
    isAnnotation: () => false,
    isAttachment: () => false,
    isNote: () => false,
  };
}

const items = [
  makeItem(
    'ABCD1234',
    101,
    { title: 'Attention Is All You Need', DOI: '10.5555/3295222' },
    [
      { firstName: 'Ashish', lastName: 'Vaswani', fieldMode: 0, creatorTypeID: 0 },
      { firstName: 'Noam', lastName: 'Shazeer', fieldMode: 0, creatorTypeID: 0 },
      { firstName: 'Jakob', lastName: 'Uszkoreit', fieldMode: 0, creatorTypeID: 0 },
    ],
    [12],
    12,
  ),
  makeItem(
    'EFGH5678',
    102,
    { title: 'Attention Is All You Need', DOI: '' },
    [{ lastName: 'OpenAI', fieldMode: 1, creatorTypeID: 0 }],
    [11],
    3,
  ),
  makeItem(
    'MNOP3456',
    104,
    { title: 'Attention Is All You Need', DOI: '' },
    [{ firstName: 'A', lastName: 'Vaswani', fieldMode: 0, creatorTypeID: 0 }],
    [12],
    1,
  ),
  makeItem(
    'IJKL9012',
    103,
    { title: 'A Study of Unfiled Papers: Part 1', DOI: '10.1000/xyz' },
    [{ firstName: '小明', lastName: '王', fieldMode: 0, creatorTypeID: 0 }],
    [],
    7,
  ),
];

const prefStore = new Map();
const progressWindows = [];

globalThis.Zotero = {
  version: '7.0.0',
  isMac: process.platform === 'darwin',
  isWin: process.platform === 'win32',
  isLinux: process.platform === 'linux',
  debug: (m) => {},
  logError: (e) => console.error('[logError]', e),
  getMainWindow: () => null,
  getMainWindows: () => [],
  launchURL: () => {},
  Notifier: { registerObserver: () => "reader-sync", unregisterObserver() {} },
  Prefs: {
    get: (name) => prefStore.get(name),
    set: (name, value) => prefStore.set(name, value),
  },
  PreferencePanes: { register: async () => {} },
  Items: { getAsync: async (ids) => items.filter((i) => ids.includes(i.id)), getByLibraryAndKeyAsync: async (libraryID, key) => items.find(i => i.key === key) || false },
  Collections: { get: (id) => collections.find((c) => c.id === id), getByLibrary: (_, recursive = false) => recursive ? collections : collections.filter(c => !c.parentID) },
  Libraries: {
    userLibraryID: 1,
    get: () => ({ id: 1, name: 'My Library', type: 'user' }),
  },
  CreatorTypes: { getName: (id) => 'author' },
  ItemTypes: { getName: () => 'journalArticle' },
  Search: class {
    constructor() { this.conditions = []; }
    addCondition(c, o, v) { this.conditions.push([c, o, v]); }
    async search() { return items.map((i) => i.id); }
  },
  DataDirectory: { dir: dataDir },
  ProgressWindow: class {
    constructor() { this.headlines = []; this.descriptions = []; progressWindows.push(this); }
    show() {} close() { this.closed = true; }
    changeHeadline(text) { this.headlines.push(text); }
    addDescription(text) { this.descriptions.push(text); }
    startCloseTimer(ms) { this.timeout = ms; }
  },
};

// ---------------- run the real bundle ----------------
const code = readFileSync('build/content/scripts/main.js', 'utf-8');
new Function(code)(); // sets Zotero.ObsidianSync

const addon = globalThis.Zotero.ObsidianSync;
assert.ok(addon, 'bundle exposed Zotero.ObsidianSync');
await addon.init({ id: 'obsidian-sync@zotero-obsidian', version: '0.1.0', rootURI: 'file:///' });

const report = await addon.syncAll(
  {
    vaultPath: vault,
    rootFolder: 'Zotero',
    unfiledFolder: '未分类',
    truncateTitle: 120,
  },
  false,
);

// ---------------- assertions ----------------
assert.equal(report.total, 4);
assert.equal(report.created, 4);
assert.equal(report.errors.length, 0);

const expected = [
  'Zotero/深度学习/Transformer/2024_Vaswani_Attention Is All You Need.md',
  'Zotero/深度学习/Transformer/2024_Vaswani_Attention Is All You Need (MNOP3456).md',
  'Zotero/深度学习/2024_OpenAI_Attention Is All You Need.md',
  'Zotero/未分类/2024_王小明_A Study of Unfiled Papers Part 1.md',
];
for (const rel of expected) {
  assert.ok(existsSync(join(vault, rel)), `missing ${rel}`);
}

const n1 = readFileSync(join(vault, expected[0]), 'utf-8');
assert.ok(n1.includes('title: Attention Is All You Need'));
assert.ok(n1.includes('first_author: Vaswani, Ashish'));
assert.ok(n1.includes('last_author: Uszkoreit, Jakob'));
assert.ok(n1.includes('author_count: 3'));
assert.ok(n1.includes('doi: https://doi.org/10.5555/3295222'));
assert.ok(n1.includes('zos:item:ABCD1234'));
assert.ok(n1.includes('分类:'));
assert.ok(n1.includes('Zotero/深度学习/Transformer'));
assert.ok(!n1.includes('%%'));
assert.ok(!n1.includes('zotero:'));
assert.ok(existsSync(join(vault, '.obsidian/snippets/zotero-tag-pills.css')));
assert.ok(existsSync(join(vault, '.obsidian/snippets/zotero-sync-markers.css')));
assert.ok(JSON.parse(readFileSync(join(vault, '.obsidian/appearance.json'), 'utf8')).enabledCssSnippets.includes('zotero-sync-markers'));
assert.ok(JSON.parse(readFileSync(join(vault, '.obsidian/appearance.json'), 'utf8')).enabledCssSnippets.includes('zotero-tag-pills'));
assert.ok(n1.includes('<!-- zos:annotations:start -->'));
assert.ok(n1.includes('## 我的笔记'));

const n2 = readFileSync(join(vault, expected[2]), 'utf-8');
assert.ok(n2.includes('zos:item:EFGH5678'));
assert.ok(n2.includes('first_author: OpenAI'));
assert.ok(n2.includes('last_author: OpenAI'));
assert.ok(n2.includes('author_count: 1'));

// collision fallback carries the item key
const n2b = readFileSync(join(vault, expected[1]), 'utf-8');
assert.ok(n2b.includes('zos:item:MNOP3456'));

// Migrate an existing legacy note in place, with an immutable original backup.
const legacyNote = n1.replace('---\n', '---\nzotero:\n  key: ABCD1234\n阅读进度: 精读中\n')
  .replace('<!-- zos:item:ABCD1234 -->', '%% BEGIN zotero-meta %%\n> [!info] 文献信息\n%% END zotero-meta %%')
  .replace('<!-- zos:annotations:start -->', '%% BEGIN zotero-annotations %%')
  .replace('<!-- zos:annotations:end -->', '%% END zotero-annotations %%')
  .replace('## 我的笔记', '## 我的笔记\nOriginal legacy handwriting');
writeFileSync(join(vault, expected[0]), legacyNote);
const migrationReport = await addon.syncAll({ vaultPath: vault, rootFolder: 'Zotero', unfiledFolder: '未分类', truncateTitle: 120 }, false);
assert.equal(migrationReport.updated, 1);
assert.equal(migrationReport.errors.length, 0);
const migratedNote = readFileSync(join(vault, expected[0]), 'utf8');
assert.ok(migratedNote.includes('Original legacy handwriting'));
assert.ok(migratedNote.includes('阅读进度: 精读中'));
assert.ok(!migratedNote.includes('%%'));
assert.ok(!migratedNote.includes('文献信息'));
assert.ok(!migratedNote.includes('zotero:'));
assert.equal(readFileSync(join(vault, '.zotero-obsidian-sync/template-v2-backups/1-ABCD1234.md'), 'utf8'), legacyNote);
// A damaged identity must not silently create a replacement or overwrite handwriting.
const damaged = migratedNote.replace('<!-- zos:item:ABCD1234 -->', '');
writeFileSync(join(vault, expected[0]), damaged);
const damagedReport = await addon.syncAll({ vaultPath: vault, rootFolder: 'Zotero', unfiledFolder: '未分类', truncateTitle: 120 }, false);
assert.equal(damagedReport.errors.length, 1);
assert.equal(readFileSync(join(vault, expected[0]), 'utf8'), damaged);
writeFileSync(join(vault, expected[0]), migratedNote);


// second run is idempotent (no updates)
const report2 = await addon.syncAll(
  { vaultPath: vault, rootFolder: 'Zotero', unfiledFolder: '未分类', truncateTitle: 120 },
  false,
);
assert.equal(report2.total, 4);
assert.equal(report2.created, 0);
assert.equal(report2.updated, 0);
assert.equal(report2.unchanged, 4);

// state file written
assert.ok(existsSync(join(dataDir, 'zotero-obsidian-sync', 'state.json')));
const state = JSON.parse(readFileSync(join(dataDir, 'zotero-obsidian-sync', 'state.json'), 'utf-8'));
assert.equal(state.schema, 1);
assert.equal(state.libraries['1'].items.ABCD1234.notePath, expected[0]);
assert.equal(state.libraries['1'].items.MNOP3456.notePath, expected[1]);
assert.equal(state.libraries['1'].items.EFGH5678.notePath, expected[2]);
assert.equal(state.libraries['1'].items.IJKL9012.notePath, expected[3]);

console.log('✅ smoke test passed');
console.log(`   vault: ${vault}`);

// Scoped sync includes descendants, excludes unrelated items/folders, and
// never falls back to a full-library sync when the collection is ambiguous.
collections[0].name = 'Obsidian 测试';
collections.push({ id: 99, key: 'OTHER001', name: 'Other', parentID: false, libraryID: 1, version: 1 });
const originalCollections = items[0].getCollections;
items[0].getCollections = () => [...originalCollections(), 99];
const scopedVault = join(work, 'scoped-vault');
const scopedPrefs = { vaultPath: scopedVault, rootFolder: 'Zotero', unfiledFolder: '未分类', truncateTitle: 120 };
let searchConditions;
Zotero.Search = class {
  conditions = [];
  addCondition(...args) { this.conditions.push(args); }
  async search() { searchConditions = this.conditions; return items.map(i => i.id); }
};
// Parent and child selections are independent; retain full hierarchy for a child alone.
const parentOnlyVault = join(work, 'parent-only');
const parentReport = await addon.syncAll({ ...scopedPrefs, vaultPath: parentOnlyVault }, false, ['COLL0001']);
assert.equal(parentReport.total, 1);
assert.ok(existsSync(join(parentOnlyVault, 'Zotero/Obsidian 测试/2024_OpenAI_Attention Is All You Need.md')));
assert.ok(!existsSync(join(parentOnlyVault, 'Zotero/Obsidian 测试/Transformer')));
const childOnlyVault = join(work, 'child-only');
const childReport = await addon.syncAll({ ...scopedPrefs, vaultPath: childOnlyVault }, false, ['COLL0002']);
assert.equal(childReport.total, 2);
assert.ok(existsSync(join(childOnlyVault, 'Zotero/Obsidian 测试/Transformer/2024_Vaswani_Attention Is All You Need.md')));
assert.ok(!existsSync(join(childOnlyVault, 'Zotero/Transformer')));
assert.ok(!existsSync(join(childOnlyVault, 'Zotero/Obsidian 测试/2024_OpenAI_Attention Is All You Need.md')));
const scopedReport = await addon.syncAll(scopedPrefs, false, ['COLL0001', 'COLL0002']);
assert.equal(scopedReport.total, 3);
assert.equal(scopedReport.created, 3);
assert.equal(scopedReport.errors.length, 0);
assert.ok(searchConditions.some(c => c[0] === 'collection' && c[2] === 'COLL0002'));
assert.ok(!searchConditions.some(c => c[0] === 'recursive' && c[1] === 'true'));
assert.ok(existsSync(join(scopedVault, 'Zotero/Obsidian 测试/Transformer/2024_Vaswani_Attention Is All You Need.md')));
assert.ok(!existsSync(join(scopedVault, 'Zotero/Other')));
assert.ok(!existsSync(join(scopedVault, 'Zotero/未分类')));
const scopedAgain = await addon.syncAll(scopedPrefs, false, ['COLL0001', 'COLL0002']);
assert.equal(scopedAgain.unchanged, 3);
const absentVault = join(work, 'must-not-be-created');
await assert.rejects(addon.syncAll({ ...scopedPrefs, vaultPath: absentVault }, false, ['MISSING1']), /所选分类已不存在/);
assert.ok(!existsSync(absentVault));
collections.push({ id: 100, key: 'DUPL0001', name: 'Obsidian 测试', parentID: false, libraryID: 1, version: 1 });
assert.equal((await addon.syncAll(scopedPrefs, false, ['COLL0001', 'COLL0002'])).total, 3, 'same names remain distinguishable by key');
collections.pop();
collections.push({ id: 101, key: 'EMPTY001', name: 'Empty', parentID: false, libraryID: 1, version: 1 });
assert.equal((await addon.syncAll(scopedPrefs, false, ['EMPTY001'])).total, 0);
// Multiple roots and parent/child overlap deduplicate the same items.
const progress = [];
const multi = await addon.syncAll(scopedPrefs, false, ['COLL0001', 'COLL0002', 'OTHER001'], p => progress.push(p));
assert.equal(multi.total, 3);
assert.equal(progress[0].phase, 'preparing');
assert.equal(progress.at(-1).phase, 'done');
assert.equal(progress.at(-1).processed, multi.total);
assert.deepEqual(progress.filter(p => p.phase === 'syncing').map(p => p.processed), [0, 1, 2, 3]);
await assert.rejects(addon.syncAll(scopedPrefs, false, []), /请先选择/);
const emptyProgress = [];
await addon.syncAll(scopedPrefs, false, ['EMPTY001'], p => emptyProgress.push(p));
assert.equal(emptyProgress.at(-1).phase, 'done');
assert.equal(emptyProgress.at(-1).total, 0);
console.log('✅ configurable scope, overlap, history and progress tests passed');

// Each scheduled run reconciles the latest library and annotation state.
prefStore.set('extensions.obsidianSync.vaultPath', scopedVault);
prefStore.set('extensions.obsidianSync.collectionKeys', JSON.stringify(['COLL0001', 'COLL0002']));
let annotationTags = [{ tag: '待引用' }, { tag: '方法创新' }, { tag: 'two words' }];
let annotations = [{ getTags: () => annotationTags, key: 'ANNO0001', annotationType: 'highlight', annotationText: 'First highlight', annotationComment: 'My comment', annotationColor: '#FFD400', annotationPageLabel: '2', annotationPosition: '{"pageIndex":1}', annotationSortIndex: '00001' }];
const attachment = { id: 500, key: 'PDF00001', isFileAttachment: () => true, getAnnotations: () => annotations };
items[0].getAttachments = () => [500];
const originalGet = Zotero.Items.getAsync;
Zotero.Items.getAsync = async ids => [...await originalGet(ids), ...(ids.includes(500) ? [attachment] : [])];
const noteFile = join(scopedVault, 'Zotero/Obsidian 测试/Transformer/2024_Vaswani_Attention Is All You Need.md');
writeFileSync(noteFile, readFileSync(noteFile, 'utf8').replace('## 我的笔记', '## 我的笔记\nKeep my personal text'));
const beforeAutoUI = progressWindows.length;
await addon.autoSync();
assert.equal(progressWindows.length, beforeAutoUI, 'background updates do not open progress or success windows');
await addon.autoSync();
assert.equal(progressWindows.length, beforeAutoUI, 'unchanged background sync is silent');
let annotated = readFileSync(noteFile, 'utf8');
assert.ok(annotated.includes('First highlight'));
assert.ok(annotated.includes('> My comment'));
assert.ok(annotated.includes('### 创新点'));
assert.ok(annotated.includes('background-color: #FFD40080'));
assert.ok(annotated.includes('> <span class="highlight"'));
assert.ok(annotated.includes('> #待引用 #方法创新'));
assert.ok(annotated.includes('class="tag"'));
assert.ok(annotated.includes('>#two words</a>'));
assert.ok(annotated.includes('obsidian://search?query='));
assert.ok(annotated.includes('page=2&annotation=ANNO0001'));
assert.ok(annotated.includes('Keep my personal text'));
annotations[0].annotationComment = 'Edited comment';
await addon.autoSync();
annotated = readFileSync(noteFile, 'utf8');
assert.ok(annotated.includes('Edited comment'));
assert.ok(!annotated.includes('My comment'));
annotationTags = [{ tag: '已引用' }];
await addon.autoSync();
annotated = readFileSync(noteFile, 'utf8');
assert.ok(annotated.includes('#已引用'));
assert.ok(!annotated.includes('#待引用'));
prefStore.set('extensions.obsidianSync.annotationCategories', JSON.stringify({ '#ffd400': '研究贡献', '#ff6666': '局限性' }));
await addon.autoSync();
annotated = readFileSync(noteFile, 'utf8');
assert.ok(annotated.includes('### 研究贡献'));
assert.ok(!annotated.includes('### 创新点'));
annotations[0].annotationColor = '#ff6666';
await addon.autoSync();
annotated = readFileSync(noteFile, 'utf8');
assert.ok(annotated.includes('### 局限性'));
assert.ok(!annotated.includes('### 研究贡献'));
annotations[0].annotationColor = '#123456';
await addon.autoSync();
assert.ok(readFileSync(noteFile, 'utf8').includes('### 未分类'));
annotations.push({ key: 'TEXT0001', annotationType: 'text', annotationComment: 'First free text\nSecond line <example>', annotationColor: '#2ea8e5', annotationPageLabel: '3', annotationPosition: '{"pageIndex":2}', annotationSortIndex: '00002', getTags: () => [{ tag: '文字注释' }] });
await addon.autoSync();
annotated = readFileSync(noteFile, 'utf8');
const textSection = annotated.split('## 添加文本\n')[1];
assert.ok(textSection.includes('First free text<br />Second line &lt;example&gt;'));
assert.ok(textSection.includes('color: #2ea8e5'));
assert.ok(textSection.includes('#文字注释'));
assert.ok(textSection.includes('page=3&annotation=TEXT0001'));
assert.ok(!annotated.split('## 添加文本\n')[0].includes('First free text'));
annotations[1].annotationComment = 'Updated free text';
annotations[1].annotationColor = '#ff6666';
await addon.autoSync();
annotated = readFileSync(noteFile, 'utf8');
assert.ok(annotated.includes('Updated free text'));
assert.ok(annotated.includes('color: #ff6666'));
assert.ok(!annotated.includes('First free text'));
assert.ok(annotated.includes('Keep my personal text'));
annotations = [];
await addon.autoSync();
annotated = readFileSync(noteFile, 'utf8');
assert.ok(!annotated.includes('First highlight'));
assert.ok(!annotated.includes('Updated free text'));
assert.ok(!annotated.includes('## 添加文本\n'));
assert.ok(annotated.includes('Keep my personal text'));
const added = makeItem('NEW00001', 600, { title: 'New import' }, [], [11], 1);
items.push(added);
await addon.autoSync();
assert.ok(existsSync(join(scopedVault, 'Zotero/Obsidian 测试/2024_未知作者_New import.md')));
prefStore.set('extensions.obsidianSync.autoSync', false);
items.push(makeItem('NEW00002', 601, { title: 'Paused import' }, [], [11], 1));
await addon.autoSync();
assert.ok(!existsSync(join(scopedVault, 'Zotero/Obsidian 测试/2024_未知作者_Paused import.md')));
// Changing the selected scope changes both historical and automatic sync.
prefStore.set('extensions.obsidianSync.autoSync', true);
prefStore.set('extensions.obsidianSync.collectionKeys', JSON.stringify(['OTHER001']));
items.push(makeItem('OLD00001', 700, { title: 'Historical other paper' }, [], [99], 1));
const historical = await addon.syncAllFromPrefs();
assert.equal(historical.total, 2);
assert.ok(existsSync(join(scopedVault, 'Zotero/Other/2024_未知作者_Historical other paper.md')));
items.push(makeItem('NEW00003', 701, { title: 'Automatic other paper' }, [], [99], 1));
await addon.autoSync();
assert.ok(existsSync(join(scopedVault, 'Zotero/Other/2024_未知作者_Automatic other paper.md')));
assert.ok(!existsSync(join(scopedVault, 'Zotero/Obsidian 测试/2024_未知作者_Paused import.md')));
assert.ok(!progressWindows.some(w => w.headlines.some(h => h.includes('正在查找所选分类'))));
assert.equal(progressWindows.length, 0, 'manual reports use an in-window notice');
const oldAttachments = items[0].getAttachments;
items[0].getAttachments = () => { throw new Error('Simulated annotation read failure'); };
const failedProgress = [];
const windowsBeforeInline = progressWindows.length;
const partial = await addon.syncAll(scopedPrefs, true, ['OTHER001'], p => failedProgress.push(p));
assert.equal(partial.errors.length, 1);
assert.equal(failedProgress.at(-1).processed, partial.total);
assert.equal(failedProgress.at(-1).phase, 'done');
assert.equal(progressWindows.length, windowsBeforeInline, 'the settings pane reports errors inline');
await addon.autoSync();
assert.equal(progressWindows.length, windowsBeforeInline, 'scheduled failures never open windows');
items[0].getAttachments = oldAttachments;
// A scheduled sync leaves an unanswered deletion pending for the next manual sync.
let deletionPrompts = 0;
globalThis.Services = { prompt: {
  BUTTON_POS_0: 1, BUTTON_POS_1: 256, BUTTON_TITLE_IS_STRING: 127, BUTTON_POS_1_DEFAULT: 16777216,
  confirmEx: (...args) => { deletionPrompts++; args[8].value = true; return 0; },
} };
const historyNotePath = join(scopedVault, 'Zotero/Other/2024_未知作者_Historical other paper.md');
writeFileSync(historyNotePath, readFileSync(historyNotePath, 'utf8').replace('## 我的笔记', '## 我的笔记\nOriginal handwritten content to restore'));
items.find(i => i.key === 'OLD00001').deleted = true;
await addon.autoSync();
assert.ok(existsSync(historyNotePath));
assert.equal(deletionPrompts, 0);
assert.equal(progressWindows.length, windowsBeforeInline);
await addon.syncAllFromPrefs();
assert.equal(deletionPrompts, 1);
assert.equal(prefStore.get('extensions.obsidianSync.deletionPolicy'), 'trash');
assert.ok(!existsSync(join(scopedVault, 'Zotero/Other/2024_未知作者_Historical other paper.md')));
assert.ok(existsSync(join(scopedVault, '.trash')));
await addon.autoSync();
assert.equal(deletionPrompts, 1, 'repeated ticks leave an already processed deletion alone');
const deletedState = JSON.parse(readFileSync(join(dataDir, 'zotero-obsidian-sync', 'state.json'), 'utf8'));
assert.ok(deletedState.libraries['1'].items.OLD00001.trashPath.startsWith('.trash/'));
await addon.state.load(); // Restore uses persisted backup metadata, including after restart.
const windowsBeforeRestore = progressWindows.length;
items.find(i => i.key === 'OLD00001').deleted = false;
await addon.autoSync();
assert.ok(existsSync(historyNotePath));
assert.ok(readFileSync(historyNotePath, 'utf8').includes('Original handwritten content to restore'));
assert.equal(progressWindows.length, windowsBeforeRestore, 'background restoration is silent');
await addon.autoSync();
assert.ok(readFileSync(historyNotePath, 'utf8').includes('Original handwritten content to restore'));
// Collection rename/move and item reassignment relocate the complete original note.
collections.push(
  { id: 210, key: 'ROOT0210', name: 'HierarchyRoot', parentID: false, libraryID: 1, version: 1 },
  { id: 211, key: 'CHLD0211', name: 'Child', parentID: 210, libraryID: 1, version: 1 },
  { id: 212, key: 'DEST0212', name: 'Destination', parentID: false, libraryID: 1, version: 1 },
);
let movingMembership = [211];
const movingItem = makeItem('MOVE0001', 810, { title: 'Moving paper' }, [], [211], 1);
movingItem.getCollections = () => movingMembership;
items.push(movingItem);
prefStore.set('extensions.obsidianSync.collectionKeys', JSON.stringify(['CHLD0211', 'DEST0212']));
await addon.syncAllFromPrefs();
let movingPath = join(scopedVault, 'Zotero/HierarchyRoot/Child/2024_未知作者_Moving paper.md');
writeFileSync(movingPath, readFileSync(movingPath, 'utf8').replace('## 我的笔记', '## 我的笔记\nHandwritten content survives all moves'));
collections.find(c => c.id === 210).name = 'RenamedRoot';
await addon.autoSync();
let nextPath = join(scopedVault, 'Zotero/RenamedRoot/Child/2024_未知作者_Moving paper.md');
assert.ok(!existsSync(movingPath));
assert.ok(!existsSync(join(scopedVault, 'Zotero/HierarchyRoot')));
assert.ok(readFileSync(nextPath, 'utf8').includes('Handwritten content survives all moves'));
// A separate user file must be left untouched when the collection moves.
writeFileSync(join(dirname(nextPath), 'manual.md'), 'Unmanaged manual note');
collections.find(c => c.id === 211).parentID = 212;
await addon.autoSync();
movingPath = nextPath;
nextPath = join(scopedVault, 'Zotero/Destination/Child/2024_未知作者_Moving paper.md');
assert.ok(!existsSync(movingPath));
assert.equal(readFileSync(join(dirname(movingPath), 'manual.md'), 'utf8'), 'Unmanaged manual note');
assert.ok(readFileSync(nextPath, 'utf8').includes('Handwritten content survives all moves'));
// Moving the literature item itself uses the same pipeline; do not overwrite collisions.
writeFileSync(join(scopedVault, 'Zotero/Destination/2024_未知作者_Moving paper.md'), 'Existing unrelated note');
movingMembership = [212];
await addon.autoSync();
assert.ok(!existsSync(nextPath));
const movedNote = join(scopedVault, 'Zotero/Destination/2024_未知作者_Moving paper (MOVE0001).md');
assert.ok(readFileSync(movedNote, 'utf8').includes('Handwritten content survives all moves'));
assert.equal(readFileSync(join(scopedVault, 'Zotero/Destination/2024_未知作者_Moving paper.md'), 'utf8'), 'Existing unrelated note');
assert.equal(JSON.parse(readFileSync(join(dataDir, 'zotero-obsidian-sync/state.json'), 'utf8')).libraries['1'].items.MOVE0001.notePath, 'Zotero/Destination/2024_未知作者_Moving paper (MOVE0001).md');
const againMoved = await addon.syncAllFromPrefs();
assert.equal(againMoved.errors.length, 0);
assert.equal(againMoved.updated, 0);
// Legacy title-only filenames migrate without losing handwriting, even with a collision.
const oldName = join(scopedVault, 'Zotero/Destination/Old title.md');
renameSync(movedNote, oldName);
const oldState = addon.state.getItem(1, 'MOVE0001');
addon.state.upsertItem(1, 'MOVE0001', {...oldState, notePath:'Zotero/Destination/Old title.md', filenameBase:undefined});
const renamed = await addon.syncAllFromPrefs();
assert.equal(renamed.errors.length, 0);
assert.ok(!existsSync(oldName));
assert.ok(readFileSync(movedNote, 'utf8').includes('Handwritten content survives all moves'));
// Metadata corrections rename the tracked file and update the journal property.
movingItem.getField = f => ({title:'Revised / title', date:'2025', publicationTitle:'Nature'}[f] ?? '');
const corrected = await addon.syncAllFromPrefs();
assert.equal(corrected.errors.length, 0);
const correctedPath = join(scopedVault, 'Zotero/Destination/2025_未知作者_Revised title.md');
assert.ok(!existsSync(movedNote));
assert.ok(readFileSync(correctedPath, 'utf8').includes('Handwritten content survives all moves'));
assert.equal(parse(readFileSync(correctedPath, 'utf8').split('---')[1]).journal, 'Nature');
assert.equal((await addon.syncAllFromPrefs()).updated, 0);
console.log('✅ collection rename/move, item move, hierarchy, collisions and handwritten-content tests passed');
// Backfilled authors update both citation labels and filenames through item notifications.
movingItem.getAttachments = () => [500];
annotations = [{key:'BACK0001', annotationType:'highlight', annotationText:'Author update test', annotationColor:'#ffd400', annotationPageLabel:'118', annotationPosition:'{"pageIndex":1}'}];
await addon.syncAllFromPrefs();
assert.ok(readFileSync(correctedPath, 'utf8').includes('[Revised / title, 2025, p118]'));
movingItem.getCreators = () => [{lastName:'Miner',creatorType:'author'}, {lastName:'Smith',creatorType:'author'}];
await addon.autoSync();
const authoredPath = join(scopedVault, 'Zotero/Destination/2025_Miner_Revised title.md');
const authoredNote = readFileSync(authoredPath, 'utf8');
assert.ok(!existsSync(correctedPath));
assert.ok(authoredNote.includes('[Miner et al., 2025, p118]'));
assert.ok(!authoredNote.includes('[Revised / title, 2025, p118]'));
assert.ok(authoredNote.includes('zotero://open-pdf/library/items/PDF00001?page=2&annotation=BACK0001'));
assert.ok(authoredNote.includes('Handwritten content survives all moves'));
console.log('✅ author backfill automatically updates citation and filename, preserving PDF location and handwriting');
// Journal metrics are reread on each sync without changing note identity or handwriting.
writeFileSync(join(dataDir, 'zoterostyle.json'), JSON.stringify({Nature:{rank:{sciif:'5.8', sci:'Q1'}}}));
await addon.syncAllFromPrefs();
assert.equal(parse(readFileSync(authoredPath, 'utf8').split('---')[1]).journal, 'Nature · IF 5.8 · SCI Q1');
writeFileSync(join(dataDir, 'zoterostyle.json'), JSON.stringify({Nature:{rank:{sciif:'6.0', sci:'Q2'}}}));
await addon.syncAllFromPrefs();
assert.equal(parse(readFileSync(authoredPath, 'utf8').split('---')[1]).journal, 'Nature · IF 6.0 · SCI Q2');
assert.ok(readFileSync(authoredPath, 'utf8').includes('Handwritten content survives all moves'));
console.log('✅ journal metrics update on synchronization while preserving handwriting');
// Exercise the same targeted writer used by the reader card, then the ordinary sync path.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZfTMAAAAASUVORK5CYII=', 'base64');
const cache = join(work, 'figure-cache.png');
writeFileSync(cache, png);
Object.assign(IOUtils, {
  read: async path => new Uint8Array(readFileSync(path)),
  stat: async path => statSync(path),
  write: async (path, bytes, options) => writeFileSync(path, bytes, { flag: options.mode === 'create' ? 'wx' : 'w' }),
});
const originalWindow = Zotero.getMainWindow;
Zotero.getMainWindow = () => ({ crypto: webcrypto, TextEncoder });
Zotero.Annotations = { getCacheImagePath: () => cache };
Object.assign(attachment, { libraryID: 1, parentItemID: movingItem.id, isPDFAttachment: () => true, getFilePathAsync: async () => false });
const figure = { key: 'FIGA0001', annotationType: 'image', annotationPageLabel: '2', annotationComment: 'Figure 1. Caption',
  annotationPosition: JSON.stringify({ pageIndex: 1, rects: [[2, 2, 30, 18]] }), getTags: () => [{tag:'Figure'}] };
annotations = [figure, { ...figure, key: 'FIGB0002' }];
movingMembership = [211, 212];
await addon.syncReaderPDF(attachment.id, true);
const notePath = () => join(scopedVault, addon.state.getItem(1, movingItem.key).notePath);
const content = () => readFileSync(notePath(), 'utf8');
const changeImage = (include, key = figure.key) => addon.syncReaderPDF(attachment.id, true, undefined, { key, include });
assert.ok(!content().includes('![](./文献图片/'));
prefStore.set('extensions.obsidianSync.collectionKeys', '["COLL0001"]');
await assert.rejects(changeImage(true), /所选同步分类/);
prefStore.set('extensions.obsidianSync.collectionKeys', '["CHLD0211"]');
await addon.syncReaderPDF(attachment.id, true);
const writeImage = IOUtils.write;
IOUtils.write = async (...args) => {
  await writeImage(...args);
  writeFileSync(notePath(), content().replace('## 我的笔记', '## 我的笔记\nEdit during image import'));
};
await assert.rejects(changeImage(true), /同步期间文献笔记已更改/);
assert.ok(content().includes('Edit during image import') && !content().includes('![](./文献图片/'));
IOUtils.write = writeImage;
await changeImage(true);
assert.equal(dirname(notePath()), join(scopedVault, 'Zotero/Destination/Child'));
const imageFolder = () => join(dirname(notePath()), '文献图片', basename(notePath(), '.md'));
const image = () => join(imageFolder(), attachment.key + '-' + figure.key + '.png');
assert.deepEqual(readFileSync(image()), png);
assert.ok(!existsSync(join(scopedVault, '文献图片')), 'no vault-level asset folder');
assert.ok(decodeURIComponent(content().split('![](./文献图片/')[1].split(')')[0]).endsWith('/PDF00001-FIGA0001.png'));
assert.ok(content().includes('Figure 1. Caption') && content().includes('annotation=FIGA0001'));
assert.ok(!content().includes('FIGB0002.png'));
assert.deepEqual([...await addon.selectedImages(attachment.id)], [figure.key]);
const imported = content();
await Promise.all([changeImage(true), changeImage(true)]);
assert.equal(content(), imported);
// An old area annotation has no stored note stem and points to its PDF-key folder.
const legacyArea = join(dirname(notePath()), '文献图片', attachment.key, figure.key + '.png');
mkdirSync(dirname(legacyArea), { recursive: true });
writeFileSync(legacyArea, png);
rmSync(image());
writeFileSync(notePath(), content().replace(/(<!-- zos:image:[^\n]+?:\d+:[a-f0-9]{64}):[^\s:]+( -->)/g, '$1$2'));
await addon.syncReaderPDF(attachment.id, true);
assert.deepEqual(readFileSync(image()), png);
assert.deepEqual(readFileSync(legacyArea), png);
const firstImage = image();
rmSync(cache);
collections.find(c => c.id === 211).name = 'Renamed # [child]';
await addon.syncReaderPDF(attachment.id, true);
assert.equal(dirname(notePath()), join(scopedVault, 'Zotero/Destination/Renamed # [child]'));
assert.deepEqual(readFileSync(image()), png, 'relocation works offline');
assert.ok(existsSync(firstImage), 'existing links from other notes survive a collection change');
assert.ok(content().includes('Handwritten content survives all moves'));
const unchangedPosition = figure.annotationPosition;
figure.annotationPosition = JSON.stringify({ pageIndex: 1, rects: [[4, 3, 20, 16]] });
await addon.syncReaderPDF(attachment.id, true);
assert.ok(content().includes('图片暂未更新'));
assert.deepEqual(readFileSync(image()), png);
figure.annotationPosition = unchangedPosition;
await changeImage(false);
assert.ok(!content().includes('![](./文献图片/'));
assert.deepEqual(readFileSync(image()), png);
assert.deepEqual([...await addon.selectedImages(attachment.id)], []);
await assert.rejects(changeImage(true), /PDF 文件尚未下载/);
assert.ok(!content().includes('![](./文献图片/'));
writeFileSync(cache, png);
await changeImage(true);
assert.equal(readdirSync(dirname(image())).length, 1, 're-import reuses retained PNG');
annotations = [];
await addon.syncReaderPDF(attachment.id, true);
assert.ok(!content().includes('zos:image:'));
assert.deepEqual(readFileSync(image()), png);
// Import the bytes displayed in the picker without creating a Zotero annotation.
const snapshot = { id:'p2-fig-2', tag:'Figure 2', pageIndex:1, pageLabel:'ii', comment:'Figure 2. (a) Layer [A] & B. (b) An energy-resolved measurement.',
  attachmentKey:attachment.key, png };
const direct = (include, source = snapshot) => addon.syncReaderPDF(attachment.id,true,undefined,
  {figureID:snapshot.id,include,snapshot:source});
await direct(true);
const figurePath = () => join(imageFolder(), attachment.key + '-figure-p2-fig-2.png');
assert.deepEqual(readFileSync(figurePath()),png);
assert.match(content(),/文献插图/);
const figureLink = '([Miner et al., 2025, pii](zotero://open-pdf/library/items/PDF00001?page=2))';
const caption = 'Figure 2. (a) Layer \\[A\\] & B. (b) An energy-resolved measurement.';
assert.ok(content().split('\n').includes(caption + figureLink));
assert.ok(!content().includes('返回 PDF'));
const inlineNote = content();
writeFileSync(notePath(), inlineNote.replace(caption + figureLink, caption + '\n\n' + figureLink));
await addon.syncReaderPDF(attachment.id, true);
assert.equal(content(), inlineNote, 'sync updates previously separated citations in place');
// A regular sync also repairs saved captions from the earlier exporter.
const oldCaption = snapshot.comment + ' Another energy- resolved measurement.';
const oldMeta = encodeURIComponent(JSON.stringify([snapshot.tag, oldCaption, snapshot.pageIndex, snapshot.pageLabel]));
const oldNote = content().replace(/(<!-- zos:figure:[^\n]+?:\d+:)\S+( -->)/, (_m, header, end) => header + oldMeta + end)
  .replace('Figure 2. (a) Layer', 'Figure 2. &#40;a&#41; Layer')
  .replace(figureLink, '\n[返回 PDF · 第 ii 页]\\(zotero://open-pdf/library/items/PDF00001?page=2)');
const legacyFigure = join(dirname(notePath()), '文献图片', attachment.key, 'figure-p2-fig-2.png');
mkdirSync(dirname(legacyFigure), { recursive: true });
writeFileSync(legacyFigure, png);
rmSync(figurePath());
writeFileSync(notePath(), oldNote);
await addon.syncReaderPDF(attachment.id, true);
assert.ok(content().includes('Another energy-resolved measurement.' + figureLink));
assert.ok(!content().includes('&#40;') && !content().includes('返回 PDF'));
assert.deepEqual(readFileSync(figurePath()), png);
assert.deepEqual(readFileSync(legacyFigure), png);
const repairedNote = content();
await addon.syncReaderPDF(attachment.id, true);
assert.equal(content(), repairedNote);
assert.ok(content().includes('zotero://open-pdf/library/items/PDF00001?page=2)'));
assert.equal(annotations.length,0);
await direct(true);
assert.equal(content().split('<!-- zos:figure:').length,2);
await assert.rejects(direct(true,{ ...snapshot, attachmentKey:'OTHERKEY' }), /所选插图无效/);
await assert.rejects(direct(true,{ ...snapshot, png:Uint8Array.of(0) }), /所选插图无效/);
const other = { ...attachment, id: 501, key: 'PDF00002' };
items.push(other);
movingItem.getAttachments = () => [attachment.id, other.id];
await addon.syncReaderPDF(other.id, true, undefined, { figureID: snapshot.id, include: true, snapshot: { ...snapshot, attachmentKey: other.key } });
const extra = { ...snapshot, id: 'p3-fig-3', pageIndex: 2, comment: 'Figure 3.', pageLabel: '3' };
const pick = (key, f) => ({ attachmentKey: key, figureID: f.id, include: true, snapshot: { ...f, attachmentKey: key } });
const batch = (figures) => addon.syncReaderPDF(attachment.id, true, undefined, { figures });
const beforeBatch = content(), filesBefore = readdirSync(imageFolder()).sort();
await assert.rejects(batch([pick(attachment.key, { ...extra, comment: ' ' })]), /所选插图无效/);
await assert.rejects(batch([pick(attachment.key, { ...extra, id: 'p1-img-50-20-90-80', comment: '图片 2' })]), /所选插图无效/);
await assert.rejects(batch([pick(attachment.key, extra), pick('OTHERKEY', extra)]), /所选插图无效/);
assert.equal(content(), beforeBatch);
assert.deepEqual(readdirSync(imageFolder()).sort(), filesBefore, 'a stale attachment cannot partially import a batch');
await batch([pick(attachment.key, extra), pick(other.key, extra)]);
const batchNote = content();
assert.ok(batchNote.includes('PDF00001-figure-p3-fig-3.png') && batchNote.includes('PDF00002-figure-p3-fig-3.png'));
await batch([pick(attachment.key, extra), pick(other.key, extra)]);
assert.equal(content(), batchNote, 're-importing a selection does not duplicate embeds');
await batch([attachment.key, other.key].map(attachmentKey => ({ attachmentKey, figureID: extra.id, include: false })));
assert.equal(content(), beforeBatch, 'bulk removal preserves all other embeds');
const otherName = other.key + '-figure-p2-fig-2.png';
assert.deepEqual(readFileSync(join(imageFolder(), otherName)), png);
assert.deepEqual(readFileSync(figurePath()), png);
const oldFolder = imageFolder();
const previousField = movingItem.getField;
movingItem.getField = field => field === 'title' ? 'Both PDFs (new title)' : previousField.call(movingItem, field);
await addon.syncReaderPDF(attachment.id, true);
assert.notEqual(imageFolder(), oldFolder);
assert.equal(basename(imageFolder()), basename(notePath(), '.md'));
assert.deepEqual(readFileSync(join(imageFolder(), otherName)), png);
assert.deepEqual(readFileSync(figurePath()), png);
assert.ok(content().includes('%28new%20title%29'));
await addon.syncReaderPDF(other.id, true, undefined, { figureID: snapshot.id, include: false });
collections.find(c=>c.id===211).name='Moved again';
await addon.syncReaderPDF(attachment.id,true);
assert.deepEqual(readFileSync(figurePath()),png);
await direct(false);
assert.ok(!content().includes('## 文献插图'));
assert.deepEqual(readFileSync(figurePath()),png);
console.log('✅ direct figure import without annotations, safe paths, cache-independent moves and removal passed');
Zotero.getMainWindow = originalWindow;
console.log('✅ image opt-in, scope, nested storage, offline moves, retries, removal and source deletion passed');
await addon.destroy(4);
console.log('✅ automatic import, annotation add/edit/delete, personal text and pause tests passed');
