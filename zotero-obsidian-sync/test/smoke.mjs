/**
 * End-to-end smoke test: run the real built bundle against a stubbed
 * Zotero/IOUtils/PathUtils environment backed by the real Node filesystem.
 * Validates the full sync path: collection tree → folders → notes.
 */
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs';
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
  async move(src, dest) {
    mkdirSync(dirname(dest), { recursive: true });
    const fs = await import('node:fs');
    fs.renameSync(src, dest);
  },
  async remove(path, options = {}) {
    if (!existsSync(path) && options.ignoreAbsent) return;
    rmSync(path);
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
    getField: (f) => fields[f] ?? '',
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
    [{ firstName: 'A', lastName: 'B', fieldMode: 0, creatorTypeID: 0 }],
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
  Prefs: {
    get: (name) => prefStore.get(name),
    set: (name, value) => prefStore.set(name, value),
  },
  PreferencePanes: { register: async () => {} },
  Notifier: {
    registerObserver: () => 'stub-observer',
    unregisterObserver: () => {},
  },
  Items: { getAsync: async (ids) => items.filter((i) => ids.includes(i.id)) },
  Collections: { get: (id) => collections.find((c) => c.id === id), getByLibrary: () => collections },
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
    show() {} close() {} changeHeadline() {} addDescription() {} startCloseTimer() {}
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
  'Zotero/深度学习/Transformer/Attention Is All You Need.md',
  'Zotero/深度学习/Transformer/Attention Is All You Need (MNOP3456).md',
  'Zotero/深度学习/Attention Is All You Need.md',
  'Zotero/未分类/A Study of Unfiled Papers Part 1.md',
];
for (const rel of expected) {
  assert.ok(existsSync(join(vault, rel)), `missing ${rel}`);
}

const n1 = readFileSync(join(vault, expected[0]), 'utf-8');
assert.ok(n1.includes('title: Attention Is All You Need'));
assert.ok(n1.includes('first_author: Vaswani, Ashish'));
assert.ok(n1.includes('last_author: Uszkoreit, Jakob'));
assert.ok(n1.includes('author_count: 3'));
assert.ok(n1.includes('doi: 10.5555/3295222'));
assert.ok(n1.includes('key: ABCD1234'));
assert.ok(n1.includes('collections:'));
assert.ok(n1.includes('"Zotero/深度学习/Transformer"'));
assert.ok(n1.includes('%% BEGIN zotero-meta %%'));
assert.ok(n1.includes('%% BEGIN zotero-annotations %%'));
assert.ok(n1.includes('## 我的笔记'));

const n2 = readFileSync(join(vault, expected[2]), 'utf-8');
assert.ok(n2.includes('key: EFGH5678'));
assert.ok(n2.includes('first_author: OpenAI'));
assert.ok(n2.includes('last_author: OpenAI'));
assert.ok(n2.includes('author_count: 1'));

// collision fallback carries the item key
const n2b = readFileSync(join(vault, expected[1]), 'utf-8');
assert.ok(n2b.includes('key: MNOP3456'));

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
