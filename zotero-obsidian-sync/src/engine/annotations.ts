import { getAnnotationCategories } from '../annotationCategories';
import { ANNOTATIONS_BEGIN, ANNOTATIONS_END } from '../template/noteTemplate';

function escapeHTML(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Rebuild the managed block from live annotations, including removals. */
export async function updateAnnotations(content: string, item: any): Promise<string> {
  const lines = [ANNOTATIONS_BEGIN, '## 高亮与批注', ''];
  const categories = getAnnotationCategories();
  const groups = new Map<string, string[]>();
  const textEntries: string[] = [];
  const attachments = await Zotero.Items.getAsync(item.getAttachments?.() ?? []);
  for (const attachment of attachments as any[]) {
    if (attachment.deleted || !attachment.isFileAttachment?.()) continue;
    const annotations = [...attachment.getAnnotations()]
      .filter((a: any) => !a.deleted)
      .sort((a: any, b: any) => String(a.annotationSortIndex ?? '').localeCompare(String(b.annotationSortIndex ?? '')));
    for (const a of annotations) {
      const category = categories[String(a.annotationColor ?? '').toLowerCase()] || '未分类';
      const isText = a.annotationType === 'text';
      if (!isText && !groups.has(category)) groups.set(category, []);
      const entry = isText ? textEntries : groups.get(category)!;
      const page = String(a.annotationPageLabel ?? '');
      let pageIndex = 0;
      try { pageIndex = JSON.parse(a.annotationPosition || '{}').pageIndex ?? 0; } catch { /* use first page */ }
      const uri = `zotero://open-pdf/library/items/${attachment.key}?page=${Number(pageIndex) + 1}&annotation=${a.key}`;
      if (isText) entry.push(`### ${page ? `第 ${page} 页` : '文字注释'}`);
      const validColor = /^#[0-9a-f]{6}$/i.test(String(a.annotationColor ?? ''));
      const color = validColor ? String(a.annotationColor) : 'currentColor';
      if (isText) {
        // Zotero stores free-text annotation content in annotationComment.
        const text = String(a.annotationComment ?? a.annotationText ?? '');
        entry.push('', `<div style="border-left: 4px solid ${color}; padding: 0.5em 0.75em; color: ${color};">${escapeHTML(text).replace(/\r?\n/g, '<br />')}</div>`, '');
      } else {
        if (a.annotationText) {
          const text = escapeHTML(String(a.annotationText)).replace(/\r?\n/g, '<br />');
          entry.push('', `<div style="border-left: 4px solid ${color}; padding: 0.5em 0.75em;"><mark style="background-color: ${validColor ? color : 'transparent'}; color: ${validColor ? '#111111' : 'inherit'};">${text}</mark></div>`);
        }
        if (a.annotationComment) {
          const comment = escapeHTML(String(a.annotationComment)).replace(/\r?\n/g, '<br />');
          entry.push('', `<div style="border-left: 4px solid ${color}; padding: 0.5em 0.75em;">评论：${comment}</div>`);
        }
      }
      const tags = [...new Set<string>((a.getTags?.() ?? []).map((tag: any) => String(tag.tag ?? '').trim()).filter(Boolean))];
      if (tags.length) {
        entry.push('', '**标签**： ' + tags.map(tag => {
          // Preserve the original label if it cannot be an Obsidian hashtag.
          if (/^[\p{L}\p{N}_/-]+$/u.test(tag) && /[\p{L}_-]/u.test(tag) && !tag.startsWith('/') && !tag.endsWith('/') && !tag.includes('//')) return `#${tag}`;
          return `<a class="tag" href="obsidian://search?query=${encodeURIComponent(JSON.stringify(tag))}">#${escapeHTML(tag)}</a>`;
        }).join(' · '));
      }
      entry.push('', `[${page ? `第 ${page} 页 · ` : ''}在 Zotero 中查看](${uri})`, '');
    }
  }
  for (const [category, entries] of groups) {
    lines.push(`### ${category.replace(/[\\`*_{}\[\]<>#|]/g, '\\$&')}`, '', ...entries);
  }
  if (textEntries.length) lines.push('## 添加文本', '', ...textEntries);
  lines.push(ANNOTATIONS_END);
  const begin = content.indexOf(ANNOTATIONS_BEGIN);
  const end = content.indexOf(ANNOTATIONS_END, begin);
  if (begin < 0 || end < 0) throw new Error('缺少注释受管区标记');
  return content.slice(0, begin) + lines.join('\n') + content.slice(end + ANNOTATIONS_END.length);
}
