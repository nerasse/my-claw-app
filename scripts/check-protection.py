"""Read-only preflight sent over the pinned SSH session, before running an existing helper."""
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import stat
import sys

FILES = '@FILES@'
# The first guided Android package shipped before enrollment was available in Settings.
LEGACY_224 = '237b1644e7c74592f4112111843a2a4f3ecd6b7b021c4b760507a88c6b8558be'
CURRENT = '@CURRENT@'


def trusted(path, directory=False):
    mode = path.lstat()
    kind = stat.S_ISDIR if directory else stat.S_ISREG
    if mode.st_uid != 0 or mode.st_mode & 0o022 or not kind(mode.st_mode):
        raise ValueError()
    if not directory and mode.st_size > 65536:
        raise ValueError()


def check(host):
    root = Path('/opt/myclaw-easy')
    tools = Path('/opt/myclaw-easy-tools')
    for folder in (root.parent, root, tools):
        trusted(folder, True)
    trusted(root / 'manifest')
    data = json.loads((root / 'manifest').read_bytes())
    if (data.get('schema'), data.get('host'), data.get('port'), data.get('phase')) != (1, host, 18080, 'ready'):
        return 'UNSUPPORTED'
    release = (tools / 'current').resolve(strict=True)
    if release.parent != tools or not re.fullmatch('build-[0-9a-f]{64}', release.name):
        return 'UNSUPPORTED'
    trusted(release, True)
    trusted(release / 'https', True)
    digest = hashlib.sha256()
    for name in FILES:
        path = release / name
        trusted(path)
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    if digest.hexdigest() not in (CURRENT, LEGACY_224):
        return 'UNSUPPORTED'
    # Never displace a trial, another phone's key or a half-rolled-back enrollment.
    for path in ('/var/lib/myclaw-guided', '/var/backups/myclaw-guided', '/home/myclaw-admin',
                 '/usr/local/sbin/myclaw-guided', '/etc/sudoers.d/myclaw-guided',
                 '/etc/ssh/sshd_config.d/00-myclaw-guided.conf', '/etc/apt/apt.conf.d/52myclaw-guided',
                 '/etc/systemd/system/myclaw-firewall.service', '/etc/systemd/system/myclaw-backup.timer',
                 '/etc/systemd/system/myclaw-rollback.timer', '/etc/systemd/system/myclaw-backup.service',
                 '/etc/systemd/system/myclaw-rollback.service'):
        if os.path.lexists(path):
            return 'PROTECTED'
    try:
        pwd.getpwnam('myclaw-admin')
    except KeyError:
        return 'READY'
    return 'PROTECTED'


if __name__ == '__main__':
    try:
        print(check(sys.argv[1]))
    except (OSError, ValueError, AttributeError):
        print('UNSUPPORTED')
