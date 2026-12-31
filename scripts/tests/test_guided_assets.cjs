const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const prepare = require('../prepare-guided.cjs');

test('only the two pinned scripts and byte-identical payload enter the app', t => {
  const base = mkdtempSync(join(tmpdir(), 'installer-'));
  t.after(() => rmSync(base, {recursive: true, force: true}));
  const output = join(base, 'out');
  const scripts = ['check.sh', 'receive.sh'];
  for (const name of scripts) writeFileSync(join(base, name), '#!/usr/bin/env bash\n# ' + name);
  writeFileSync(join(base, 'other'), 'fixture');
  const file = join(base, 'installer.tar.gz');
  execFileSync('tar', ['-czf', file, ...scripts, 'other'], {cwd: base});
  assert.throws(() => prepare(file, 'f'.repeat(64), output), /checksum/);
  assert.equal(existsSync(output), false);
  const bytes = readFileSync(file);
  prepare(file, createHash('sha256').update(bytes).digest('hex'), output);
  const assets = join(output, 'easy');
  assert.deepEqual(readdirSync(assets).sort(), [...scripts, 'myclaw-easy.bin'].sort());
  assert.deepEqual(readFileSync(join(assets, 'myclaw-easy.bin')), bytes);
  for (const name of scripts) assert.deepEqual(readFileSync(join(assets, name)), readFileSync(join(base, name)));
});
