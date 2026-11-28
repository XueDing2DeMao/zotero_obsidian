// All layout decisions use displayed page coordinates (top-left origin).
// Convert the final rectangle back to PDF coordinates for the normal crop renderer.
const width = r => r[2] - r[0];
const height = r => r[3] - r[1];
const union = (a, b) => a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : b;
const intersect = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
const midX = r => (r[0] + r[2]) / 2;

function graphics(ops, view, { OPS, Util }) {
  const page = [0, 0, view.width, view.height];
  let matrix = view.transform, clip = page, path = null, clipping = false;
  const stack = [], boxes = [];
  function add(rect) {
    if (!rect || !rect.every(Number.isFinite)) return;
    const box = intersect([rect[0] - .5, rect[1] - .5, rect[2] + .5, rect[3] + .5], clip);
    if (width(box) <= 0 || height(box) <= 0) return;
    // Exclude page backgrounds and full-page scan images.
    if (width(box) > view.width * .89 && height(box) > view.height * .86) return;
    boxes.push({ box });
  }
  const image = (m = matrix) => add(Util.getAxialAlignedBoundingBox([0, 0, 1, 1], m));
  const restore = () => { if (stack.length) [matrix, clip] = stack.pop(); };
  const paints = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke,
  OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    if (paints.has(fn) || fn === OPS.endPath) {
      if (paints.has(fn)) add(path);
      if (clipping && path) clip = intersect(clip, path);
      path = null;
      clipping = false;
      continue;
    }
    switch (fn) {
      case OPS.save: stack.push([matrix, clip]); break;
      case OPS.restore: case OPS.paintFormXObjectEnd: restore(); break;
      case OPS.transform: matrix = Util.transform(matrix, args); break;
      case OPS.paintFormXObjectBegin:
        stack.push([matrix, clip]);
        if (args[0]) matrix = Util.transform(matrix, args[0]);
        if (args[1]) clip = intersect(clip, Util.getAxialAlignedBoundingBox(args[1], matrix));
        break;
      case OPS.constructPath:
        if (args[2]?.every(Number.isFinite)) path = union(path, Util.getAxialAlignedBoundingBox(args[2], matrix));
        break;
      case OPS.clip: case OPS.eoClip: clipping = true; break;
      case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject:
        image(); break;
      case OPS.paintImageXObjectRepeat: case OPS.paintImageMaskXObjectRepeat: {
        const repeat = fn === OPS.paintImageXObjectRepeat ? [args[1], 0, 0, args[2]] : args.slice(1, 5);
        const positions = args[args.length - 1];
        for (let j = 0; j < positions.length; j += 2) image(Util.transform(matrix, [...repeat, positions[j], positions[j + 1]]));
        break;
      }
      case OPS.paintImageMaskXObjectGroup: case OPS.paintInlineImageXObjectGroup:
        for (const part of args[fn === OPS.paintImageMaskXObjectGroup ? 0 : 1]) image(Util.transform(matrix, part.transform));
        break;
    }
  }
  return boxes;
}

function textLines(items, view, Util) {
  const words = [];
  for (const t of items) {
    if (!t.str?.trim() || !t.width) continue;
    const m = Util.transform(view.transform, t.transform);
    if (Math.abs(m[1]) > Math.abs(m[0]) * .35) continue; // Rotated axis labels are included by the final page crop.
    const size = Math.hypot(m[2], m[3]) || 1;
    const x = m[4], baseline = m[5], w = t.width * (view.scale || 1) * (view.userUnit || 1);
    words.push({ text: t.str.trim(), baseline, size, box: [x, baseline - size, x + w, baseline + size * .15] });
  }
  words.sort((a, b) => a.baseline - b.baseline || a.box[0] - b.box[0]);
  const lines = [];
  for (let i = 0; i < words.length;) {
    const first = words[i];
    const row = [];
    while (i < words.length && words[i].baseline - first.baseline <= Math.max(1.5, first.size * .23)) row.push(words[i++]);
    row.sort((a, b) => a.box[0] - b.box[0]);
    let line;
    for (const w of row) {
      const gap = line ? w.box[0] - line.box[2] : Infinity;
      if (!line || gap > Math.max(9, w.size * 1.25)) {
        line = { ...w }; lines.push(line);
      } else {
        line.text += (gap > w.size * .1 ? ' ' : '') + w.text;
        line.box = union(line.box, w.box);
      }
    }
  }
  return lines;
}

const captionStart = /^(Figure|Fig\.?|图|圖)\s*(S?\d+(?:[.-]\d+)*[a-z]?)(?![a-z\d])/i;
function matchCaption(text) {
  const match = captionStart.exec(text);
  if (!match) return null;
  const next = text.slice(match[0].length);
  if (/^\s+(?:shows?|illustrates?|depicts?|presents?|is|was|are|and)\b/i.test(next)
    || /^\s*(?:所示|显示|顯示|展示了|说明了|說明了)/.test(next)) return null;
  return match;
}

// Bound a figure by its caption's column and by surrounding prose. Nearby graphics
// on the same row belong together, e.g. two image objects sharing one caption.
function locate(anchor, anchors, lines, marks, view, lane) {
  const [left, right] = lane, laneWidth = right - left;
  const inLane = box => midX(box) >= left && midX(box) <= right;
  const local = lines.filter(l => inLane(l.box));
  const caption = [anchor.line];
  for (const l of local) {
    const prev = caption[caption.length - 1];
    const dy = l.baseline - prev.baseline;
    if (dy <= 1 || l.baseline < anchor.line.baseline) continue;
    if (dy > prev.size * 1.65 || Math.abs(l.size - prev.size) > prev.size * .22 || anchors.some(a => a.line === l)) break;
    if (Math.abs(l.box[0] - anchor.line.box[0]) > laneWidth * .13) break;
    caption.push(l);
  }
  const captionBox = caption.reduce((r, l) => union(r, l.box), null);
  const blocks = local.filter(l => !caption.includes(l) && (anchors.some(a => a.line === l)
    || /^(?:Table|表)\s*\d/i.test(l.text) || (l.text.length >= 34 && width(l.box) > laneWidth * .36)));
  function side(above) {
    const edge = above ? captionBox[1] : captionBox[3];
    let boundary = above ? 0 : view.height;
    for (const { box } of blocks) {
      if (above && box[3] <= edge) boundary = Math.max(boundary, box[3]);
      if (!above && box[1] >= edge) boundary = Math.min(boundary, box[1]);
    }
    const low = Math.min(boundary, edge), high = Math.max(boundary, edge);
    const candidates = marks.filter(({ box }) => inLane(box) && box[1] >= low - 2 && box[3] <= high + 2
      && box[0] >= left - 5 && box[2] <= right + 5);
    candidates.sort((a, b) => above ? b.box[3] - a.box[3] : a.box[1] - b.box[1]);
    const first = candidates[0]?.box;
    if (!first) return null;
    const gap = above ? edge - first[3] : first[1] - edge;
    if (gap > Math.max(38, anchor.line.size * 4)) return null;
    let box = first;
    const used = [];
    for (const mark of candidates) {
      const verticalGap = above ? box[1] - mark.box[3] : mark.box[1] - box[3];
      if (verticalGap > Math.max(24, anchor.line.size * 2.5)) break;
      box = union(box, mark.box);
      used.push(mark);
    }
    if (width(box) < 30 || height(box) < 22) return null;
    const graphicsBox = box;
    for (const l of local) {
      if (caption.includes(l) || blocks.includes(l)) continue;
      if (l.box[1] >= low - 1 && l.box[3] <= high + 1 && l.box[3] >= graphicsBox[1] - 20 && l.box[1] <= graphicsBox[3] + 20
        && l.box[0] <= graphicsBox[2] + 12 && l.box[2] >= graphicsBox[0] - 12) box = union(box, l.box);
    }
    return { box, used, gap };
  }
  const above = side(true), below = side(false);
  const best = below && (!above || below.gap + anchor.line.size < above.gap) ? below : above;
  return best && { ...best, comment: joinCaption(caption) };
}

function joinCaption(lines) {
  let caption = lines[0].text;
  for (const { text } of lines.slice(1)) {
    // Keep printed compound hyphens, discard discretionary hyphens. Suspended
    // compounds such as "short- and long-range" still need their space.
    const wrapped = /\p{L}[-‐‑\u00ad]$/u.test(caption) && /^\p{Ll}/u.test(text)
      && !/^(?:and|or|to|versus)\b/i.test(text);
    caption += (wrapped ? '' : ' ') + text;
  }
  return caption.replace(/\u00ad/g, '');
}

export async function detectPageFigures(page, pageIndex, pageLabel, pdfjs, expectedPrintPage) {
  const view = page.getViewport({ scale: 1 });
  const text = await page.getTextContent();
  const lines = textLines(text.items, view, pdfjs.Util);
  // Some journals omit PDF page labels. Accept a bibliographic offset only
  // when the expected number actually appears in the page header or footer.
  const printed = expectedPrintPage && lines.some(line => line.text === expectedPrintPage
    && (line.baseline < view.height * .10 || line.baseline > view.height * .90));
  pageLabel ||= printed ? expectedPrintPage : String(pageIndex + 1);
  const anchors = lines.map(line => ({ line, match: matchCaption(line.text) })).filter(a => a.match);
  if (!anchors.length) return [];
  const ops = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
  const marks = graphics(ops, view, pdfjs);
  const middle = view.width / 2, used = new Set(), figures = [], ids = new Map();
  function record(box, id, tag, comment) {
    const padded = intersect([box[0] - 2, box[1] - 2, box[2] + 2, box[3] + 2], [0, 0, view.width, view.height]);
    const [x, y] = view.convertToPdfPoint(padded[0], padded[1]), [u, v] = view.convertToPdfPoint(padded[2], padded[3]);
    const rect = [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)];
    const base = 'p' + (pageIndex + 1) + '-' + id, count = (ids.get(base) || 0) + 1;
    ids.set(base, count);
    figures.push({ id: base + (count > 1 ? '-' + count : ''), tag, comment, rect, pageIndex, pageLabel });
  }
  for (const anchor of anchors) {
    const a = anchor.line.box;
    const opposite = lines.some(l => l !== anchor.line && Math.abs(l.baseline - anchor.line.baseline) < 65
      && (a[2] < middle && l.box[0] > middle || a[0] > middle && l.box[2] < middle)
      && (l.text.length >= 25 || matchCaption(l.text)));
    const lane = opposite ? (midX(a) < middle ? [0, middle] : [middle, view.width]) : [0, view.width];
    const result = locate(anchor, anchors, lines, marks.filter(m => !used.has(m)), view, lane);
    if (!result) continue;
    for (const m of result.used) used.add(m);
    const [, prefix, number] = anchor.match;
    record(result.box, 'fig-' + number.toLowerCase().replace(/\./g, '-'), /[图圖]/.test(prefix) ? '图 ' + number : 'Figure ' + number, result.comment);
  }
  return figures;
}
