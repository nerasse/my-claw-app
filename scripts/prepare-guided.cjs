// Verify bytes before reading any installer script. Never extract paths from the archive.
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {mkdirSync, readFileSync, statSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');

function prepare(file, expected, output, platform) {
  if (!/^[\da-f]{64}$/.test(expected) || statSync(file).size > 10_000_000) {
    throw Error('Expected the SHA-256 of a reviewed MyClaw installer under 10 MB');
  }
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw Error('Guided installer checksum mismatch');
  }
  function member(name) {
    return execFileSync('tar', ['-xzOf', '-', name], {
      input: bytes, windowsHide: true, maxBuffer: 64_000,
    });
  }
  function script(name) {
    const data = member(name);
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
  if (platform === '--android') {
    // Pin the maintenance code separately from the engine so a paired phone can
    // review its existing host without deploying a newer engine or a new helper.
    const files = ['manage.py', 'run.sh', 'install.sh', 'install.py', 'stack.py',
      'transfer.py', 'https.sh', 'https/proxy.sh', 'https/renew.sh', 'https/nginx.conf'];
    const hash = createHash('sha256');
    for (const name of files) hash.update(createHash('sha256').update(member(name)).digest());
    entries['check-protection.py'] = readFileSync(join(__dirname, 'check-protection.py'), 'utf8')
      .replace(/\r\n/g, '\n').replace("'@FILES@'", JSON.stringify(files)).replace('@CURRENT@', hash.digest('hex'));
  }
  mkdirSync(join(output, 'easy'), {recursive: true});
  for (const [name, data] of Object.entries(entries)) writeFileSync(join(output, 'easy', name), data);
}

if (require.main === module) prepare(...process.argv.slice(2));
module.exports = prepare;
