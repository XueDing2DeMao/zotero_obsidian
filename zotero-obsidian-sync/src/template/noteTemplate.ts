/** Template v2: readable properties and invisible HTML tracking markers. */
import { Document, isMap, parseDocument } from 'yaml';

export const META_BEGIN = '%% BEGIN zotero-meta %%';
export const META_END = '%% END zotero-meta %%';
export const LEGACY_ANNOTATIONS_BEGIN = '%% BEGIN zotero-annotations %%';
export const LEGACY_ANNOTATIONS_END = '%% END zotero-annotations %%';
export const ANNOTATIONS_BEGIN = '<!-- zos:annotations:start -->';
export const ANNOTATIONS_END = '<!-- zos:annotations:end -->';

export interface NoteItemData {
  title: string;
  authors: string[];
  firstAuthor: string;
  lastAuthor: string;
  authorCount: number;
  doi: string;
  journal?: string;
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


function splitFrontmatter(content: string): { fm: string | null; body: string } {
  const match = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) {
    if (/^(?:\uFEFF)?---\r?\n/.test(content)) throw new Error('笔记属性区未闭合，已停止更新以保护原文。');
    return { fm: null, body: content };
  }
  return { fm: match[1], body: content.slice(match[0].length) };
}

export function noteIdentity(key: string): string {
  if (!/^[A-Z0-9]{8}$/.test(key)) throw new Error('无效的 Zotero 文献标识');
  return `<!-- zos:item:${key} -->`;
}

function properties(fm: string | null) {
  const doc = fm === null ? new Document({}) : parseDocument(fm);
  if (doc.errors.length || !isMap(doc.contents)) throw new Error('笔记属性 YAML 无法解析，已停止更新以保护自定义属性。');
  return doc;
}

function normalizeDOI(doi: string): string {
  const value = doi.trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
  return value ? `https://doi.org/${value}` : '';
}

function renderFrontmatter(d: NoteItemData, fm: string | null): string {
  const doc = properties(fm);
  doc.delete('zotero');
  for (const [key, value] of Object.entries({
    title: d.title, authors: d.authors, first_author: d.firstAuthor,
    last_author: d.lastAuthor, author_count: d.authorCount, doi: normalizeDOI(d.doi),
    journal: d.journal ?? '',
    分类: d.collectionPaths, tags: d.tags,
  })) doc.set(key, value);
  const existingClasses = doc.toJS()?.cssclasses;
  const classes = Array.isArray(existingClasses) ? existingClasses
    : typeof existingClasses === 'string' ? existingClasses.split(/[,\s]+/).filter(Boolean) : [];
  doc.set('cssclasses', [...new Set([...classes, 'zotero-literature'])]);
  return `---\n${doc.toString({ lineWidth: 0 }).trimEnd()}\n---`;
}

function region(body: string, begin: string, end: string): { start: number; finish: number } | null {
  const start = body.indexOf(begin);
  const finish = body.indexOf(end);
  if (start < 0 && finish < 0) return null;
  if (start < 0 || finish < start || body.indexOf(begin, start + begin.length) >= 0
    || body.indexOf(end, finish + end.length) >= 0) {
    throw new Error('笔记同步边界不完整或重复，已停止更新以保护手写内容。');
  }
  return { start, finish: finish + end.length };
}

/** Only the old explicitly managed metadata block is removed. */
function migrateBody(body: string, key: string): string {
  const meta = region(body, META_BEGIN, META_END);
  if (meta) body = body.slice(0, meta.start) + body.slice(meta.finish);
  const old = region(body, LEGACY_ANNOTATIONS_BEGIN, LEGACY_ANNOTATIONS_END);
  const current = region(body, ANNOTATIONS_BEGIN, ANNOTATIONS_END);
  if (old && current) throw new Error('笔记包含多套同步区，已停止更新以保护原文。');
  if (old) {
    let annotations = body.slice(old.start + LEGACY_ANNOTATIONS_BEGIN.length, old.finish - LEGACY_ANNOTATIONS_END.length);
    annotations = annotations.replace(/^<!-- (?:zotero-annotation: [A-Z0-9]{8}|由 zotero-obsidian-sync.*) -->\r?\n?/gm, '')
      .replace(/^颜色：#[0-9a-f]{6}\r?\n/gim, '');
    body = body.slice(0, old.start) + ANNOTATIONS_BEGIN + annotations + ANNOTATIONS_END + body.slice(old.finish);
  } else if (!current) {
    body += `\n\n${ANNOTATIONS_BEGIN}\n## 高亮与批注\n\n${ANNOTATIONS_END}\n`;
  }
  if (!/^<!-- zos:item:[A-Z0-9]{8} -->$/m.test(body)) body = `${noteIdentity(key)}\n` + body;
  // Collapse only whitespace at the document boundary, never inside user text.
  return body.replace(/^\r?\n/, '');
}

export function renderNote(d: NoteItemData): string {
  return `${renderFrontmatter(d, null)}\n\n${noteIdentity(d.itemKey)}\n\n## 我的笔记\n\n${ANNOTATIONS_BEGIN}\n## 高亮与批注\n\n${ANNOTATIONS_END}\n`;
}

export function updateNote(existing: string, d: NoteItemData): string {
  const { fm, body } = splitFrontmatter(existing);
  return `${renderFrontmatter(d, fm)}\n\n${migrateBody(body, d.itemKey).replace(/^\r?\n/, '')}`;
}

export function readNoteItemKey(existing: string): string | null {
  const identity = /^<!-- zos:item:([A-Z0-9]{8}) -->$/m.exec(existing);
  if (identity) return identity[1];
  try {
    const { fm } = splitFrontmatter(existing);
    if (fm === null) return null;
    const key = properties(fm).getIn(['zotero', 'key']);
    return typeof key === 'string' && /^[A-Z0-9]{8}$/.test(key) ? key : null;
  } catch { return null; }
}

export function needsTemplateMigration(content: string): boolean {
  return content.includes(META_BEGIN) || content.includes(LEGACY_ANNOTATIONS_BEGIN)
    || (!!readNoteItemKey(content) && !/^<!-- zos:item:[A-Z0-9]{8} -->$/m.test(content));
}
