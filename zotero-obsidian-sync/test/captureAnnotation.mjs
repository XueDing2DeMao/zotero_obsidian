import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await mkdtemp(join(tmpdir(), 'zos-capture-'));
try {
  await build({entryPoints:['src/vision/captureAnnotation.ts'],bundle:true,format:'esm',platform:'browser',outfile:join(dir,'capture.mjs')});
  const {captureAnnotationImages} = await import(pathToFileURL(join(dir,'capture.mjs')));
  let listener, frames=0, live=0, peak=0, removals=0, error=false, reads=0;
  const source=Uint8Array.from([37,80,68,70]);
  globalThis.IOUtils={stat:async()=>({size:source.length}),read:async()=>{reads++;return source;}};
  const win={btoa,addEventListener:(type,fn)=>{listener=fn;},removeEventListener:()=>{listener=undefined;},document:{
    createElementNS:()=>{
      frames++;live++;peak=Math.max(peak,live);
      const frame={style:{},setAttribute(){},contentDocument:{documentURI:'chrome://obsidian-sync/content/pdf-capture/index.html'},addEventListener(type,fn){this.load=fn;},remove(){live--;removals++;}};
      frame.contentWindow={postMessage:payload=>{
        const request=JSON.parse(payload);assert.equal(request.pdf,btoa('%PDF'));assert.equal(request.regions[0].pageIndex,0);
        // Ignore spoofed replies from any other window.
        listener({source:{},data:JSON.stringify({type:'capture-error'})});
        setImmediate(()=>listener({source:frame.contentWindow,data:JSON.stringify(error?{type:'capture-error',code:'password'}:{type:'capture-result',images:request.regions.map(()=> 'data:image/png;base64,abcd')})}));
      }};
      return frame;
    },documentElement:{appendChild:frame=>frame.load()},
  }};
  globalThis.Zotero={getMainWindow:()=>win};
  const attachment={getFilePathAsync:async()=>'/fixture.pdf'};
  const position=JSON.stringify({pageIndex:0,rects:[[1,2,10,20]],nextPageRects:[[2,3,20,30]]});
  const results=await Promise.all([captureAnnotationImages(attachment,position),captureAnnotationImages(attachment,position)]);
  assert.equal(results[0].length,2);assert.equal(frames,2);assert.equal(peak,1,'capture jobs serialize');assert.equal(live,0);assert.equal(removals,2);assert.equal(listener,undefined);
  error=true;
  await assert.rejects(captureAnnotationImages(attachment,position),/已加密/);
  assert.equal(live,0);assert.equal(listener,undefined);
  error=false;
  await captureAnnotationImages(attachment,position); // failures must not poison the queue
  await assert.rejects(captureAnnotationImages(attachment,'{}'),/坐标/);
  const before=reads;
  IOUtils.stat=async()=>({size:65*1024*1024});
  await assert.rejects(captureAnnotationImages(attachment,position),/64 MB/);
  assert.equal(reads,before,'oversized PDF is not read');
  console.log('✅ independent capture queue, cross-page regions, message source validation, errors and cleanup passed');
} finally {await rm(dir,{recursive:true,force:true});}
