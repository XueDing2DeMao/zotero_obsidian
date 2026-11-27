import assert from 'node:assert/strict';
import { build } from 'esbuild';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, basename, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = await fs.mkdtemp(join(tmpdir(), 'zos-deletion-'));
try {
  await build({ entryPoints: ['src/engine/deletions.ts'], bundle: true, format: 'esm', platform: 'browser', outfile: join(dir, 'deletions.mjs') });
  const { syncDeletedNotes } = await import(pathToFileURL(join(dir, 'deletions.mjs')));
  await build({ entryPoints: ['src/engine/restorations.ts'], bundle: true, format: 'esm', platform: 'browser', outfile: join(dir, 'restorations.mjs') });
  const { syncRestoredNotes, restoreItemNote } = await import(pathToFileURL(join(dir, 'restorations.mjs')));
  const vault = join(dir, 'vault');
  await fs.mkdir(vault);
  const preferences = new Map();
  const sources = new Map();
  const notes = {};
  const state = { vaultPath: vault, libraryIDs: ['1'], library: () => ({ items: notes }), getItem: (_, key) => notes[key], upsertItem: (_, key, note) => { notes[key] = note; }, flush: async () => {} };
  globalThis.PathUtils = { join, isAbsolute, parent: dirname, filename: basename };
  globalThis.IOUtils = {
    exists: path => fs.access(path).then(() => true, () => false),
    getChildren: async path => (await fs.readdir(path)).map(name => join(path, name)),
    readUTF8: path => fs.readFile(path, 'utf8'),
    makeDirectory: path => fs.mkdir(path, { recursive: true }),
    move: async (src, dest, options) => {
      assert.equal(options.noOverwrite, true);
      await fs.copyFile(src, dest, fs.constants.COPYFILE_EXCL);
      await fs.unlink(src);
    },
  };
  globalThis.Zotero = { Prefs: { get: k => preferences.get(k), set: (k,v) => preferences.set(k,v) }, Items: { getByLibraryAndKeyAsync: async (_, key) => sources.get(key) || false }, getMainWindow: () => null };
  let prompts = 0;
  let answer = 1;
  let remember = false;
  let restoreOnPrompt;
  globalThis.Services = { prompt: {
    BUTTON_POS_0: 1, BUTTON_POS_1: 256, BUTTON_TITLE_IS_STRING: 127, BUTTON_POS_1_DEFAULT: 16777216,
    confirmEx: (...args) => { prompts++; args[8].value = remember; restoreOnPrompt?.(); return answer; },
  } };
  const add = async (key, path = `${key}.md`, deleted = true) => {
    notes[key] = { notePath: path, status: 'active' };
    sources.set(key, { deleted });
    const fullPath = join(vault, path);
    await fs.mkdir(dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, `---\nzotero:\n  key: ${key}\n---\nMy handwritten note\n`);
  };
  await add('KEEP0001');
  await add('LIVE0001', 'live.md', false);
  assert.equal(await syncDeletedNotes(state, vault), 0);
  assert.equal(prompts, 1);
  assert.equal(notes.KEEP0001.status, 'orphaned');
  assert.equal(notes.LIVE0001.status, 'active');
  await syncDeletedNotes(state, vault);
  assert.equal(prompts, 1);

  await add('TRSH0001', 'one/same.md');
  await add('TRSH0002', 'two/same.md');
  answer = 0; remember = true;
  assert.equal(await syncDeletedNotes(state, vault), 2);
  assert.equal(prompts, 2, 'batch uses one dialog');
  assert.equal(preferences.get('extensions.obsidianSync.deletionPolicy'), 'trash');
  const trashed = await fs.readdir(join(vault, '.trash'));
  assert.equal(trashed.length, 2);
  for (const name of trashed) assert.match(await fs.readFile(join(vault, '.trash', name), 'utf8'), /My handwritten note/);
  await add('TRSH0003');
  assert.equal(await syncDeletedNotes(state, vault), 1);
  assert.equal(prompts, 2);

  preferences.set('extensions.obsidianSync.deletionPolicy', 'ask');
  answer = 1;
  await add('KEEP0002');
  await syncDeletedNotes(state, vault);
  assert.equal(preferences.get('extensions.obsidianSync.deletionPolicy'), 'keep');
  await add('KEEP0003');
  await syncDeletedNotes(state, vault);
  assert.equal(prompts, 3);
  assert.equal(notes.KEEP0003.status, 'orphaned');

  preferences.set('extensions.obsidianSync.deletionPolicy', 'ask');
  answer = 0; remember = false;
  await add('REST0001');
  restoreOnPrompt = () => sources.set('REST0001', { deleted: false });
  assert.equal(await syncDeletedNotes(state, vault), 0);
  assert.equal(notes.REST0001.status, 'active');
  restoreOnPrompt = undefined;
  await add('WRNG0001');
  await fs.writeFile(join(vault, 'WRNG0001.md'), 'Unrelated user file');
  await add('OUTS0001', '../outside.md');
  const before = prompts;
  await syncDeletedNotes(state, vault);
  assert.equal(prompts, before);
  assert.equal(await fs.readFile(join(dir, 'outside.md'), 'utf8').then(Boolean), true);
  assert.equal(await fs.readFile(join(vault, 'WRNG0001.md'), 'utf8'), 'Unrelated user file');
  assert.equal(await syncDeletedNotes(state, '/different-vault'), 0);
  assert.ok(notes.TRSH0001.trashPath.startsWith('.trash/'));
  sources.set('TRSH0001', { deleted: false });
  const originalBytes = await fs.readFile(join(vault, notes.TRSH0001.trashPath), 'utf8');
  assert.equal(await syncRestoredNotes(state, vault), 1);
  assert.equal(await fs.readFile(join(vault, 'one/same.md'), 'utf8'), originalBytes);
  assert.equal(notes.TRSH0001.status, 'active');
  assert.equal(notes.TRSH0001.trashPath, null);
  assert.equal(await syncRestoredNotes(state, vault), 0, 'repeated restore is idempotent');
  // Migrate a backup left by the preceding plugin version.
  delete notes.TRSH0002.trashPath;
  sources.set('TRSH0002', { deleted: false });
  assert.equal(await syncRestoredNotes(state, vault), 1);
  assert.match(await fs.readFile(join(vault, 'two/same.md'), 'utf8'), /My handwritten note/);
  // Preserve a conflicting live file, even if it belongs to the same item.
  sources.set('TRSH0003', { deleted: false });
  await fs.writeFile(join(vault, 'TRSH0003.md'), 'New independent content');
  assert.equal(await syncRestoredNotes(state, vault), 1);
  assert.equal(await fs.readFile(join(vault, 'TRSH0003.md'), 'utf8'), 'New independent content');
  assert.match(notes.TRSH0003.notePath, /恢复 TRSH0003/);
  assert.match(await fs.readFile(join(vault, notes.TRSH0003.notePath), 'utf8'), /My handwritten note/);
  // A kept note needs no move, but returns to active tracking after restore.
  sources.set('KEEP0001', { deleted: false });
  assert.equal(await syncRestoredNotes(state, vault), 0);
  assert.equal(notes.KEEP0001.status, 'active');
  // Missing backup must report failure and never create a blank replacement.
  preferences.set('extensions.obsidianSync.deletionPolicy', 'trash');
  await add('MISS0001');
  await syncDeletedNotes(state, vault);
  await fs.unlink(join(vault, notes.MISS0001.trashPath));
  sources.set('MISS0001', { deleted: false });
  await assert.rejects(restoreItemNote(state, vault, 1, 'MISS0001'), /未创建空白替代笔记/);
  assert.equal(await IOUtils.exists(join(vault, 'MISS0001.md')), false);
  assert.equal(notes.MISS0001.status, 'trashed');
  // Repeat delete/restore cycles retain the same original handwritten content.
  sources.set('TRSH0001', { deleted: true });
  await syncDeletedNotes(state, vault);
  sources.set('TRSH0001', { deleted: false });
  assert.equal(await restoreItemNote(state, vault, 1, 'TRSH0001'), true);
  assert.equal(await fs.readFile(join(vault, 'one/same.md'), 'utf8'), originalBytes);
  console.log('✅ deletion and restore policies, legacy backups, collisions and handwritten content tests passed');
} finally { await fs.rm(dir, { recursive: true, force: true }); }
