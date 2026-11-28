import assert from 'node:assert/strict';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { detectPageFigures } from '../content/pdf-capture/figures.mjs';

const { OPS, Util } = pdfjs;
const view = {
  width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800],
  convertToPdfPoint: (x, y) => [x, 800 - y],
};

// The fixture geometry is in displayed-page coordinates. The operators and
// text items supplied to the detector use PDF coordinates, as in the reader.
function raster(left, top, right, bottom) {
  return [[OPS.save], [OPS.transform, [right - left, 0, 0, bottom - top, left, 800 - bottom]],
    [OPS.paintImageXObject, ['image']], [OPS.restore]];
}
function vector(left, top, right, bottom) {
  return [[OPS.constructPath, [[OPS.rectangle], [], [left, 800 - bottom, right, 800 - top]]], [OPS.stroke]];
}
function text(str, x, baseline, width = 120) {
  return { str, width, transform: [10, 0, 0, 10, x, 800 - baseline] };
}
async function detect(operators, items, viewport = view) {
  const page = {
    getViewport: () => viewport,
    getTextContent: () => ({ items }),
    getOperatorList: ({ annotationMode }) => {
      assert.equal(annotationMode, pdfjs.AnnotationMode.DISABLE);
      return { fnArray: operators.map(([op]) => op), argsArray: operators.map(([, args]) => args || []) };
    },
  };
  return detectPageFigures(page, 3, 'iv', pdfjs);
}
const panels = [...raster(40, 90, 230, 230), ...raster(355, 80, 570, 230)];
const [combined] = await detect(panels, [
  text('Fig. 2: Comparing the left and right panels', 60, 252, 260),
  text('in a single experiment.', 60, 264, 104),
]);
assert.deepEqual(combined, {
  id: 'p4-fig-2', tag: 'Figure 2', pageIndex: 3, pageLabel: 'iv',
  rect: [37.5, 567.5, 572.5, 722.5],
  comment: 'Fig. 2: Comparing the left and right panels in a single experiment.',
});
const captionLines = [
  text('Figure 1. Illustration of the energy-resolved neutron imaging', 40, 252, 350),
  text('method and data process. (a) Schematic diagram of the energy-', 40, 264, 350),
  text('resolved neutron imaging method. (b) Workflow of data analysis:', 40, 276, 350),
  text('collection, fitting, quantification, and mapping.', 40, 288, 270),
];
const [captioned] = await detect(panels, captionLines);
assert.equal(captioned.comment, 'Figure 1. Illustration of the energy-resolved neutron imaging method and data process. (a) Schematic diagram of the energy-resolved neutron imaging method. (b) Workflow of data analysis: collection, fitting, quantification, and mapping.');
const [suspended] = await detect(panels, [text('Figure 1. Short-', 40, 252), text('and long-range effects.', 40, 264)]);
assert.equal(suspended.comment, 'Figure 1. Short- and long-range effects.');
const columns = await detect(panels, [
  text('Fig. 1: Left column', 40, 252), text('Figure S2: Right column', 355, 252),
]);
assert.deepEqual(columns.map(f => f.tag), ['Figure 1', 'Figure S2']);
assert.ok(columns[0].rect[2] < columns[1].rect[0], 'separate two independently captioned columns');

const chinese = [text('图 3 模型结构', 60, 100)];
const [diagram] = await detect([...vector(60, 112, 200, 160), ...vector(75, 169, 155, 195)], chinese);
assert.equal(diagram.tag, '图 3');
assert.deepEqual(diagram.rect, [57.5, 602.5, 202.5, 690.5], 'group vector paths below a caption');
assert.deepEqual(await detect(vector(60, 112, 200, 160), [text('图3显示各节点之间的关系。', 60, 100)]), []);
assert.deepEqual(await detect(vector(60, 112, 200, 160), [text('Figure 4 shows the results.', 60, 100)]), []);

const background = raster(0, 0, 600, 800);
const image = raster(50, 300, 250, 450);
const standalone = await detect([...background, ...image, ...image, ...raster(5, 5, 13, 13)], []);
assert.deepEqual(standalone, [], 'journal cover, graphical abstract and logos without captions are excluded');
const labeled = text('Figure 1. Instrument used for imaging.', 50, 472, 200);
const [withCover] = await detect([...raster(360, 80, 570, 230), ...image], [labeled]);
assert.deepEqual(withCover.rect, [47.5, 347.5, 252.5, 502.5], 'keep only the captioned image on a page with a cover');
assert.deepEqual(await detect(background, []), []);
assert.deepEqual(await detect([], [text('Figure 2. Some text only', 30, 50)]), []);

const rotation = [0, 1, 1, 0, 0, 0];
const rotated = { width: 800, height: 600, transform: rotation,
  convertToPdfPoint: (x, y) => Util.applyInverseTransform([x, y], rotation) };
const rotatedCaption = { ...labeled, transform: Util.transform(Util.inverseTransform(rotation), [10, 0, 0, -10, 350, 272]) };
const [turned] = await detect(image, [rotatedCaption], rotated);
assert.deepEqual(turned.rect, withCover.rect, 'preserve raw PDF rectangle for a rotated page');
console.log('✅ PDF figure detection: panels, columns, vector captions, rasters, scan suppression and rotation passed');
