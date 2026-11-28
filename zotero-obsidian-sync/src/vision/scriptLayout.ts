/** Evidence from the PDF text layer; never infer a subscript from a chemical name alone. */
export interface ScriptHint {
  plain: string;
  latex: string;
  kind: 'sub' | 'sup';
  count: number;
  repair: boolean;
}

export function scriptHints(items: any[], rects: number[][]): ScriptHint[] {
  const runs = items.filter(i => typeof i.str === 'string' && i.str.trim()
    && Array.isArray(i.transform) && i.transform.length === 6
    && i.transform.every(Number.isFinite) && Number.isFinite(i.width)
    && i.transform[0] > 0 && i.transform[3] > 0
    && Math.abs(i.transform[1]) < 0.01 && Math.abs(i.transform[2]) < 0.01)
    .map(i => ({ text: i.str as string, x: i.transform[4] as number,
      y: i.transform[5] as number, size: i.transform[3] as number, width: i.width as number }));
  const inside = (x: number, y: number) => rects.some(r => x >= r[0] - 1 && x <= r[2] + 1 && y >= r[1] - 1 && y <= r[3] + 1);
  const found: ScriptHint[] = [];
  for (const small of runs) {
    if (!/^[0-9a-zA-Zα-ωΑ-Ω+-]{1,6}$/.test(small.text) || !inside(small.x + small.width / 2, small.y)) continue;
    const candidates = runs.filter(base => {
      const gap = small.x - base.x - base.width;
      const shift = small.y - base.y;
      return base !== small && small.size < base.size * 0.86 && small.size > base.size * 0.4
        && Math.abs(shift) > base.size * 0.08 && Math.abs(shift) < base.size * 0.7
        && gap >= -base.size * 0.15 && gap < base.size * 0.45
        && inside(base.x + base.width - 1, base.y);
    }).sort((a, b) => Math.abs(small.x - a.x - a.width) - Math.abs(small.x - b.x - b.width));
    const base = candidates[0];
    if (!base) continue;
    const prefix = /([A-Za-zα-ωΑ-Ω]+)$/.exec(base.text)?.[1];
    // Long prose words and trailing whitespace are not mathematical bases.
    if (!prefix || prefix.length > 3) continue;
    const next = runs.filter(r => r !== small && r !== base && r.x >= small.x + small.width - base.size * 0.1
      && r.x - small.x - small.width < base.size * 0.45 && Math.abs(r.y - base.y) < base.size * 0.08)
      .sort((a, b) => a.x - b.x)[0];
    const suffixMatch = next && inside(next.x + 1, next.y) ? /^([A-Za-zα-ωΑ-Ω]+)(?=\s|[.,;:)]|$)/.exec(next.text)?.[1] : '';
    const suffix = suffixMatch && suffixMatch.length <= 3 ? suffixMatch : '';
    const kind = small.y < base.y ? 'sub' : 'sup';
    found.push({ plain: prefix + small.text + suffix,
      latex: `${prefix}${kind === 'sub' ? '_' : '^'}{${small.text}}${suffix}`, kind, count: 1, repair: kind === 'sub' });
  }
  // Conflicting typography for the same token cannot be safely repaired globally.
  const selectedText = runs.filter(r => rects.some(b => r.x < b[2] && r.x + r.width > b[0]
    && r.y >= b[1] - 1 && r.y <= b[3] + 1)).map(r => r.text).join('');
  const grouped = new Map<string, ScriptHint>();
  for (const hint of found) {
    const previous = grouped.get(hint.plain);
    if (previous) {
      previous.count++;
      if (previous.latex !== hint.latex) previous.repair = false;
    } else grouped.set(hint.plain, { ...hint });
  }
  for (const hint of grouped.values()) {
    if (selectedText.split(hint.plain).length - 1 !== hint.count) hint.repair = false;
  }
  return [...grouped.values()].slice(0, 64);
}

// Skip existing math, literal code, HTML tags and link targets when repairing prose.
const protectedMarkup = new RegExp('(' + [
  /```[\s\S]*?```|~~~[\s\S]*?~~~|``[^`]*``|`[^`\n]*`/,
  /\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$\\\n])+?\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/,
  /<su[bp]>[\s\S]*?<\/su[bp]>|<[A-Za-z/!][^<>\n]*>/,
  /\[\[[^\]\n]*\]\]|\]\([^\n)]*\)|\b(?:https?|file|obsidian|zotero):\/\/[^\s<>]+/,
].map(pattern => pattern.source).join('|') + ')', 'g');

// An explicit braced count supplies its own evidence, unlike an ordinary digit in LiC12.
const chemicalSubscript = /(?<![A-Za-z0-9_\\/])(?:[A-Z][a-z]?)+(?:\\?_\\?\{\d+\\?\}(?:[A-Z][a-z]?)*)+(?![A-Za-z0-9_^\\])/g;

export function formatChemicalSubscripts(markdown: string): string {
  if (!/_\\?\{\d/.test(markdown)) return markdown;
  return markdown.split(protectedMarkup).map((part, index) => {
    if (index % 2) return part;
    return part.replace(chemicalSubscript, formula => {
      const tex = formula.replace(/\\([_{}])/g, '$1');
      return `$\\mathrm{${tex}}$`;
    });
  }).join('');
}

/** Repair flattened output only for unambiguous, geometrically verified subscripts. */
export function restoreVerifiedScripts(markdown: string, hints: ScriptHint[]): string {
  for (const hint of hints) {
    if (!hint.repair || hint.kind !== 'sub') continue;
    const escaped = hint.plain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const token = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'gu');
    // Existing mathematics/HTML scripts are preserved; an exactly flattened math
    // atom ($M6C$) is the one safe exception. Never nest dollar delimiters.
    markdown = markdown.split(protectedMarkup)
      .map((part, index) => {
        if (index % 2 === 0) return part.replace(token, () => `$${hint.latex}$`);
        if (part === `$${hint.plain}$`) return `$${hint.latex}$`;
        return part;
      }).join('');
  }
  return markdown;
}
