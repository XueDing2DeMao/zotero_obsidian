import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const dir=await mkdtemp(join(tmpdir(),'zos-script-layout-'));
try {
  await build({entryPoints:['src/vision/scriptLayout.ts'],bundle:true,format:'esm',outfile:join(dir,'layout.mjs')});
  const {scriptHints,restoreVerifiedScripts}=await import(pathToFileURL(join(dir,'layout.mjs')));
  const run=(str,x,y,size,width)=>({str,transform:[size,0,0,size,x,y],width});
  // Same small baseline displacement as the actual Xu paper (not an exaggerated mock).
  const runs=[run('The M',0,100,8.5,20),run('6',20,98.8,5.7,3),run('C carbide.',23,100,8.5,40)];
  const rects=[[0,90,100,115]];
  const hints=scriptHints(runs,rects);
  assert.deepEqual(hints,[{plain:'M6C',latex:'M_{6}C',kind:'sub',count:1,repair:true}]);
  assert.equal(restoreVerifiedScripts('The M6C carbide.',hints),'The $M_{6}C$ carbide.');
  assert.equal(restoreVerifiedScripts('The $M6C$ carbide.',hints),'The $M_{6}C$ carbide.');
  for(const formatted of ['The $M_6C$ carbide.','The $M_{6}C$ carbide.','M<sub>6</sub>C','M₆C','$$M_{6}C$$','\\(M_{6}C\\)']) {
    assert.equal(restoreVerifiedScripts(formatted,hints),formatted,'already formatted output must not be double wrapped');
  }
  assert.equal(restoreVerifiedScripts('XM6C M6C2',hints),'XM6C M6C2','do not change substrings');
  assert.deepEqual(scriptHints([run('M6C',0,100,8.5,20)],rects),[],'plain text is not geometric evidence');
  assert.deepEqual(scriptHints([runs[0],run('6',20,100,5.7,3),runs[2]],rects),[],'small but on-baseline number is not a subscript');
  assert.deepEqual(scriptHints(runs,[[200,90,300,115]]),[],'exclude unselected content');
  assert.deepEqual(scriptHints(runs.map(r=>({...r,transform:[0,8.5,-8.5,0,r.transform[4],r.transform[5]]})),rects),[],'rotated text falls back to vision');
  const mixed=scriptHints([...runs,run(' M6C normal',70,100,8.5,40)],[[0,90,150,115]]);
  assert.equal(mixed[0].repair,false,'mixed ordinary and subscript occurrences are ambiguous');
  assert.equal(restoreVerifiedScripts('M6C',mixed),'M6C');
  const superscript=scriptHints([run('x',0,100,10,5),run('2',5,104,6,3)],rects);
  assert.equal(superscript[0].kind,'sup');
  assert.equal(superscript[0].repair,false,'leave exponent vs citation distinction to vision');
  const water=scriptHints([run('H',0,100,10,5),run('2',5,98,6,3),run('O',8,100,10,6)],rects);
  assert.equal(restoreVerifiedScripts('H2O',water),'$H_{2}O$');
  console.log('✅ subtle subscript geometry, formula repair, ambiguity, selection and existing formatting tests passed');
} finally {await rm(dir,{recursive:true,force:true});}
