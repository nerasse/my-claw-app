const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {mkdirSync, mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync} = require('node:fs');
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

const docker = ['check.sh', 'receive.sh'];
const native = ['native/check.sh', 'native/receive.sh'];
const maintenance = ['manage.py', 'run.sh', 'install.sh', 'install.py', 'stack.py',
  'transfer.py', 'https.sh', 'https/proxy.sh', 'https/renew.sh', 'https/nginx.conf'];

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'guided-'));
  t.after(() => rmSync(base, {recursive: true, force: true}));
  for (const dir of ['native', 'https']) mkdirSync(join(base, dir));
  for (const name of [...docker, ...native]) writeFileSync(join(base, name), '#!/usr/bin/env bash\n# ' + name);
  for (const name of maintenance) writeFileSync(join(base, name), name);
  const output = join(base, 'out');
  const file = join(base, 'installer.tar.gz');
  function stage(extra, platform = '--android') {
    execFileSync('tar', ['-czf', file, ...docker, ...maintenance, ...extra], {cwd: base});
    const bytes = readFileSync(file);
    prepare(file, createHash('sha256').update(bytes).digest('hex'), output, platform);
    return bytes;
  }
  return {base, assets: join(output, 'easy'), stage};
}

test('Android stages both reviewed bootstraps and drops them when rebuilding with a legacy package', t => {
  const {base, assets, stage} = fixture(t);
  const common = [...docker, 'myclaw-easy.bin', 'check-protection.py'];
  const current = stage(native);
  assert.deepEqual(readdirSync(assets).sort(), [...common, 'native-check.sh', 'native-receive.sh'].sort());
  for (const name of [...docker, ...native]) {
    assert.deepEqual(readFileSync(join(assets, name.replace('/', '-'))), readFileSync(join(base, name)));
  }
  assert.deepEqual(readFileSync(join(assets, 'myclaw-easy.bin')), current);
  const probe = readFileSync(join(assets, 'check-protection.py'));
  const legacy = stage([]);
  assert.deepEqual(readdirSync(assets).sort(), common.sort());
  assert.deepEqual(readFileSync(join(assets, 'myclaw-easy.bin')), legacy);
  assert.deepEqual(readFileSync(join(assets, 'check-protection.py')), probe);
});

test('Android refuses partial, duplicate or invalid native scripts before staging', t => {
  const {base, assets, stage} = fixture(t);
  for (const extra of [[native[0]], [native[1]], [...native, native[0]]]) {
    assert.throws(() => stage(extra), /Incomplete or duplicate native bootstrap/);
  }
  writeFileSync(join(base, native[1]), '#!/usr/bin/env bash\ninvalid\0');
  assert.throws(() => stage(native), /Invalid bootstrap script/);
  assert.equal(existsSync(assets), false);
});

test('iOS staging ignores native bootstraps in a dual-runtime package', t => {
  const {assets, stage} = fixture(t);
  const bytes = stage(native, '--ios');
  assert.deepEqual(readdirSync(assets).sort(), [...docker, 'myclaw-easy.bin'].sort());
  assert.deepEqual(readFileSync(join(assets, 'myclaw-easy.bin')), bytes);
});
