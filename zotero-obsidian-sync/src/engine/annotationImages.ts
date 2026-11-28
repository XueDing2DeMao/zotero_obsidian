import type { FigureBatch } from './figureResults';
import { ANNOTATIONS_BEGIN, ANNOTATIONS_END } from '../template/noteTemplate';
import { absPath, ensureDir } from '../vault/fs';
import { captureAnnotationImages } from '../vision/captureAnnotation';
import { fingerprint } from '../vision/annotationVision';
import { annotationRegions } from '../vision/pdfRegion';

export type ImageImportChange = { attachmentKey: string; annotationKey: string; include: boolean } | FigureBatch;

export interface ImageImportContext {
  notePath: string; // Absolute path after filename collisions have been resolved
  previousNotePath?: string;
  change?: ImageImportChange;
}

interface ImportedImage {
  slot: number;
  geometry: string;
  stem?: string; // Missing on notes using the older attachment-key directory.
}

// The note owns its selection. Older notes have no markers and opt in to nothing.
export function readImageImports(content: string): Map<string, ImportedImage> {
  const result = new Map<string, ImportedImage>();
  const start = content.indexOf(ANNOTATIONS_BEGIN);
  const end = content.indexOf(ANNOTATIONS_END, start);
  if (start < 0 || end < 0) return result;
  const marker = /^> <!-- zos:image:([A-Z0-9]{8}\/[A-Z0-9]{8}):(\d{1,8}):([a-f0-9]{64})(?::([^\s:]+))? -->\r?$/gm;
  for (const match of content.slice(start, end).matchAll(marker)) {
    result.set(match[1], { slot: Number(match[2]), geometry: match[3], stem: storedStem(match[4]) });
  }
  return result;
}

const PNG_LIMIT = 64 * 1024 * 1024;
export function isPng(bytes: Uint8Array): boolean {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  const end = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];
  return bytes.length >= 45 && signature.every((n, i) => bytes[i] === n)
    && end.every((n, i) => bytes[bytes.length - end.length + i] === n);
}

async function imageBytes(attachment: any, annotation: any, allowCache: boolean): Promise<Uint8Array> {
  if (allowCache) {
    try {
      const cache = Zotero.Annotations?.getCacheImagePath(annotation);
      if (cache && await IOUtils.exists(cache) && (await IOUtils.stat(cache)).size <= PNG_LIMIT) {
        const bytes = await IOUtils.read(cache, { maxBytes: PNG_LIMIT });
        if (isPng(bytes)) return bytes;
      }
    } catch { /* Cache files can be unavailable on a newly synced device. */ }
  }
  const capture = await captureAnnotationImages(attachment, annotation.annotationPosition, true);
  if (capture.images.length !== 1) throw new Error('请选择单页图片标注');
  const binary = Zotero.getMainWindow().atob(capture.images[0].split(',')[1]);
  const bytes = Uint8Array.from(binary, (ch: string) => ch.charCodeAt(0));
  if (!isPng(bytes)) throw new Error('PDF 裁图未生成有效 PNG');
  return bytes;
}

export function noteStem(notePath: string): string {
  return PathUtils.filename(notePath).replace(/\.md$/i, '');
}

export function storedStem(encoded?: string): string | undefined {
  if (!encoded) return undefined;
  const stem = decodeURIComponent(encoded);
  if (!stem || stem === '.' || stem === '..' || /[/\\\x00-\x1f]/.test(stem)) throw new Error('图片目录名无效');
  return stem;
}

function imagePath(id: string, slot: number, stem?: string): string {
  const name = stem ? stem + '/' + id.replace('/', '-') : id;
  return '文献图片/' + name + (slot ? '-' + slot : '') + '.png';
}

export function imageFile(notePath: string, id: string, slot: number, stem?: string): string {
  return absPath(PathUtils.parent(notePath), imagePath(id, slot, stem));
}

export function imageEmbed(id: string, slot: number, stem: string): string {
  const url = imagePath(id, slot, stem).replace(/[\s%#?()[\]<>]/gu,
    c => c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c));
  return `![](./${url})`;
}

function imageBlock(id: string, record: ImportedImage, stem: string, hasFile: boolean): string {
  const marker = `<!-- zos:image:${id}:${record.slot}:${record.geometry}:${encodeURIComponent(stem)} -->`;
  return hasFile ? imageEmbed(id, record.slot, stem) + '\n\n' + marker : marker;
}

// Pick a distinct name if the classification already has an unrelated file there.
export async function placeImage(notePath: string, id: string, slot: number, bytes: Uint8Array, owned: boolean): Promise<number> {
  const stem = noteStem(notePath);
  let path = imageFile(notePath, id, slot, stem);
  await ensureDir(PathUtils.parent(path));
  while (!owned && await IOUtils.exists(path)) {
    if ((await IOUtils.stat(path)).size === bytes.length) {
      const existing = await IOUtils.read(path, { maxBytes: bytes.length });
      if (existing.length === bytes.length && existing.every((n, i) => bytes[i] === n)) return slot;
    }
    path = imageFile(notePath, id, ++slot, stem);
  }
  await IOUtils.write(path, bytes, { mode: owned ? 'overwrite' : 'create', tmpPath: path + '.zos.tmp' });
  return slot;
}

export async function renderImportedImage(context: ImageImportContext, attachment: any, annotation: any,
  previous: ImportedImage | undefined, requested: boolean): Promise<string> {
  const id = attachment.key + '/' + annotation.key;
  if (!/^[A-Z0-9]{8}\/[A-Z0-9]{8}$/.test(id)) throw new Error('图片标注标识无效');
  let slot = previous?.slot ?? 0;
  const stem = noteStem(context.notePath);
  const source = previous && imageFile(context.previousNotePath ?? context.notePath, id, slot, previous.stem);
  let owned = source === imageFile(context.notePath, id, slot, stem);
  if (previous && source && !owned && await IOUtils.exists(source)) {
    const bytes = await IOUtils.read(source);
    slot = await placeImage(context.notePath, id, slot, bytes, false);
    previous = { ...previous, slot };
    owned = true;
  }
  const present = owned && await IOUtils.exists(imageFile(context.notePath, id, slot, stem));
  try {
    const position = annotation.annotationPosition;
    const geometry = await fingerprint(annotationRegions(annotation));
    if (previous?.geometry === geometry && present) return imageBlock(id, previous, stem, true);

    // The Zotero cache is keyed only by annotation. After a resize, render the new rectangle.
    const bytes = await imageBytes(attachment, annotation, !previous || previous.geometry === geometry);
    if (annotation.deleted || annotation.annotationPosition !== position) throw new Error('图片标注已更改，请重试');
    slot = await placeImage(context.notePath, id, slot, bytes, owned);
    return imageBlock(id, { slot, geometry }, stem, true);
  } catch (error) {
    if (!previous || requested || !owned) throw error;
    Zotero.logError(error);
    return imageBlock(id, previous, stem, present) + '\n\n图片暂未更新，请检查本地 PDF 后重新同步。';
  }
}
