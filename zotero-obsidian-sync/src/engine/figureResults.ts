import { pdfCitation, publicationPages } from './pdfCitation';
import { scanFigures, type ScanProgress } from '../vision/captureAnnotation';
import { ANNOTATIONS_BEGIN, ANNOTATIONS_END } from '../template/noteTemplate';
import { imageEmbed, imageFile, noteStem, storedStem, isPng, placeImage, type ImageImportContext } from './annotationImages';

export interface Figure {
  id: string;
  tag: string;
  comment: string;
  pageIndex: number;
  pageLabel: string;
}
export interface FigureChoice extends Figure {
  thumbnail?: string;
  savedPreview?: () => Promise<Uint8Array>;
  saved: boolean;
  available: boolean;
}
export type PickedFigure = { figureID: string; include: false } | {
  figureID: string;
  include: true;
  snapshot: Figure & { attachmentKey: string; png: Uint8Array };
};

export interface FigureBatch {
  figures: (PickedFigure & { attachmentKey: string })[];
}
export interface FigureGroup {
  key: string;
  title: string;
  choices: FigureChoice[];
  warning: string;
  render?: (ids: string[], signal: AbortSignal, progress: (count: number) => void) => Promise<Uint8Array[]>;
}

interface SavedFigure extends Figure {
  attachmentKey: string;
  slot: number;
  stem?: string;
}

const attachmentKeyPattern = /^[A-Z0-9]{8}$/;
const resultIDPattern = /^[a-z0-9-]{1,64}$/;
const MAX_PNG = 64 * 1024 * 1024;
const assetID = (key: string, id: string) => key + '/figure-' + id;
const validPage = (page: unknown): page is number => typeof page === 'number' && Number.isSafeInteger(page) && page >= 0;

// Previous versions identified uncaptioned rasters by page and bounding box.
function hasCaption(figure: Figure): boolean {
  return typeof figure.comment === 'string' && !!figure.comment.trim() && !/^p\d+-img-/.test(figure.id);
}

export async function readFigurePng(path: string): Promise<Uint8Array> {
  if (!await IOUtils.exists(path)) throw new Error('找不到插图 PNG，请重新解析或恢复图片文件');
  if ((await IOUtils.stat(path)).size > MAX_PNG) throw new Error('插图 PNG 超过 64 MB');
  const bytes = await IOUtils.read(path, { maxBytes: MAX_PNG + 1 });
  if (bytes.length > MAX_PNG || !isPng(bytes)) throw new Error('插图 PNG 无效，请重新解析');
  return bytes;
}

function savedFigures(note: string): Map<string, SavedFigure> {
  const entries = new Map<string, SavedFigure>();
  const start = note.indexOf(ANNOTATIONS_BEGIN), end = note.indexOf(ANNOTATIONS_END, start);
  if (start < 0 || end < 0) return entries;
  const markers = /^<!-- zos:figure:([A-Z0-9]{8}):([a-z0-9-]{1,64}):(\d{1,8}):([^\s:]+)(?::([^\s:]+))? -->\r?$/gm;
  for (const [, attachmentKey, id, slot, data, encodedStem] of note.slice(start, end).matchAll(markers)) {
    const [tag, comment, pageIndex, pageLabel] = JSON.parse(decodeURIComponent(data));
    if (![tag, comment, pageLabel].every(v => typeof v === 'string') || !validPage(pageIndex)) {
      throw new Error('笔记中的插图记录无效');
    }
    entries.set(assetID(attachmentKey, id), { attachmentKey, id, slot: Number(slot), stem: storedStem(encodedStem), tag, comment: encodedStem ? comment : savedCaption(comment), pageIndex, pageLabel });
  }
  return entries;
}

export async function figureChoices(pdf: ZoteroItem, note: string, notePath: string | undefined,
  signal: AbortSignal, progress: ScanProgress): Promise<FigureGroup> {
  const choices = new Map<string, FigureChoice>();
  for (const saved of savedFigures(note).values()) {
    if (saved.attachmentKey !== pdf.key || !notePath || !hasCaption(saved)) continue;
    const path = imageFile(notePath, assetID(pdf.key, saved.id), saved.slot, saved.stem);
    choices.set(saved.id, { ...saved, saved: true, available: false, savedPreview: () => readFigurePng(path) });
  }
  let warning = '';
  let render: FigureGroup['render'];
  try {
    const scan = await scanFigures(pdf, signal, progress);
    render = scan.render;
    for (const f of scan.figures) {
      choices.set(f.id, { ...f, saved: choices.has(f.id), available: true });
    }
  } catch (error) {
    if (signal.aborted) throw error;
    warning = error instanceof Error ? error.message : String(error);
  }
  const sorted = [...choices.values()].sort((a, b) => a.pageIndex - b.pageIndex || a.tag.localeCompare(b.tag, undefined, { numeric: true }));
  return { key: pdf.key, title: String(pdf.getField('title') || 'PDF'), choices: sorted, warning, render };
}

function captionMarkdown(text: string): string {
  return text.trim().replace(/\s+/g, ' ')
    .replace(/([\\`*_\[\]<>~$^|])/g, '\\$1')
    .replace(/&(?=(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);)/gi, '\\&')
    .replace(/^(#{1,6}|[-+]|\d+[.)])(?=\s)/, token => token.replace(/.$/, '\\$&'));
}

// Older snapshots flattened line breaks into spaces. Repair a split compound
// only if its intact spelling also appears in the same caption.
function savedCaption(text: string): string {
  const compounds = new Set(text.toLowerCase().match(/[\p{L}\p{N}]+(?:[-‐‑][\p{L}\p{N}]+)+/gu));
  return text.replace(/([\p{L}\p{N}]+[-‐‑]) +(\p{Ll}[\p{L}\p{N}]*)/gu, (original, left, right) => {
    const joined = left + right;
    return compounds.has(joined.toLowerCase()) ? joined : original;
  });
}

function savedPageLabel(figure: Figure, pdf: ZoteroItem | undefined, range: [number, number] | null): string {
  const physical = String(figure.pageIndex + 1);
  if (figure.pageLabel !== physical) return figure.pageLabel;
  // Older snapshots used physical pages when the PDF lacked a page-label tree.
  // A same-page Zotero annotation has an explicit label. For other pages,
  // require annotations on this PDF that corroborate the publication range.
  const labels: string[] = [];
  const offsets = new Set<number>();
  for (const annotation of pdf?.getAnnotations?.() ?? []) {
    const label = annotation.annotationPageLabel;
    if (annotation.deleted || !label) continue;
    let index: number;
    try { index = JSON.parse(annotation.annotationPosition || '{}').pageIndex; } catch { continue; }
    if (!validPage(index)) continue;
    if (index === figure.pageIndex) labels.push(label);
    if (/^[1-9]\d*$/.test(label)) offsets.add(Number(label) - index);
    else offsets.add(NaN);
  }
  if (labels.length) return labels.every(label => label === labels[0]) ? labels[0] : physical;
  if (range && offsets.size === 1 && offsets.has(range[0]) && range[0] + figure.pageIndex <= range[1]) {
    return String(range[0] + figure.pageIndex);
  }
  return physical;
}

export async function renderFigureImports(note: string, context: ImageImportContext, attachments: ZoteroItem[], item: ZoteroItem): Promise<string[]> {
  const entries = savedFigures(note);
  const stem = noteStem(context.notePath);
  const sourceNote = context.previousNotePath ?? context.notePath;
  const changes = context.change && 'figures' in context.change ? context.change.figures : [];
  const updated = new Set<string>();
  // Validate the complete selection against the parent's current PDFs before writing any PNG.
  for (const change of changes) {
    if (!attachmentKeyPattern.test(change.attachmentKey) || !resultIDPattern.test(change.figureID)) throw new Error('插图标识无效');
    if (!change.include) continue;
    const f = change.snapshot;
    if (!attachments.some(pdf => pdf.key === change.attachmentKey && !pdf.deleted && pdf.isPDFAttachment?.())
      || !f || !hasCaption(f) || f.attachmentKey !== change.attachmentKey || f.id !== change.figureID || !validPage(f.pageIndex)
      || ![f.tag, f.comment, f.pageLabel].every(v => typeof v === 'string') || !f.png || !isPng(f.png)) {
      throw new Error('所选插图无效，请重新打开插图列表');
    }
  }
  for (const change of changes) {
    const id = assetID(change.attachmentKey, change.figureID);
    if (!change.include) {
      entries.delete(id);
      continue;
    }
    const f = change.snapshot;
    const previous = entries.get(id);
    // Reuse identical PNGs. Leave an existing embed intact until the entire note is committed.
    const slot = await placeImage(context.notePath, id, previous?.slot ?? 0, f.png, false);
    entries.set(id, { attachmentKey: f.attachmentKey, id: f.id, tag: f.tag, comment: f.comment, pageIndex: f.pageIndex, pageLabel: f.pageLabel, slot, stem });
    updated.add(id);
  }
  if (!entries.size) return [];
  const lines = ['## 文献插图', ''];
  const range = publicationPages(item);
  for (const [id, f] of entries) {
    const source = imageFile(sourceNote, id, f.slot, f.stem);
    const destination = imageFile(context.notePath, id, f.slot, stem);
    if (source !== destination && !updated.has(id)) {
      f.slot = await placeImage(context.notePath, id, f.slot, await readFigurePng(source), false);
    }
    f.pageLabel = savedPageLabel(f, attachments.find(pdf => pdf.key === f.attachmentKey), range);
    const meta = encodeURIComponent(JSON.stringify([f.tag, f.comment, f.pageIndex, f.pageLabel]));
    const citation = pdfCitation(item, f.attachmentKey, f.pageIndex, f.pageLabel);
    lines.push(`<!-- zos:figure:${f.attachmentKey}:${f.id}:${f.slot}:${meta}:${encodeURIComponent(stem)} -->`, '',
      imageEmbed(id, f.slot, stem), '', captionMarkdown(f.comment || f.tag) + citation, '');
  }
  return lines;
}
