import assert from 'node:assert/strict';

// The pure modules are TS; run them through a tiny esbuild transform first.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'zos-test-'));
for (const [src, out] of [
  ['../src/paths.ts', 'paths.mjs'],
  ['../src/template/noteTemplate.ts', 'noteTemplate.mjs'],
]) {
  await build({
    entryPoints: [new URL(src, import.meta.url).pathname],
    bundle: true,
    format: 'esm',
    target: 'node18',
    outfile: join(dir, out),
    logLevel: 'silent',
  });
}

const { sanitizeTitle, joinVaultPath, yamlString } = await import(
  pathToFileURL(join(dir, 'paths.mjs'))
);
const {
  renderNote,
  updateNote,
  readNoteItemKey,
} = await import(pathToFileURL(join(dir, 'noteTemplate.mjs')));

// ---------- sanitizeTitle ----------
assert.equal(sanitizeTitle('Attention Is All You Need'), 'Attention Is All You Need');
assert.equal(sanitizeTitle('A/B:C*D?E"F<G>H|I'), 'A B C D E F G H I');
assert.equal(sanitizeTitle('  spaced   out  '), 'spaced out');
assert.equal(sanitizeTitle('trailing dots... '), 'trailing dots');
assert.equal(sanitizeTitle(''), 'Untitled');
assert.equal(sanitizeTitle('x'.repeat(300), 120).length, 120);
assert.equal(sanitizeTitle('标题：测试/文献'), '标题：测试 文献'); // full-width colon is legal

// ---------- joinVaultPath ----------
assert.equal(joinVaultPath('Zotero', '深度学习', 'Note.md'), 'Zotero/深度学习/Note.md');
assert.equal(joinVaultPath('Zotero', '', '/sub/', 'a.md'), 'Zotero/sub/a.md');
assert.equal(joinVaultPath(''), '');

// ---------- yamlString ----------
assert.equal(yamlString('plain'), '"plain"');
assert.equal(yamlString('has "quotes"'), '"has \\"quotes\\""');
assert.equal(yamlString('back\\slash'), '"back\\\\slash"');
assert.equal(yamlString('line1\nline2'), '"line1\\nline2"');

// ---------- renderNote / updateNote ----------
const data = () => ({
  title: 'Attention Is All You Need',
  authors: ['Vaswani, Ashish', 'Shazeer, Noam', 'Uszkoreit, Jakob'],
  firstAuthor: 'Vaswani, Ashish',
  lastAuthor: 'Uszkoreit, Jakob',
  authorCount: 3,
  doi: '10.5555/3295222',
  itemType: 'journalArticle',
  libraryName: 'My Library',
  itemKey: 'ABCD1234',
  collectionPaths: ['Zotero/深度学习', 'Zotero/深度学习/Transformer'],
  primaryCollectionPath: 'Zotero/深度学习',
  selectURI: 'zotero://select/library/items/ABCD1234',
  itemVersion: 12,
  tags: ['深度学习', '注意力'],
  syncedAt: '2026-11-27T16:00:00+08:00',
});

const note = renderNote(data());
assert.ok(note.startsWith('---\n'));
assert.ok(note.includes('title: Attention Is All You Need'));
assert.ok(note.includes('first_author: Vaswani, Ashish'));
assert.ok(note.includes('last_author: Uszkoreit, Jakob'));
assert.ok(note.includes('doi: 10.5555/3295222'));
assert.ok(note.includes('key: ABCD1234'));
assert.ok(note.includes('%% BEGIN zotero-meta %%'));
assert.ok(note.includes('%% BEGIN zotero-annotations %%'));
assert.ok(note.includes('## 我的笔记'));
assert.equal(readNoteItemKey(note), 'ABCD1234');

// user content + user frontmatter keys survive an update
const userNote = note.replace(
  '## 我的笔记\n',
  '## 我的笔记\n\n用户手写内容，不能被删。\n',
);
const d2 = { ...data(), title: 'New Title', itemVersion: 13, tags: [] };
const updated = updateNote(userNote, d2);
assert.ok(updated.includes('用户手写内容，不能被删。'));
assert.ok(updated.includes('title: New Title'));
assert.ok(updated.includes('itemVersion: 13'.replace('itemVersion', 'version')));
assert.ok(updated.includes('key: ABCD1234'));
// managed regions regenerated
assert.ok(updated.includes('**标题**：New Title'));
// updateNote is idempotent modulo the volatile synced_at line
const stripSynced = (s) => s.replace(/^(\s{2}synced_at:).*$/m, '$1');
assert.equal(stripSynced(updateNote(updated, { ...d2, syncedAt: 'x' })), stripSynced(updateNote(updated, { ...d2, syncedAt: 'y' })));

// user-added frontmatter keys are preserved verbatim
const withUserKey = userNote.replace(
  'tags:\n',
  'my_custom_key: keep me\nmy_nested:\n  - a\n  - b\ntags:\n',
);
const updated2 = updateNote(withUserKey, d2);
assert.ok(updated2.includes('my_custom_key: keep me'));
assert.ok(updated2.includes('my_nested:'));
assert.ok(updated2.includes('  - b'));

console.log('✅ all tests passed');
