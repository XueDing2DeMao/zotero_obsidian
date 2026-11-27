import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const dir = await mkdtemp(join(tmpdir(), 'zos-colors-'));
try {
  await build({ entryPoints: ['src/engine/annotations.ts'], bundle: true, format: 'esm', platform: 'browser', outfile: join(dir, 'annotations.mjs') });
  const { updateAnnotations } = await import(pathToFileURL(join(dir, 'annotations.mjs')));
  const annotations = [
    { key: 'HIGH0001', annotationType: 'highlight', annotationText: 'Original <text>\nLine two', annotationColor: '#ffd400', annotationComment: 'Comment\nnext', dateAdded: '2024-04-28T20:44:00Z', annotationPageLabel: '1', getTags: () => [{tag: 'test'}] },
    { key: 'NOTE0001', annotationType: 'note', annotationComment: 'Method comment', annotationColor: '#ff6666' },
    { key: 'TEXT0001', annotationType: 'text', annotationComment: 'Free text', annotationColor: '#2ea8e5' },
  ];
  globalThis.Zotero = { Prefs: { get: () => undefined }, Items: { getAsync: async () => [{ key: 'PDF00001', isFileAttachment: () => true, getAnnotations: () => annotations }] } };
  const original = 'My handwritten notes\n<!-- zos:annotations:start -->\n<!-- zos:annotations:end -->\nMy ending';
  const result = await updateAnnotations(original, { getAttachments: () => [1], getCreators: () => [{lastName:'Miner', creatorType:'author'}, {lastName:'Two', creatorType:'author'}, {lastName:'Three', creatorType:'author'}], getField: () => '1986' });
  assert.match(result, /### 创新点\n/);
  assert.match(result, /^> Comment<br \/>next$/m);
  assert.match(result, /^> #test$/m);
  assert.match(result, /^> \(\[Miner et al\., 1986, p1\]/m);
  assert.match(result, /^> <span style="font-size:12px; color: #bdbdbd">2024-04-/m);
  assert.ok(!result.includes('评论：'));
  assert.ok(!result.includes('**标签**'));
  assert.equal(result.split('<!-- zos:annotation -->').length - 1, 3, 'each annotation has a separate quote');
  assert.equal(result.split('font-size:12px').length - 1, 1, 'missing timestamps are omitted');
  assert.ok(result.includes('>\n> #test\n>\n> (['));
  assert.match(result, /### 实验方法\n/);
  assert.match(result, /background-color: #ffd40080">Original &lt;text&gt;<br \/>Line two/);
  assert.match(result, /^> Method comment$/m);
  const [groups, text] = result.split(/^## 添加文本$/m);
  assert.ok(!groups.includes('Free text'));
  assert.ok(text.includes('color: #2ea8e5'));
  assert.ok(result.startsWith('My handwritten notes'));
  assert.ok(result.endsWith('My ending'));
  assert.equal(await updateAnnotations(result, { getAttachments: () => [1], getCreators: () => [{lastName:'Miner', creatorType:'author'}, {lastName:'Two', creatorType:'author'}, {lastName:'Three', creatorType:'author'}], getField: () => '1986' }), result);
  annotations[0].annotationColor = '#ff6666';
  const recolored = await updateAnnotations(result, { getAttachments: () => [1], getCreators: () => [{lastName:'Miner', creatorType:'author'}, {lastName:'Two', creatorType:'author'}, {lastName:'Three', creatorType:'author'}], getField: () => '1986' });
  assert.ok(!recolored.includes('### 创新点'));
  assert.equal(recolored.split('### 实验方法').length, 2);
  assert.ok(recolored.includes('background-color: #ff666680'));
  Zotero.CreatorTypes = { getName: id => ({1:'author', 2:'editor'})[id] };
  const citation = creators => updateAnnotations(original, {
    getAttachments: () => [1], getCreators: () => creators,
    getField: field => field === 'date' ? '2018' : 'Full article title',
  });
  assert.match(await citation([{lastName:'Editor',creatorTypeID:2},{lastName:'Miner',creatorTypeID:1},{lastName:'Smith',creatorTypeID:1}]), /\[Miner et al\., 2018, p1\]/);
  assert.match(await citation([{lastName:'Miner',creatorType:'author'}]), /\[Miner, 2018, p1\]/);
  assert.match(await citation([{lastName:'王',firstName:'小明',creatorType:'author'}]), /\[王小明, 2018, p1\]/);
  for (const creators of [[], [{lastName:'Editor',creatorTypeID:2}]]) {
    const missing = await citation(creators);
    assert.match(missing, /\[Full article title, 2018, p1\]/);
    const filled = await updateAnnotations(missing, {
      getAttachments: () => [1], getCreators: () => [{lastName:'Miner',creatorType:'author'}, {lastName:'Smith',creatorType:'author'}],
      getField: field => field === 'date' ? '2018' : 'Full article title',
    });
    assert.match(filled, /\[Miner et al\., 2018, p1\]/);
    assert.ok(!filled.includes('Full article title'));
    assert.ok(filled.startsWith('My handwritten notes'));
    assert.ok(filled.includes('page=1&annotation=HIGH0001'));
    assert.ok(missing.includes('zotero://open-pdf/library/items/PDF00001?page=1&annotation=HIGH0001'));
  }
  annotations[0].annotationText='The $M_{6}C$ carbide.\n\n$$\nx_i^2 = 1\n$$';
  annotations[0].annotationComment='User math $y_i$';
  const mathSource=annotations[0].annotationText;
  const mathItem={getAttachments:()=>[1]};
  for(const color of ['#ffd400','#ff6666','#123456']) {
    annotations[0].annotationColor=color;
    const colored=await updateAnnotations(original,mathItem);
    assert.ok(colored.includes('$\\bbox[0px,background-color:'+color+'80]{M_{6}C}$'));
    assert.ok(colored.includes('> $$\n> \\bbox[0px,background-color:'+color+'80]{x_i^2 = 1\n> }\n> $$'));
    assert.ok(colored.includes('User math $y_i$'),'comments do not inherit excerpt color');
    assert.equal(annotations[0].annotationText,mathSource,'export does not alter Zotero text');
    assert.equal(await updateAnnotations(colored,mathItem),colored,'repeat sync never nests color wrappers');
  }
  annotations[0].annotationColor='invalid';
  const noColor=await updateAnnotations(original,mathItem);
  assert.ok(noColor.includes('$M_{6}C$'));
  assert.ok(!noColor.includes('\\bbox['),'invalid color is never inserted into LaTeX');
  console.log('✅ highlight, note colors, category grouping and text section tests passed');
} finally { await rm(dir, { recursive: true, force: true }); }
