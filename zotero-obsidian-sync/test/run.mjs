import { parse } from 'yaml';
import assert from 'node:assert/strict';

// The pure modules are TS; run them through a tiny esbuild transform first.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Zotero 11 rejects installation when any of these manifest fields is absent.
const manifest = JSON.parse(readFileSync(new URL('../build/manifest.json', import.meta.url), 'utf8'));
for (const field of ['id', 'update_url', 'strict_max_version']) {
  assert.ok(manifest.applications?.zotero?.[field], `Missing applications.zotero.${field}`);
}
assert.equal(new URL(manifest.applications.zotero.update_url).protocol, 'https:');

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

const { sanitizeTitle, joinVaultPath, yamlString, literatureFilename } = await import(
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
assert.ok(note.includes('doi: https://doi.org/10.5555/3295222'));
assert.ok(note.includes('<!-- zos:item:ABCD1234 -->'));
assert.ok(!note.includes('文献信息'));
assert.ok(!note.includes('zotero:'));
assert.ok(note.includes('分类:'));
assert.ok(note.includes('<!-- zos:annotations:start -->'));
assert.ok(!note.includes('%%'));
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
assert.ok(!updated.includes('version:'));
assert.equal(readNoteItemKey(updated), 'ABCD1234');
// managed regions regenerated
assert.ok(!updated.includes('**标题**'));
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

const custom = parse(updated2.split('---')[1]);
assert.equal(custom.my_custom_key, 'keep me');
assert.deepEqual(custom.my_nested, ['a', 'b']);
const legacy = `---
title: Old title
authors: [Old author]
doi: 10.5555/3295222
zotero:
  key: ABCD1234
  collections: [old]
tags: [old]
阅读进度: 精读中
custom_nested:
  details: |
    Custom multiline value
cssclasses: [my-existing-class]
---

Before metadata: KEEP
%% BEGIN zotero-meta %%
> [!info] 文献信息
> **标题**：Old title
%% END zotero-meta %%

## 我的笔记

Original handwritten text

- [ ] Keep checklist
%% BEGIN zotero-annotations %%
## 高亮与批注
Old annotation
%% END zotero-annotations %%

## My extra section
Keep tail verbatim
`;
const migrated = updateNote(legacy, data());
const props = parse(migrated.split('---')[1]);
assert.equal(props.zotero, undefined);
assert.equal(props.阅读进度, '精读中');
assert.equal(props.custom_nested.details, 'Custom multiline value\n');
assert.deepEqual(props.cssclasses, ['my-existing-class', 'zotero-literature']);
assert.deepEqual(props.分类, data().collectionPaths);
assert.equal(props.doi, 'https://doi.org/10.5555/3295222');
assert.ok(migrated.includes('Original handwritten text\n\n- [ ] Keep checklist'));
assert.ok(migrated.includes('Before metadata: KEEP'));
assert.ok(migrated.endsWith('Keep tail verbatim\n'));
assert.ok(!migrated.includes('%%'));
assert.ok(!migrated.includes('文献信息'));
assert.equal(readNoteItemKey(migrated), 'ABCD1234');
assert.equal(updateNote(migrated, data()), migrated);
assert.ok(updateNote(legacy.replace(/\n/g, '\r\n'), data()).includes('Keep tail verbatim\r\n'));
assert.throws(() => updateNote(legacy.replace('%% END zotero-annotations %%', ''), data()), /同步边界/);
assert.throws(() => updateNote(legacy.replace('title: Old title', 'title: [invalid'), data()), /YAML/);
console.log('✅ template migration, custom YAML and handwritten content tests passed');

assert.equal(literatureFilename('2024-05-01', {lastName:'Zhang',firstName:'Wei'}, 'Spatial immune atlas of human cancers'), '2024_Zhang_Spatial immune atlas of human cancers');
assert.equal(literatureFilename('2023', {lastName:'王',firstName:'小明'}, '肿瘤/免疫:机制'), '2023_王小明_肿瘤 免疫 机制');
assert.equal(literatureFilename('', null, 'Title'), '未知年份_未知作者_Title');
assert.equal(literatureFilename('2024', {lastName:'Zhang'}, 'x'.repeat(130)), '2024_Zhang_' + 'x'.repeat(130));
assert.ok(Buffer.byteLength(literatureFilename('2024', {lastName:'王小明'}, '免疫'.repeat(300))) <= 180);
assert.ok(renderNote({...data(), journal:'Nature'}).includes('journal: Nature'));
console.log('✅ filename metadata, Chinese authors, full titles, byte limits and journal property passed');
