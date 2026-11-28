import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await fs.mkdtemp(join(tmpdir(), 'zos-reader-action-'));
try {
  await build({ stdin: { contents: `export * from './src/vision/readerAction'; export * from './src/vision/pdfRegion'; export * from './src/engine/annotations'; export * from './src/vision/imageInput';`, resolveDir: process.cwd() }, bundle: true, format: 'esm', platform: 'browser', outfile: join(dir, 'action.mjs') });
  const { ReaderRecognitionAction, PDFRegionReader, updateAnnotations, chooseAnnotationImage } = await import(pathToFileURL(join(dir, 'action.mjs')));
  const handlers = new Map();
  let calls = 0, saves = 0, syncs = 0, fail = false, hold, release, cancel = false;
  const notices = [];
  let modelText='The carbide is M6C.';
  const annotation = { key: 'ANNO0001', libraryID: 1, parentItemID: 11, annotationType: 'highlight', annotationText: 'M6C', annotationPosition: JSON.stringify({pageIndex:0,rects:[[0,0,100,30]]}), annotationComment: '我的原评论', isEditable: () => true, saveTx: async () => { saves++; } };
  const parent = { key: 'PARENT01', getAttachments: () => [11], getCreators: () => [], getField: () => '' };
  const attachment = { id: 11, libraryID: 1, parentItemID: 12, key:'PDF00001', isFileAttachment: () => true, getAnnotations: () => [annotation] };
  const prefs = { enabled:true, apiKey:'secret', endpoint:'https://api.openai.com/v1/responses', model:'test' };
  globalThis.PathUtils = { join };
  globalThis.ChromeUtils = { importESModule: () => ({ FilePicker: class { modeOpen=0; filterImages=8; returnOK=0; file='fixture.png'; init(){} appendFilters(){} async show(){return cancel ? 1 : 0;} } }) };
  globalThis.IOUtils = { stat: async () => ({size:8}), read: async () => new Uint8Array([137,80,78,71,13,10,26,10]), makeDirectory: p => fs.mkdir(p,{recursive:true}), writeUTF8: (p,v) => fs.writeFile(p,v) };
  globalThis.Zotero = {
    DataDirectory: {dir}, Prefs:{get: key => prefs[key.split('.').at(-1)]},
    Reader: {
      _readers: [],
      registerEventListener: (type, handler) => handlers.set(type, handler),
      unregisterEventListener: (type, handler) => {
        assert.equal(handlers.get(type), handler);
        handlers.delete(type);
      },
    },
    Items: { getAsync: async ids => ids.map(id => id===11?attachment:parent), getByLibraryAndKeyAsync: async (_,key) => key===annotation.key?annotation:false },
    getMainWindow: () => ({AbortController,btoa,fetch: async () => {
      calls++; if(hold) await new Promise(r=>{release=r;});
      if(fail) throw new Error('secret');
      return {ok:true,json:async()=>({output:[{type:'message',content:[{type:'output_text',text:modelText}]}]})};}}),
    ProgressWindow: class {show(){} changeHeadline(t){notices.push(t);} addDescription(t){notices.push(t);} startCloseTimer(){}},
  };
  PDFRegionReader.prototype.open = async () => { throw new Error('Unsafe PDF reader must never be opened'); };
  PDFRegionReader.prototype.capture = async () => { throw new Error('Unsafe PDF renderer must never be called'); };
  PDFRegionReader.prototype.close = () => {};
  assert.match(await chooseAnnotationImage(), /^data:image\/png;base64,/);
  const savedStat = IOUtils.stat, savedRead = IOUtils.read;
  IOUtils.stat = async () => ({size:11*1024*1024});
  IOUtils.read = async () => {throw new Error('oversized file must not be read');};
  await assert.rejects(chooseAnnotationImage(), /10 MB/);
  IOUtils.stat = savedStat;
  IOUtils.read = async () => new Uint8Array([255,216,255,1]);
  assert.match(await chooseAnnotationImage(), /^data:image\/jpeg;base64,/);
  IOUtils.read = async () => new Uint8Array([37,80,68,70]);
  await assert.rejects(chooseAnnotationImage(), /PNG 或 JPEG/);
  IOUtils.read = savedRead;
  const action = new ReaderRecognitionAction(async p => {assert.equal(p,parent);assert.match(annotation.annotationText,/\$M_\{6\}C\$/);assert.ok(saves>0);syncs++;return '已同步';}, async (a, position) => {assert.equal(a,attachment);assert.equal(position,annotation.annotationPosition);if(cancel) throw new Error('PDF 区域渲染失败');return {images:['data:image/png;base64,test'],scriptHints:[{plain:'M6C',latex:'M_{6}C',kind:'sub',count:1,repair:true}]};});
  const { window } = new JSDOM('<main id="reader-ui"><div id="annotations"></div></main>');
  const doc = window.document;
  const list = doc.querySelector('#annotations');
  const markup = (key, type) => `<div data-sidebar-annotation-id="${key}"><div class="preview"><header>
    <div class="start"><i class="icon icon-${type}"></i><span id="page_${key}"></span></div>
    <div class="end"><div class="custom-sections"></div><button class="more"></button></div>
    </header></div></div>`;
  list.innerHTML = markup('ANNO0001','highlight') + markup('OLD00002','underline') + markup('NOTE0001','note');
  const reader = { type:'pdf', itemID:11, _iframeWindow:window, _initPromise:Promise.resolve() };
  Zotero.Reader._readers.push(reader);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const buttons = () => [...list.querySelectorAll('.zos-recognize-annotation')];
  action.start('plugin');
  await settle();
  assert.deepEqual(buttons().map(b => b.dataset.recognitionID), ['11-ANNO0001', '11-OLD00002']);
  const handler = handlers.get('renderSidebarAnnotationHeader');
  const render = (id, type) => handler({ doc, params:{ annotation:{id,type} }, reader,
    append: button => doc.getElementById('page_' + id).closest('header').querySelector('.custom-sections').append(button) });
  list.insertAdjacentHTML('beforeend', markup('NEW00001','highlight'));
  render('NEW00001', 'highlight');
  render('NEW00001', 'highlight');
  render('NOTE0001', 'note');
  list.lastElementChild.className = 'annotation selected';
  list.lastElementChild.className = 'annotation';
  await settle();
  assert.equal(buttons().length, 3);
  for (const b of buttons()) assert.equal(b.nextElementSibling.className, 'more');
  const old = buttons()[0];
  list.firstElementChild.outerHTML = markup('ANNO0001','highlight');
  await settle();
  assert.equal(old.isConnected, false);
  let menu = buttons()[0];
  assert.equal(menu.dataset.recognitionID, '11-ANNO0001');
  assert.match(menu.title,/写入标注正文并同步/);
  assert.equal(menu.textContent,'𝑥₂');
  assert.equal(calls,0,'rendering existing, new or remounted cards never calls the model');

  const second = new JSDOM('<main id="reader-ui"></main>').window;
  handlers.get('renderToolbar')({ reader:{ type:'pdf', itemID:17 }, doc:second.document });
  second.document.querySelector('main').innerHTML = markup('ANNO0001','underline');
  await settle();
  assert.equal(second.document.querySelector('.zos-recognize-annotation').dataset.recognitionID, '17-ANNO0001');
  second.dispatchEvent(new second.Event('pagehide'));
  assert.equal(second.document.querySelector('.zos-recognize-annotation'), null);
  second.close();
  cancel=true; await action.run(11,'ANNO0001'); assert.equal(calls,0); assert.equal(saves,0);
  cancel=false;
  menu.click();
  await action.run(11,'ANNO0001');
  assert.equal(menu.disabled,false);
  assert.equal(saves,1); assert.equal(syncs,1);assert.equal(menu.textContent,'𝑥₂✓');
  assert.equal(annotation.annotationComment,'我的原评论','comments are untouched');
  assert.equal(annotation.annotationText,'The carbide is $M_{6}C$.','replace excerpt with recognition only');
  assert.ok(!annotation.annotationText.includes('【'));
  assert.ok(!annotation.annotationText.includes('识别'));
  const backupFiles = await fs.readdir(join(dir,'zotero-obsidian-sync/annotation-comment-backups'));
  const backup=JSON.parse(await fs.readFile(join(dir,'zotero-obsidian-sync/annotation-comment-backups',backupFiles[0]),'utf8'));
  assert.equal(backup.comment,'我的原评论');
  assert.equal(backup.text,'M6C','backup includes original excerpt');
  const note = await updateAnnotations('<!-- zos:annotations:start -->\n<!-- zos:annotations:end -->',parent);
  assert.ok(note.includes('</span>$M_{6}C$<span'), 'math renders outside HTML highlight spans');
  assert.ok(!note.includes('【公式与上下标识别】'));
  const before = annotation.annotationText;
  annotation.annotationText='Equation:\n\n$$\nx_i^2 = 1\n$$';
  const displayNote=await updateAnnotations('<!-- zos:annotations:start -->\n<!-- zos:annotations:end -->',parent);
  assert.ok(displayNote.includes('> $$\n> x_i^2 = 1\n> $$'), 'display math retains line boundaries');
  assert.ok(!/<span[^>]*>[^<]*\$\$/.test(displayNote));
  annotation.annotationText='M<sub>6</sub>C';
  const htmlNote=await updateAnnotations('<!-- zos:annotations:start -->\n<!-- zos:annotations:end -->',parent);
  assert.ok(htmlNote.includes('M<sub>6</sub>C'));
  annotation.annotationText=before;
  await action.run(11,'ANNO0001');assert.equal(annotation.annotationText,before,'identical recognition does not duplicate text');assert.equal(saves,1);
  fail=true; await action.run(11,'ANNO0001');assert.equal(annotation.annotationText,before);assert.equal(syncs,2);
  assert.ok(!notices.join('').includes('secret'));assert.equal(menu.textContent,'𝑥₂!');assert.ok(!menu.title.includes('secret'));
  fail=false;hold=true;
  const task=action.run(11,'ANNO0001');
  await new Promise(r=>setImmediate(r));
  assert.equal(menu.disabled,true);
  list.firstElementChild.outerHTML = markup('ANNO0001','highlight');
  await settle();
  menu = buttons()[0];
  assert.equal(menu.disabled,true,'a remounted button reflects the active recognition');
  assert.equal(menu.textContent,'𝑥₂…');
  const count=calls;
  const duplicate=action.run(11,'ANNO0001');
  annotation.annotationComment='识别期间新增评论';release();await Promise.all([task,duplicate]);
  assert.equal(calls,count);assert.ok(annotation.annotationComment.startsWith('识别期间新增评论'));
  // A user editing the excerpt during recognition must win over the model.
  const textTask=action.run(11,'ANNO0001');
  await new Promise(r=>setImmediate(r));
  annotation.annotationText='用户手动修改的摘录';
  const syncBeforeConflict=syncs;
  release();await textTask;
  assert.equal(annotation.annotationText,'用户手动修改的摘录');
  assert.equal(syncs,syncBeforeConflict);
  hold=false;
  // A failed save rolls back the in-memory excerpt and never triggers sync.
  const save=annotation.saveTx;
  annotation.saveTx=async()=>{throw new Error('save failure');};
  await action.run(11,'ANNO0001');
  assert.equal(annotation.annotationText,'用户手动修改的摘录');
  assert.equal(annotation.annotationComment,'识别期间新增评论');
  assert.equal(syncs,syncBeforeConflict);
  annotation.saveTx=save;
  const excerpt = 'of the temperature variation, neutron transmittance spectra collected at different positions exhibited different behaviors. Figure 3b shows the fitting of some Bragg edge curves for ';
  const ending = '’s (002) plane';
  modelText = excerpt + String.raw`LiC\_{12}` + ending;
  annotation.annotationText = modelText;
  annotation.annotationColor = '#ffd400';
  const markers = '<!-- zos:annotations:start -->\n<!-- zos:annotations:end -->';
  const legacy = await updateAnnotations(markers, parent);
  assert.ok(legacy.includes(excerpt + '</span>$\\bbox[0px,background-color:#ffd40080]{\\mathrm{LiC_{12}}}$<span class="highlight" style="background-color: #ffd40080">' + ending), 'ordinary sync repairs the historical result');
  assert.equal(annotation.annotationText, modelText, 'export leaves the stored excerpt intact');
  assert.equal(await updateAnnotations(legacy, parent), legacy);
  const repair = new ReaderRecognitionAction(async () => '已同步', async () => ({ images: ['data:image/png;base64,test'], scriptHints: [] }));
  await repair.run(11, 'ANNO0001');
  assert.equal(annotation.annotationText, excerpt + '$\\mathrm{LiC_{12}}$' + ending, 'braced numeric subscript needs no PDF layout hint');
  assert.equal(await updateAnnotations(legacy, parent), legacy, 'fresh recognition and legacy export agree');
  assert.equal(annotation.annotationComment, '识别期间新增评论');
  const callsBeforeExternal=calls;
  annotation.annotationIsExternal=true;
  await action.run(11,'ANNO0001');assert.equal(calls,callsBeforeExternal,'external read-only annotations are rejected');
  await action.stop();assert.equal(menu.isConnected,false);await action.run(11,'ANNO0001');assert.equal(calls,callsBeforeExternal);
  assert.equal(buttons().length,0);
  assert.equal(handlers.size,0);
  list.innerHTML = markup('AFTEREND','highlight');
  await settle();
  assert.equal(buttons().length,0,'stopping disconnects the observer');
  let selected = false, imageCalls = 0;
  let finishImport;
  const images = new ReaderRecognitionAction(async () => '已同步', undefined, {
    selected: async () => selected,
    change: async (attachmentID, key, include) => {
      assert.equal(attachmentID, 11);
      assert.equal(key, 'IMAGE001');
      imageCalls++;
      await new Promise(resolve => { finishImport = resolve; });
      selected = include;
    },
  });
  list.innerHTML = markup('IMAGE001','image') + markup('NOTE0002','note');
  images.start('plugin');
  await settle();
  const imageButton = () => list.querySelector('.zos-import-image');
  assert.equal(imageButton().textContent, '导入到 Obsidian');
  assert.equal(list.querySelectorAll('.zos-import-image').length, 1);
  imageButton().click();
  imageButton().click();
  assert.equal(imageCalls, 1);
  list.firstElementChild.outerHTML = markup('IMAGE001','image');
  await settle();
  assert.equal(imageButton().disabled, true);
  finishImport(); await settle();
  assert.equal(imageButton().getAttribute('aria-pressed'), 'true');
  await images.stop(); images.start('plugin'); await settle();
  assert.equal(imageButton().textContent, '已导入 · 移除');
  imageButton().click(); finishImport(); await settle();
  assert.equal(selected, false);
  assert.equal(imageButton().textContent, '导入到 Obsidian');
  await images.stop();
  assert.equal(imageButton(), null);
  window.close();
  console.log('✅ existing and new PDF annotations keep one recognition button across selection and rerender');
  console.log('✅ excerpt replacement, comment preservation, concurrent edits, rollback, backup and Markdown sync passed');
} finally {await fs.rm(dir,{recursive:true,force:true});}
