/** Read existing Zotero Style ranks; never fetch external services or modify their cache. */
export type JournalRanks = Map<string, Record<string, unknown>>;
const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

export async function loadJournalRanks(): Promise<JournalRanks> {
  const ranks: JournalRanks = new Map();
  try {
    const file = PathUtils.join(Zotero.DataDirectory.dir, 'zoterostyle.json');
    if (!await IOUtils.exists(file)) return ranks;
    const data: unknown = JSON.parse(await IOUtils.readUTF8(file));
    if (!record(data)) return ranks;
    for (const [journal, value] of Object.entries(data)) {
      if (record(value) && record(value.rank)) ranks.set(normalize(journal), value.rank);
    }
  } catch (error) {
    // Unavailable metrics must not prevent literature or annotation synchronization.
    Zotero.debug?.('Obsidian Sync: journal metrics cache unavailable; using item Extra fields.');
  }
  return ranks;
}

function impact(value: unknown): string {
  const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  return /^\d+(?:\.\d+)?$/.test(text) ? text : '';
}
function quartile(value: unknown): string {
  const text = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^Q[1-4]$/.test(text) ? text : '';
}

export function journalLabel(item: any, ranks: JournalRanks = new Map()): string {
  const journal = String(item.getField('publicationTitle') || '').trim();
  if (!journal) return '';
  const rank = ranks.get(normalize(journal));
  const extra = new Map<string, string>();
  for (const line of String(item.getField('extra') || '').split(/\r?\n/)) {
    const match = /^\s*([^:：]+)\s*[:：]\s*(.*?)\s*$/.exec(line);
    if (match) extra.set(normalize(match[1]), match[2]);
  }
  const first = (keys: string[], parse: (value: unknown) => string) => keys.map(key => parse(extra.get(normalize(key)))).find(Boolean) || '';
  const factor = impact(rank?.sciif) || first(['影响因子', 'IF', 'Impact Factor', 'sciif'], impact);
  const sci = quartile(rank?.sci) || first(['SCI分区', 'SCI分级', 'SCI', 'sci'], quartile);
  const ssci = quartile(rank?.ssci);
  // Green Frog's JCR field may describe SCI or SSCI, so do not relabel it as SCI.
  const jcr = first(['JCR分区', 'JCR Quartile', 'JCR'], quartile);
  return [journal, factor ? `IF ${factor}` : '', sci ? `SCI ${sci}` : ssci ? `SSCI ${ssci}` : jcr ? `JCR ${jcr}` : ''].filter(Boolean).join(' · ');
}
