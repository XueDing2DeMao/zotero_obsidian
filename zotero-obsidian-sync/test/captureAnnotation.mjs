import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await mkdtemp(join(tmpdir(), 'zos-capture-'));
try {
  await build({entryPoints:['src/vision/captureAnnotation.ts'],bundle:true,format:'esm',platform:'browser',outfile:join(dir,'capture.mjs')});
  const {captureAnnotationImages} = await import(pathToFileURL(join(dir,'capture.mjs')));
  let listener, frames=0, live=0, peak=0, removals=0, error=false, reads=0, silence='';
  const source=Uint8Array.from([37,80,68,70]);
  globalThis.IOUtils={stat:async()=>({size:source.length}),read:async()=>{reads++;return source;}};
  const win={btoa,crypto:{randomUUID},addEventListener:(type,fn)=>{listener=fn;},removeEventListener:()=>{listener=undefined;},document:{
    createElementNS:()=>{
      frames++;live++;peak=Math.max(peak,live);
      const frame={style:{},setAttribute(name,value){if(name==='src'){this.contentDocument.documentURI=value;this.token=value.split('#')[1];}},contentDocument:{documentURI:''},addEventListener(type,fn){this.load=fn;},remove(){live--;removals++;}};
      frame.contentWindow={postMessage:payload=>{
        const request=JSON.parse(payload);assert.equal(request.pdf,btoa('%PDF'));assert.equal(request.regions[0].pageIndex,0);
        // Ignore spoofed replies from any other window.
        listener({source:{},data:JSON.stringify({type:'capture-error',token:request.token})});
        listener({source:null,data:JSON.stringify({type:'capture-error',token:'wrong-token'})});
        if(silence==='result') return;
        setImmediate(()=>listener({source:null,data:JSON.stringify(error?{type:'capture-error',token:request.token,code:error===true?'password':error}:{type:'capture-result',token:request.token,images:request.regions.map(()=> 'data:image/png;base64,abcd')})}));
      }};
      return frame;
    },documentElement:{appendChild:frame=>silence==='ready'?undefined:listener({source:null,data:JSON.stringify({type:'capture-ready',token:frame.token})})},
  }};
  globalThis.Zotero={getMainWindow:()=>win};
  const attachment={getFilePathAsync:async()=>'/fixture.pdf'};
  const position=JSON.stringify({pageIndex:0,rects:[[1,2,10,20]],nextPageRects:[[2,3,20,30]]});
  const results=await Promise.all([captureAnnotationImages(attachment,position),captureAnnotationImages(attachment,position)]);
  assert.equal(results[0].images.length,2);assert.equal(frames,2);assert.equal(peak,1,'capture jobs serialize');assert.equal(live,0);assert.equal(removals,2);assert.equal(listener,undefined);
  error=true;
  await assert.rejects(captureAnnotationImages(attachment,position),/已加密/);
  assert.equal(live,0);assert.equal(listener,undefined);
  error='module';
  await assert.rejects(captureAnnotationImages(attachment,position),/初始化失败/);
  error=false;
  const originalTimeout=globalThis.setTimeout;
  try {
    globalThis.setTimeout=fn=>originalTimeout(fn,1);
    silence='ready';await assert.rejects(captureAnnotationImages(attachment,position),/组件加载超时/);
    silence='result';await assert.rejects(captureAnnotationImages(attachment,position),/区域处理超时/);
    assert.equal(live,0);assert.equal(listener,undefined);
  } finally {globalThis.setTimeout=originalTimeout;silence='';}
  await captureAnnotationImages(attachment,position); // failures must not poison the queue
  await assert.rejects(captureAnnotationImages(attachment,'{}'),/坐标/);
  const before=reads;
  IOUtils.stat=async()=>({size:65*1024*1024});
  await assert.rejects(captureAnnotationImages(attachment,position),/64 MB/);
  assert.equal(reads,before,'oversized PDF is not read');
  console.log('✅ independent capture queue, cross-page regions, message source validation, errors and cleanup passed');
} finally {await rm(dir,{recursive:true,force:true});}
