"""Exercise the Android preflight against a temporary simulated host."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tarfile
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


PREPARE = Path(__file__).resolve().parents[1] / 'prepare-guided.cjs'
HELPERS = ('manage.py', 'run.sh', 'install.sh', 'install.py', 'stack.py', 'transfer.py',
           'https.sh', 'https/proxy.sh', 'https/renew.sh', 'https/nginx.conf')
HOST = 'guided.example.org'


def prepare(archive, output):
    digest = sha256(archive.read_bytes()).hexdigest()
    subprocess.run(['node', PREPARE, archive, digest, output, '--android'], check=True, timeout=60)
    return (output / 'easy/check-protection.py').read_bytes()


class HostPath(type(Path())):
    # Windows lacks Unix ownership and requires special privileges to create symlinks.
    def lstat(self):
        info = super().lstat()
        return SimpleNamespace(st_uid=0, st_mode=info.st_mode & ~0o022, st_size=info.st_size)


class ProtectionCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as work:
            output = Path(work)
            archive = output / 'bundle.tar.gz'
            with tarfile.open(archive, 'w:gz') as package:
                for name in ('check.sh', 'receive.sh', *HELPERS):
                    content = b'#!/usr/bin/env bash\n' if name in ('check.sh', 'receive.sh') else name.encode()
                    member = tarfile.TarInfo(name)
                    member.size = len(content)
                    package.addfile(member, BytesIO(content))
            cls.script = prepare(archive, output)

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = HostPath(temp.name) / 'opt/myclaw-easy'
        self.tools = self.root.parent / 'myclaw-easy-tools'
        self.release = self.tools / ('build-' + 'a' * 64)
        self.current = self.release
        self.root.mkdir(parents=True)
        (self.release / 'https').mkdir(parents=True)
        self.manifest = dict(schema=1, phase='ready', host=HOST, port=18080)
        for name in HELPERS:
            (self.release / name).write_bytes(name.encode())
        self.occupied = set()
        self.account = Mock(side_effect=KeyError)

    def probe(self):
        (self.root / 'manifest').write_text(json.dumps(self.manifest))
        paths = {'/opt/myclaw-easy': self.root, '/opt/myclaw-easy-tools': self.tools}
        out = StringIO()
        with patch.dict(sys.modules, {'pwd': SimpleNamespace(getpwnam=self.account)}), \
                patch('pathlib.Path', side_effect=paths.__getitem__), \
                patch.object(HostPath, 'resolve', return_value=self.current), \
                patch.object(os.path, 'lexists', side_effect=self.occupied.__contains__), \
                patch.object(sys, 'argv', ['-', HOST]), redirect_stdout(out):
            exec(self.script, {'__name__': '__main__'})
        return out.getvalue().strip()

    def test_android_stages_a_working_preflight(self):
        self.assertNotIn(b'@FILES@', self.script)
        self.assertNotIn(b'@CURRENT@', self.script)
        self.assertNotIn(b'\r', self.script)
        self.assertEqual(self.probe(), 'READY')
        self.account.assert_called_once_with('myclaw-admin')

    def test_requires_matching_ready_manifest(self):
        for key, value in [('host', 'other.example.org'), ('port', 443), ('phase', 'new'), ('schema', 2)]:
            with self.subTest(field=key), patch.dict(self.manifest, {key: value}):
                self.assertEqual(self.probe(), 'UNSUPPORTED')

    def test_rejects_an_edited_or_missing_helper(self):
        for name in HELPERS:
            with self.subTest(file=name):
                path = self.release / name
                path.write_bytes(b'changed')
                self.assertEqual(self.probe(), 'UNSUPPORTED')
                path.write_bytes(name.encode())
        (self.release / 'manage.py').unlink()
        self.assertEqual(self.probe(), 'UNSUPPORTED')

    def test_rejects_an_untrusted_file_or_release(self):
        original = HostPath.lstat

        def metadata(path):
            return fake if path.name == 'manage.py' else original(path)

        for uid, mode, size in [(12, stat.S_IFREG | 0o600, 10), (0, stat.S_IFREG | 0o666, 10),
                                (0, stat.S_IFLNK | 0o600, 10), (0, stat.S_IFREG | 0o600, 65537)]:
            fake = SimpleNamespace(st_uid=uid, st_mode=mode, st_size=size)
            with self.subTest(uid=uid, mode=mode, size=size), patch.object(HostPath, 'lstat', metadata):
                self.assertEqual(self.probe(), 'UNSUPPORTED')
        self.current = self.root / self.release.name
        self.assertEqual(self.probe(), 'UNSUPPORTED')

    def test_pending_or_partially_removed_protection_blocks_reenrollment(self):
        for path in ('/var/lib/myclaw-guided', '/var/backups/myclaw-guided', '/home/myclaw-admin',
                     '/etc/ssh/sshd_config.d/00-myclaw-guided.conf', '/etc/systemd/system/myclaw-rollback.timer'):
            with self.subTest(path=path):
                self.occupied = {path}
                self.assertEqual(self.probe(), 'PROTECTED')
        self.occupied.clear()
        self.account.side_effect = None
        self.assertEqual(self.probe(), 'PROTECTED')
        self.account.side_effect = OSError
        self.assertEqual(self.probe(), 'UNSUPPORTED')


if __name__ == '__main__':
    unittest.main()
