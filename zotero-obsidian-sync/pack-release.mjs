import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const releases = 'https://github.com/XueDing2DeMao/zotero_obsidian/releases';
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const archive = `${pkg.name}.xpi`;
const manifest = JSON.parse(execFileSync('unzip', ['-p', archive, 'manifest.json'], { encoding: 'utf8' }));
const { version } = manifest;
const { id, update_url, strict_min_version, strict_max_version } = manifest.applications.zotero;
assert.equal(version, pkg.version, 'XPI and package versions must match');
assert.equal(update_url, `${releases}/latest/download/updates.json`);
assert.ok(id && strict_min_version && strict_max_version, 'Missing Zotero ID or compatibility range');

const tag = `v${version}`;
const filename = `${pkg.name}-${tag}.xpi`;
const bytes = readFileSync(archive);
const update = {
  version,
  update_link: `${releases}/download/${tag}/${filename}`,
  update_hash: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
  applications: { zotero: { strict_min_version, strict_max_version } },
};

const directory = join('dist', tag);
mkdirSync(directory, { recursive: true });
writeFileSync(join(directory, filename), bytes);
writeFileSync(join(directory, 'updates.json'), JSON.stringify({ addons: { [id]: { updates: [update] } } }, null, 2) + '\n');
console.log(`Release assets: ${directory}/${filename} and ${directory}/updates.json`);
