export function escapeHTML(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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

export function pdfCitation(item: ZoteroItem, attachmentKey: string, index: number, label: string, annotationKey?: string): string {
  const uri = `zotero://open-pdf/library/items/${attachmentKey}?page=${index + 1}`;
  return `([${citationLabel(item, label)}](${uri}${annotationKey ? '&annotation=' + annotationKey : ''}))`;
}

export function publicationPages(item?: ZoteroItem): [number, number] | null {
  const pages = String(item?.getField?.('pages') || '').trim().match(/^(\d{1,7})\s*[-–—]\s*(\d{1,7})$/);
  return pages && Number(pages[1]) > 0 && Number(pages[2]) >= Number(pages[1])
    ? [Number(pages[1]), Number(pages[2])] : null;
}
