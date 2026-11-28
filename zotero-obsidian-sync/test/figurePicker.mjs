import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const { outputFiles } = await build({ entryPoints: ['src/figurePicker.ts'], bundle: true, format: 'esm', write: false, loader: { '.css': 'text' } });
const { mountFigureGallery } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const { window } = new JSDOM('<body><main tabindex="0">PDF</main><aside></aside></body>');
const doc = window.document;
const host = doc.querySelector('aside');
const pdf = doc.querySelector('main');
pdf.focus();
const tick = () => new Promise(resolve => setImmediate(resolve));
const image = 'data:image/png;base64,AA==';
const draws = [];
let fail = false;
const group = key => ({
  key, title: key, warning: '', choices: ['a', 'b'].map((id, i) => ({
    id, tag: id, comment: 'Caption ' + id, thumbnail: image, pageIndex: i, pageLabel: String(i + 1), saved: i === 1, available: true,
  })),
  render: async (ids, signal, progress) => {
    draws.push([key, ...ids]);
    if (fail) throw new Error('PDF changed');
    progress(ids.length);
    return ids.map(() => Uint8Array.of(1, 2));
  },
});
const writes = [];
let scans = 0, failWrite = false;
const gallery = mountFigureGallery(host, async (_signal, progress, add) => {
  scans++;
  progress(1, 2, 1, 2);
  add(group('PDF-A'), true);
  add(group('PDF-B'), true);
}, async batch => {
  if (failWrite) throw new Error('vault unavailable');
  writes.push(batch);
});
gallery.open();
await tick();
const boxes = [...host.querySelectorAll('.card input')];
assert.equal(boxes.length, 4);
assert.equal(host.querySelectorAll('.thumb img').length, 4);
assert.equal(doc.querySelector('dialog'), null);
assert.equal(doc.activeElement, pdf, 'mount and scan must preserve reader focus');
const [save, remove] = host.querySelectorAll('.actions button');
const status = host.querySelector('[role=status]');
assert.equal(save.disabled, true);
host.querySelector('.card').click();
boxes[3].click();
gallery.open();
assert.equal(scans, 1, 'returning to a tab must reuse its scan and selection');
assert.equal(remove.disabled, true);
assert.equal(save.disabled, false);
assert.deepEqual(draws, []);
fail = true;
save.click(); await tick();
assert.match(status.textContent, /PDF changed/);
assert.ok(boxes[0].checked && boxes[3].checked && !save.disabled);
fail = false;
failWrite = true;
save.click(); await tick();
assert.match(status.textContent, /vault unavailable/);
assert.ok(boxes[0].checked && boxes[3].checked && !save.disabled);
failWrite = false;
save.click(); save.click(); await tick();
assert.equal(writes.length, 1);
assert.deepEqual(writes[0].figures.map(f => [f.attachmentKey, f.figureID, f.include]), [['PDF-A','a',true],['PDF-B','b',true]]);
assert.match(status.textContent, /已导入 2 张/);
assert.ok(boxes.every(box => !box.checked));
assert.match(host.querySelector('.legend').textContent, /已导入/);
const all = host.querySelector('header input');
all.click(); assert.equal(host.querySelectorAll('.card input:checked').length, 4);
all.click(); assert.equal(host.querySelectorAll('.card input:checked').length, 0);
for (const box of boxes.filter((_, i) => i % 2)) box.click();
remove.click(); await tick();
assert.deepEqual(writes[1].figures.map(f => [f.attachmentKey, f.figureID, f.include]), [['PDF-A','b',false],['PDF-B','b',false]]);
assert.match(status.textContent, /已移除 2 张/);
gallery.destroy();
assert.equal(host.childElementCount, 0);

const jobs = [];
const delayed = mountFigureGallery(host, (signal, progress, add) => new Promise(done => jobs.push({signal, progress, add, done})),
  () => { throw new Error('unexpected import'); });
delayed.open();
host.querySelector('header button:nth-of-type(2)').click();
assert.equal(jobs[0].signal.aborted, true);
delayed.open();
jobs[0].progress(1, 1, 99, 99);
jobs[0].add(group('STALE'), false);
jobs[0].done(); await tick();
assert.doesNotMatch(host.textContent, /STALE|99/);
assert.equal(jobs[1].signal.aborted, false);
delayed.destroy();
assert.equal(jobs[1].signal.aborted, true);
jobs[1].add(group('CLOSED'), false); jobs[1].done(); await tick();
assert.equal(host.childElementCount, 0);
window.close();
console.log('✅ inline gallery preserves reading focus, selections and results; batch retry, removal and cancellation passed');
