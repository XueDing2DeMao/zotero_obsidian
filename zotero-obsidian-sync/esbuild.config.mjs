import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('build', { recursive: true, force: true });
mkdirSync('build/content/scripts', { recursive: true });

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  loader: { '.css': 'text' },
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
console.log('build/ ready — zip it with: npm run xpi');
