import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('build', { recursive: true, force: true });
mkdirSync('build/content/scripts', { recursive: true });

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  loader: { '.css': 'text', '.png': 'dataurl' },
  format: 'iife',
  target: 'firefox128',
  platform: 'browser',
  outfile: 'build/content/scripts/main.js',
  sourcemap: false,
  minify: false,
  legalComments: 'none',
  logLevel: 'info',
});

for (const f of ['manifest.json', 'bootstrap.js', 'prefs.js', 'preferences.xhtml']) {
  cpSync(f, `build/${f}`);
}
cpSync('content/pdf-capture', 'build/content/pdf-capture', { recursive: true });
cpSync('../docs/致谢.md', 'build/CREDITS.md');
mkdirSync('build/licenses', { recursive: true });
cpSync('node_modules/yaml/LICENSE', 'build/licenses/yaml-LICENSE');
cpSync('locale', 'build/locale', { recursive: true });
cpSync('content/icons', 'build/content/icons', { recursive: true });
await build({ entryPoints: ['src/vision/scriptLayout.ts'], bundle: true, format: 'esm',
  target: 'firefox128', outfile: 'build/content/pdf-capture/script-layout.mjs' });
for (const file of ['pdf.mjs', 'pdf.worker.mjs']) {
  cpSync(`node_modules/pdfjs-dist/build/${file}`, `build/content/pdf-capture/${file}`);
}
for (const dir of ['cmaps', 'standard_fonts']) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `build/content/pdf-capture/${dir}`, { recursive: true });
}
cpSync('node_modules/pdfjs-dist/LICENSE', 'build/content/pdf-capture/PDFJS-LICENSE');
console.log('build/ ready — zip it with: npm run xpi');
