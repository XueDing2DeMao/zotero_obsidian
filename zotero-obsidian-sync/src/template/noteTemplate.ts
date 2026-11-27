/**
 * Note rendering — pure functions, no Zotero dependencies (unit-testable).
 *
 * Layout contract (design doc §4.2):
 *   ---
 *   <frontmatter: plugin-owned keys merged with user keys>
 *   ---
 *   %% BEGIN zotero-meta %%
 *   <regenerated wholesale on every sync>
 *   %% END zotero-meta %%
 *
 *   ## 我的笔记
 *   <user area — never touched>
 *
 *   %% BEGIN zotero-annotations %%
 *   <managed by annotation sync — untouched by item sync>
 *   %% END zotero-annotations %%
 */

import { yamlString, yamlValue } from '../paths';

export const META_BEGIN = '%% BEGIN zotero-meta %%';
export const META_END = '%% END zotero-meta %%';
export const ANNOTATIONS_BEGIN = '%% BEGIN zotero-annotations %%';
export const ANNOTATIONS_END = '%% END zotero-annotations %%';

export interface NoteItemData {
  title: string;
  authors: string[];
  firstAuthor: string;
  lastAuthor: string;
  authorCount: number;
  doi: string;
  itemType: string;
  libraryName: string;
  itemKey: string;
  collectionPaths: string[];
  primaryCollectionPath: string | null;
  selectURI: string;
  itemVersion: number;
  tags: string[];
  syncedAt: string;
}

const FRONTMATTER_PLUGIN_KEYS = new Set([
  'title',
  'authors',
  'first_author',
  'last_author',
  'author_count',
  'doi',
  'zotero',
  'tags',
]);

function renderMetaBlock(d: NoteItemData): string {
  const doiLine = d.doi
    ? `- **DOI**：[${d.doi}](https://doi.org/${d.doi})`
    : `- **DOI**：无`;
  const collectionLine =
    d.collectionPaths.length > 0 ? d.collectionPaths.join(' / ') : '未分类';
  return [
    META_BEGIN,
    '> [!info] 文献信息',
    `> - **标题**：${d.title}`,
    `> - **第一作者**：${d.firstAuthor || '无'}`,
    `> - **最后作者**：${d.lastAuthor || '无'}`,
    `> ${doiLine}`,
    `> - **分类**：${collectionLine}`,
    `> - [在 Zotero 中打开](${d.selectURI})`,
    META_END,
  ].join('\n');
}

function renderFrontmatter(d: NoteItemData): string {
  const lines: string[] = ['---'];
  lines.push(`title: ${yamlValue(d.title)}`);
  if (d.authors.length > 0) {
    lines.push('authors:');
    for (const a of d.authors) lines.push(`  - ${yamlString(a)}`);
  } else {
    lines.push('authors: []');
  }
  lines.push(`first_author: ${yamlValue(d.firstAuthor)}`);
  lines.push(`last_author: ${yamlValue(d.lastAuthor)}`);
  lines.push(`author_count: ${d.authorCount}`);
  lines.push(`doi: ${yamlValue(d.doi)}`);
  lines.push('zotero:');
  lines.push(`  key: ${yamlValue(d.itemKey)}`);
  lines.push(`  library: ${yamlValue(d.libraryName)}`);
  lines.push(`  item_type: ${yamlValue(d.itemType)}`);
  lines.push('  collections:');
  if (d.collectionPaths.length > 0) {
    for (const c of d.collectionPaths) lines.push(`    - ${yamlString(c)}`);
  }
  lines.push(`  select_uri: ${yamlValue(d.selectURI)}`);
  lines.push(`  version: ${d.itemVersion}`);
  lines.push(`  synced_at: ${yamlValue(d.syncedAt)}`);
  lines.push('tags:');
  if (d.tags.length > 0) {
    for (const t of d.tags) lines.push(`  - ${yamlString(t)}`);
  }
  lines.push('---');
  return lines.join('\n');
}

/** Fresh note for a newly imported item. */
export function renderNote(d: NoteItemData): string {
  return [
    renderFrontmatter(d),
    '',
    renderMetaBlock(d),
    '',
    '## 我的笔记',
    '',
    ANNOTATIONS_BEGIN,
    '## 高亮与批注',
    '<!-- 由 zotero-obsidian-sync 维护，请勿手改；误删整块会触发重建 -->',
    ANNOTATIONS_END,
    '',
  ].join('\n');
}

function splitFrontmatter(content: string): {
  fm: string | null;
  body: string;
} {
  if (!content.startsWith('---\n')) return { fm: null, body: content };
  const idx = content.indexOf('\n---', 4);
  if (idx === -1) return { fm: null, body: content };
  // find end of the closing '---' line
  let end = idx + 4; // after '\n---'
  if (content[end] === '\n') end += 1;
  else if (content.startsWith('\r\n---', idx) || content[end] === '\r') end += 1;
  return {
    fm: content.slice(4, idx),
    body: content.slice(end),
  };
}

/**
 * Parse top-level keys of the *old* frontmatter and keep any block whose key
 * the plugin does not own (preserves user-added properties verbatim,
 * including their nested lines).
 */
function keepUserFrontmatterKeys(oldFm: string): string[] {
  const kept: string[] = [];
  let current: { key: string; lines: string[] } | null = null;
  for (const rawLine of oldFm.split('\n')) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(rawLine);
    if (m) {
      if (current && !FRONTMATTER_PLUGIN_KEYS.has(current.key)) {
        kept.push(...current.lines);
      }
      current = { key: m[1], lines: [rawLine] };
    } else if (current) {
      current.lines.push(rawLine);
    }
  }
  if (current && !FRONTMATTER_PLUGIN_KEYS.has(current.key)) {
    kept.push(...current.lines);
  }
  return kept;
}

function replaceRegion(
  content: string,
  beginMarker: string,
  endMarker: string,
  replacement: string,
): { content: string; found: boolean } {
  const begin = content.indexOf(beginMarker);
  if (begin === -1) return { content, found: false };
  const end = content.indexOf(endMarker, begin);
  if (end === -1) return { content, found: false };
  const tail = content.slice(end + endMarker.length);
  return {
    content: content.slice(0, begin) + replacement + tail,
    found: true,
  };
}

function ensureAnnotationsRegion(body: string): string {
  if (body.includes(ANNOTATIONS_BEGIN) && body.includes(ANNOTATIONS_END)) {
    return body;
  }
  const region = [
    ANNOTATIONS_BEGIN,
    '## 高亮与批注',
    '<!-- 由 zotero-obsidian-sync 维护，请勿手改；误删整块会触发重建 -->',
    ANNOTATIONS_END,
    '',
  ].join('\n');
  return `${body.replace(/\s*$/, '')}\n\n${region}`;
}

/**
 * Update an existing note:
 *  - regenerate plugin-owned frontmatter keys, keep user keys verbatim;
 *  - replace the zotero-meta managed region wholesale;
 *  - leave the user area and the annotations region untouched.
 */
export function updateNote(existing: string, d: NoteItemData): string {
  const { fm, body } = splitFrontmatter(existing);
  const userKeys = fm ? keepUserFrontmatterKeys(fm) : [];
  const newFm = renderFrontmatter(d);
  const mergedFm =
    userKeys.length > 0 ? `${newFm}\n${userKeys.join('\n')}` : newFm;

  let nextBody = body.replace(/^\r?\n/, '');
  const metaReplaced = replaceRegion(nextBody, META_BEGIN, META_END, renderMetaBlock(d));
  nextBody = metaReplaced.content;
  if (!metaReplaced.found) {
    // insert after frontmatter, before user content
    nextBody = `${renderMetaBlock(d)}\n\n${nextBody}`;
  }
  nextBody = ensureAnnotationsRegion(nextBody);
  return `${mergedFm}\n\n${nextBody}`;
}

/** Read the zotero key recorded in a note's frontmatter (or null). */
export function readNoteItemKey(existing: string): string | null {
  const { fm } = splitFrontmatter(existing);
  if (!fm) return null;
  const m = /^\s{2,4}key:\s*"?([A-Z0-9]{8})"?$/m.exec(fm);
  return m ? m[1] : null;
}
