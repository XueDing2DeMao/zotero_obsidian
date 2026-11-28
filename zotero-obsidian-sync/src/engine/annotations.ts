import { getAnnotationCategories } from '../annotationCategories';
import { AnnotationVision } from '../vision/annotationVision';
import { formatChemicalSubscripts } from '../vision/scriptLayout';
import { ANNOTATIONS_BEGIN, ANNOTATIONS_END } from '../template/noteTemplate';

function escapeHTML(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Keep user-supplied LaTeX outside HTML spans so Obsidian can render it. */
function commentMarkdown(value: string): string {
  return /\$|<\/?(?:sup|sub)>/.test(value)
    ? value.replace(/<!--[\s\S]*?-->/g, '').replace(/<(?!\/?(?:sup|sub)>)(?:\/?[A-Za-z][^>]*|![^>]*)>/g, escapeHTML)
    : escapeHTML(value).replace(/\r?\n/g, '<br />');
}

/** Keep math outside HTML and give MathJax the same translucent background as text. */
function highlightMarkdown(value: string, background: string): string {
  return value.split(/(\$\$[\s\S]*?\$\$|(?<!\\)\$[^$\n]+?(?<!\\)\$)/g)
    .map((part, index) => {
      if (index % 2) {
        const display = part.startsWith('$$');
        const delimiter = display ? '$$' : '$';
        const tex = part.slice(delimiter.length, -delimiter.length).trim();
        // Color is derived only from the validated annotation color, never from model text.
        // This is an export decoration: annotationText itself stays clean LaTeX.
        const colored = /^#[0-9a-f]{8}$/i.test(background)
          ? `\\bbox[0px,background-color:${background}]{${tex}${display ? '\n' : ''}}` : tex;
        return display ? `\n\n$$\n${colored}\n$$\n\n` : `$${colored}$`;
      }
      if (!part.trim()) return part;
      return `<span class="highlight" style="background-color: ${background}">${commentMarkdown(part)}</span>`;
    }).join('');
}

function citationLabel(item: any, page: string): string {
  const creators = item.getCreators?.() ?? [];
  const authors = creators.filter((c: any) => {
    const type = c.creatorType || (c.creatorTypeID != null ? Zotero.CreatorTypes?.getName?.(c.creatorTypeID) : undefined);
    return type === 'author';
  });
  // Untyped creators are accepted for older data, but editors/translators are not authors.
  const source = authors.length ? authors : creators.filter((c: any) => !c.creatorType && c.creatorTypeID == null);
  const names = source.map((c: any) => {
    const last = String(c.lastName || c.name || '').trim();
    const first = String(c.firstName || '').trim();
    return /\p{Script=Han}/u.test(last) && (!first || /^[\p{Script=Han}\s·]+$/u.test(first))
      ? (last + first).replace(/\s/g, '') : last || first;
  }).filter(Boolean);
  const author = names.length > 1 ? `${names[0]} et al.` : names[0] || String(item.getField?.('title') || '未知文献');
  const year = String(item.getField?.('date') ?? '').match(/\b\d{4}\b/)?.[0];
  return escapeHTML([author, year, page ? `p${page}` : ''].filter(Boolean).join(', '))
    .replace(/[\\`*_{}\[\]]/g, '\\$&').replace(/\r?\n/g, ' ');
}

/** Annotation creation time; never substitute the sync time. */
function annotationTime(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(raw)) return '';
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? raw.replace(' ', 'T') + 'Z' : raw);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Rebuild the managed block from live annotations, including removals. */
export async function updateAnnotations(content: string, item: any, vaultPath?: string, manualVision = false): Promise<string> {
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
    const vision = vaultPath ? new AnnotationVision(vaultPath, content, attachment, manualVision) : undefined;
    try {
      for (const a of annotations) {
        const category = categories[String(a.annotationColor ?? '').toLowerCase()] || '未分类';
        const isText = a.annotationType === 'text';
        if (!isText && !groups.has(category)) groups.set(category, []);
        const entry = isText ? textEntries : groups.get(category)!;
        const page = String(a.annotationPageLabel ?? '');
        let pageIndex = 0;
        try { pageIndex = JSON.parse(a.annotationPosition || '{}').pageIndex ?? 0; } catch { /* use first page */ }
        const uri = `zotero://open-pdf/library/items/${attachment.key}?page=${Number(pageIndex) + 1}&annotation=${a.key}`;
        const parts: string[] = [];
        const recognized = await vision?.enhance(a);
        const validColor = /^#[0-9a-f]{6}$/i.test(String(a.annotationColor ?? ''));
        const color = validColor ? String(a.annotationColor) : 'currentColor';
        if (isText) {
          const text = String(a.annotationComment ?? a.annotationText ?? '');
          if (text) parts.push(/\$|<\/?(?:sup|sub)>/.test(text) ? commentMarkdown(text)
            : `<span style="color: ${color}">${escapeHTML(text).replace(/\r?\n/g, '<br />')}</span>`);
        } else {
          if (recognized !== undefined && !/\$|<\/?(?:sup|sub)>/.test(String(a.annotationText || ''))) parts.push(recognized);
          else if (a.annotationText) {
            parts.push(highlightMarkdown(formatChemicalSubscripts(String(a.annotationText)), validColor ? color + '80' : 'transparent'));
          }
          if (a.annotationComment) parts.push(commentMarkdown(String(a.annotationComment)));
        }
        const tags = [...new Set<string>((a.getTags?.() ?? []).map((tag: any) => String(tag.tag ?? '').trim()).filter(Boolean))];
        if (tags.length) {
          parts.push(tags.map(tag => {
            // Preserve the original label if it cannot be an Obsidian hashtag.
            if (/^[\p{L}\p{N}_/-]+$/u.test(tag) && /[\p{L}_-]/u.test(tag) && !tag.startsWith('/') && !tag.endsWith('/') && !tag.includes('//')) return `#${tag}`;
            return `<a class="tag" href="obsidian://search?query=${encodeURIComponent(JSON.stringify(tag))}">#${escapeHTML(tag)}</a>`;
          }).join(' '));
        }
        parts.push(`([${citationLabel(item, page)}](${uri}))`);
        const time = annotationTime(a.dateAdded);
        if (time) parts.push(`<span style="font-size:12px; color: #bdbdbd">${time}</span>`);
        // An invisible separator prevents consecutive Markdown quotes merging into one frame.
        entry.push(parts.map(part => part.split('\n').map(line => `> ${line}`).join('\n')).join('\n>\n'), '', '<!-- zos:annotation -->', '');
      }
    } finally { vision?.close(); }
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
