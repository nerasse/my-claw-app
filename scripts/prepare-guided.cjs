// Verify bytes before reading any installer script. Never extract paths from the archive.
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {mkdirSync, readFileSync, statSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');

function prepare(file, expected, output) {
  if (!/^[\da-f]{64}$/.test(expected) || statSync(file).size > 10_000_000) {
    throw Error('Expected the SHA-256 of a reviewed MyClaw installer under 10 MB');
  }
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw Error('Guided installer checksum mismatch');
  }
  function script(name) {
    const data = execFileSync('tar', ['-xzOf', '-', name], {
      input: bytes, windowsHide: true, maxBuffer: 64_000,
    });
    if (!data.toString('utf8').startsWith('#!/usr/bin/env bash\n') || data.includes(0)) {
      throw Error('Invalid bootstrap script');
    }
    return data;
  }
  // aapt removes the suffix and expands any .gz asset, breaking the transfer checksum.
  const entries = {
    'check.sh': script('check.sh'),
    'receive.sh': script('receive.sh'),
    'myclaw-easy.bin': bytes,
  };
  mkdirSync(join(output, 'easy'), {recursive: true});
  for (const [name, data] of Object.entries(entries)) writeFileSync(join(output, 'easy', name), data);
}

if (require.main === module) prepare(...process.argv.slice(2));
module.exports = prepare;
