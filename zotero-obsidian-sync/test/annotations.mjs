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
    { key: 'HIGH0001', annotationType: 'highlight', annotationText: 'Original <text>\nLine two', annotationColor: '#ffd400' },
    { key: 'NOTE0001', annotationType: 'note', annotationComment: 'Method comment', annotationColor: '#ff6666' },
    { key: 'TEXT0001', annotationType: 'text', annotationComment: 'Free text', annotationColor: '#2ea8e5' },
  ];
  globalThis.Zotero = { Prefs: { get: () => undefined }, Items: { getAsync: async () => [{ key: 'PDF00001', isFileAttachment: () => true, getAnnotations: () => annotations }] } };
  const original = 'My handwritten notes\n<!-- zos:annotations:start -->\n<!-- zos:annotations:end -->\nMy ending';
  const result = await updateAnnotations(original, { getAttachments: () => [1] });
  assert.match(result, /### 创新点\n/);
  assert.match(result, /### 实验方法\n/);
  assert.match(result, /background-color: #ffd400;[^>]+>Original &lt;text&gt;<br \/>Line two/);
  assert.match(result, /border-left: 4px solid #ff6666;[^>]+>评论：Method comment/);
  const [groups, text] = result.split(/^## 添加文本$/m);
  assert.ok(!groups.includes('Free text'));
  assert.ok(text.includes('color: #2ea8e5;'));
  assert.ok(result.startsWith('My handwritten notes'));
  assert.ok(result.endsWith('My ending'));
  assert.equal(await updateAnnotations(result, { getAttachments: () => [1] }), result);
  annotations[0].annotationColor = '#ff6666';
  const recolored = await updateAnnotations(result, { getAttachments: () => [1] });
  assert.ok(!recolored.includes('### 创新点'));
  assert.equal(recolored.split('### 实验方法').length, 2);
  assert.ok(recolored.includes('background-color: #ff6666;'));
  console.log('✅ highlight, note colors, category grouping and text section tests passed');
} finally { await rm(dir, { recursive: true, force: true }); }
