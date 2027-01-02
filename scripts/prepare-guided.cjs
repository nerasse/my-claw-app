// Verify bytes before reading any installer script. Never extract paths from the archive.
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {mkdirSync, readFileSync, rmSync, statSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');

function prepare(file, expected, output, platform) {
  if (!/^[\da-f]{64}$/.test(expected) || statSync(file).size > 10_000_000) {
    throw Error('Expected the SHA-256 of a reviewed MyClaw installer under 10 MB');
  }
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw Error('Guided installer checksum mismatch');
  }
  function tar(...args) {
    return execFileSync('tar', args, {
      input: bytes, windowsHide: true, maxBuffer: 64_000,
    });
  }
  const member = name => tar('-xzOf', '-', name);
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
  const nativeScripts = ['check.sh', 'receive.sh'];
  if (platform === '--android') {
    // Older reviewed packages have no native directory. Any native package must
    // supply exactly one of each bootstrap, even if a previous build supplied both.
    const names = tar('-tzf', '-').toString('utf8').split(/\r?\n/).filter(name => name.startsWith('native/'));
    if (names.length) {
      for (const name of nativeScripts) {
        const path = 'native/' + name;
        if (names.filter(entry => entry === path).length !== 1) throw Error('Incomplete or duplicate native bootstrap');
        entries['native-' + name] = script(path);
      }
      // The first care.py supported diagnostics only. Require an explicit
      // protocol declaration from the receiver before offering activation.
      const withCare = entries['native-receive.sh'].toString('utf8')
        .startsWith('#!/usr/bin/env bash\n# native-care-v1\n');
      if (withCare && !names.includes('native/care.py')) throw Error('Missing native care helper');
      if (names.includes('native/care.py')) {
        if (names.filter(entry => entry === 'native/care.py').length !== 1) throw Error('Duplicate native care helper');
        const helper = member('native/care.py');
        if (!/^#!\/usr\/bin\/(?:env )?python3\n/.test(helper.toString('utf8')) || helper.includes(0)) {
          throw Error('Invalid native care helper');
        }
        if (withCare) entries['native-care.py'] = helper;
      }
    }
    // Pin the maintenance code separately from the engine so a paired phone can
    // review its existing host without deploying a newer engine or a new helper.
    const files = ['manage.py', 'run.sh', 'install.sh', 'install.py', 'stack.py',
      'transfer.py', 'https.sh', 'https/proxy.sh', 'https/renew.sh', 'https/nginx.conf'];
    const hash = createHash('sha256');
    for (const name of files) hash.update(createHash('sha256').update(member(name)).digest());
    entries['check-protection.py'] = readFileSync(join(__dirname, 'check-protection.py'), 'utf8')
      .replace(/\r\n/g, '\n').replace("'@FILES@'", JSON.stringify(files)).replace('@CURRENT@', hash.digest('hex'));
  }
  const assets = join(output, 'easy');
  mkdirSync(assets, {recursive: true});
  for (const name of [...nativeScripts, 'care.py']) {
    const asset = 'native-' + name;
    if (!(asset in entries)) rmSync(join(assets, asset), {force: true});
  }
  for (const [name, data] of Object.entries(entries)) writeFileSync(join(assets, name), data);
}

if (require.main === module) prepare(...process.argv.slice(2));
module.exports = prepare;
