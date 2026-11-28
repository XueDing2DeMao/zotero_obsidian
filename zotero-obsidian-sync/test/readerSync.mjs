import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const {outputFiles} = await build({
  stdin: {contents: "export * from './src/readerSync'; export * from './src/syncNotices';", resolveDir:process.cwd()},
  bundle:true, format:'esm', write:false, loader:{'.png':'dataurl'},
});
const {ReaderSync, SyncNotices} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const {window} = new JSDOM('<div class="toolbar"><div class="center tools"></div></div>');
const doc = window.document;
let toolbar;
let closeEnabled = true;
const actions = [];
globalThis.Zotero = {
  Prefs:{get: () => closeEnabled}, getMainWindow: () => window, getMainWindows: () => [],
  Reader:{registerEventListener: (_, f) => {toolbar = f;}, unregisterEventListener: (_, f) => assert.equal(f,toolbar)},
  Notifier:{registerObserver: () => 'observer', unregisterObserver: id => assert.equal(id,'observer')},
};
mock.timers.enable({apis:['setTimeout']});
try {
  const opened = [];
  const sync = new ReaderSync(async (id, manual) => {actions.push([id,manual]); return '已同步';},
    reader => opened.push(reader.itemID));
  sync.start('test');
  const render = type => toolbar({reader:{itemID:101,type,tabID:'reader-a',_window:window},doc});
  render('epub');
  assert.equal(doc.querySelector('.zos-sync-current-pdf'), null);
  render('pdf'); render('pdf');
  const buttons = doc.querySelectorAll('.toolbar .center .zos-sync-current-pdf');
  assert.equal(buttons.length,1);
  assert.match(buttons[0].querySelector('img').src,/^data:image\/png;base64,/);
  const button = buttons[0];
  assert.equal(doc.querySelectorAll('.toolbar .center button').length, 1);
  assert.ok(opened.length > 0 && opened.every(id => id === 101));
  assert.equal(button.title, '同步当前文献到 Obsidian');
  assert.equal(button.hasAttribute('aria-haspopup'), false);
  assert.deepEqual(actions, [], 'opening a PDF does not sync');
  button.focus(); button.click(); button.click();
  assert.equal(doc.querySelector('menupopup'), null);
  assert.equal(button.getAttribute('aria-busy'), 'true');
  mock.timers.tick(1500);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(actions, [[101,true]]);
  assert.equal(doc.activeElement, button);

  sync.notify('select','tab',['reader-a']);
  mock.timers.tick(2000);
  assert.equal(actions.length,1);
  sync.notify('close','tab',['reader-a']);
  sync.notify('add','tab',['reader-a'], {'reader-a':{type:'reader-unloaded',itemID:101}});
  mock.timers.tick(2000);
  assert.equal(actions.length,1, 'Zotero releasing an idle tab is not a user close');
  sync.notify('close','tab',['reader-a']);
  mock.timers.tick(2000);
  assert.deepEqual(actions.at(-1),[101,false]);

  render('pdf');
  sync.notify('close','tab',['reader-a']);
  closeEnabled=false;
  mock.timers.tick(2000);
  assert.equal(actions.length,2,'a disabled close trigger cancels pending work');
  closeEnabled=true;
  render('pdf'); sync.notify('close','tab',['reader-a']); button.click(); sync.stop();
  mock.timers.tick(2000);
  assert.equal(actions.length,2);
  assert.equal(doc.querySelector('.zos-sync-current-pdf'),null);

  const notices=new SyncNotices();
  const report={errors:[],created:1,updated:0,unchanged:0};
  const messages=()=>[...doc.querySelectorAll('#zos-sync-notices > div')].map(n=>n.textContent);
  const input=doc.body.appendChild(doc.createElement('input'));input.focus();
  await notices.run('论文 A',async()=>report);
  assert.deepEqual(messages(),['开始同步 · 论文 A','同步完成 · 论文 A（新建 1，更新 0，无变化 0）']);
  assert.equal(doc.activeElement,input);
  mock.timers.tick(4000);
  assert.equal(doc.getElementById('zos-sync-notices'),null);
  await assert.rejects(notices.run('论文 B',async()=>{throw new Error('笔记库不可写');}));
  assert.deepEqual(messages(),['开始同步 · 论文 B','同步失败 · 笔记库不可写']);
  notices.stop();
  assert.deepEqual(messages(),[]);
  console.log('✅ PDF toolbar, close vs idle unload, independent settings, two non-focusing sync notifications and cleanup passed');
} finally {
  mock.timers.reset();
  window.close();
}
