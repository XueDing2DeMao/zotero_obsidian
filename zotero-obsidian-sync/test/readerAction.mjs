import assert from 'node:assert/strict';
import { build } from 'esbuild';
import * as fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await fs.mkdtemp(join(tmpdir(), 'zos-reader-action-'));
try {
  await build({ stdin: { contents: `export * from './src/vision/readerAction'; export * from './src/vision/pdfRegion'; export * from './src/engine/annotations';`, resolveDir: process.cwd() }, bundle: true, format: 'esm', platform: 'browser', outfile: join(dir, 'action.mjs') });
  const { ReaderRecognitionAction, PDFRegionReader, updateAnnotations } = await import(pathToFileURL(join(dir, 'action.mjs')));
  let handler, calls = 0, saves = 0, syncs = 0, fail = false, hold, release;
  const notices = [];
  const annotation = { key: 'ANNO0001', libraryID: 1, parentItemID: 11, annotationType: 'highlight', annotationText: 'M6C', annotationPosition: JSON.stringify({pageIndex:0,rects:[[0,0,100,30]]}), annotationComment: '我的原评论', isEditable: () => true, saveTx: async () => { saves++; } };
  const parent = { key: 'PARENT01', getAttachments: () => [11], getCreators: () => [], getField: () => '' };
  const attachment = { id: 11, libraryID: 1, parentItemID: 12, key:'PDF00001', isFileAttachment: () => true, getAnnotations: () => [annotation] };
  const prefs = { enabled:true, apiKey:'secret', endpoint:'https://api.openai.com/v1/responses', model:'test' };
  globalThis.PathUtils = { join };
  globalThis.IOUtils = { makeDirectory: p => fs.mkdir(p,{recursive:true}), writeUTF8: (p,v) => fs.writeFile(p,v) };
  globalThis.Zotero = {
    DataDirectory: {dir}, Prefs:{get: key => prefs[key.split('.').at(-1)]},
    Reader: {registerEventListener: (type,h) => {assert.equal(type,'createAnnotationContextMenu');handler=h;}, unregisterEventListener: (type,h) => assert.equal(h,handler)},
    Items: { getAsync: async ids => ids.map(id => id===11?attachment:parent), getByLibraryAndKeyAsync: async (_,key) => key===annotation.key?annotation:false },
    getMainWindow: () => ({AbortController,fetch: async () => {
      calls++; if(hold) await new Promise(r=>{release=r;});
      if(fail) throw new Error('secret');
      return {ok:true,json:async()=>({output:[{type:'message',content:[{type:'output_text',text:'The carbide is $M_6C$.'}]}]})};}}),
    ProgressWindow: class {show(){} changeHeadline(t){notices.push(t);} addDescription(t){notices.push(t);} startCloseTimer(){}},
  };
  PDFRegionReader.prototype.open = async () => {};
  PDFRegionReader.prototype.capture = async () => 'data:image/png;base64,eA==';
  PDFRegionReader.prototype.close = () => {};
  const action = new ReaderRecognitionAction(async p => {assert.equal(p,parent);assert.match(annotation.annotationComment,/\$M_6C\$/);assert.ok(saves>0);syncs++;return '已同步';});
  action.start('plugin');
  let menu;
  handler({params:{ids:['ANNO0001']},reader:{itemID:11,type:'pdf'},append:m=>menu=m});
  assert.match(menu.label,/写入评论并同步/);
  assert.equal(calls,0,'rendering menu never calls API');
  let added=false;
  handler({params:{ids:['A','B']},reader:{itemID:11,type:'pdf'},append:()=>added=true});assert.equal(added,false);
  await action.run(11,'ANNO0001');
  assert.equal(saves,1); assert.equal(syncs,1);
  assert.ok(annotation.annotationComment.startsWith('我的原评论\n\n'));
  assert.equal(annotation.annotationText,'M6C','original highlight unchanged');
  const backupFiles = await fs.readdir(join(dir,'zotero-obsidian-sync/annotation-comment-backups'));
  assert.equal(JSON.parse(await fs.readFile(join(dir,'zotero-obsidian-sync/annotation-comment-backups',backupFiles[0]),'utf8')).comment,'我的原评论');
  const note = await updateAnnotations('<!-- zos:annotations:start -->\n<!-- zos:annotations:end -->',parent);
  assert.match(note,/The carbide is \$M_6C\$/);
  const before = annotation.annotationComment;
  await action.run(11,'ANNO0001');assert.equal(annotation.annotationComment,before,'identical recognition is not appended twice');
  fail=true; await action.run(11,'ANNO0001');assert.equal(annotation.annotationComment,before);assert.equal(syncs,2);
  assert.ok(!notices.join('').includes('secret'));
  fail=false;hold=true;
  const task=action.run(11,'ANNO0001');
  await new Promise(r=>setImmediate(r));
  const count=calls;
  const duplicate=action.run(11,'ANNO0001');
  annotation.annotationComment='识别期间新增评论';release();await Promise.all([task,duplicate]);
  assert.equal(calls,count);assert.ok(annotation.annotationComment.startsWith('识别期间新增评论'));
  hold=false;annotation.annotationIsExternal=true;
  await action.run(11,'ANNO0001');assert.equal(calls,count,'external read-only annotations are rejected');
  await action.stop();await action.run(11,'ANNO0001');assert.equal(calls,count);
  console.log('✅ single annotation action, comment preservation, backup, deduplication and Markdown sync passed');
} finally {await fs.rm(dir,{recursive:true,force:true});}
