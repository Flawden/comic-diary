"""Boot simulation in a disposable filesystem, never a VPS reboot."""
import fcntl
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import unittest

CONFIG = Path(__file__).with_name('comic-diary-retention.conf')
LOCKS = {'/run/lock/comic-diary-deploy.lock': 0o644,
         '/run/lock/comic-diary-artifacts.lock': 0o600}


class BootConfigurationTests(unittest.TestCase):
    def test_only_the_two_approved_nontruncating_file_rules_exist(self):
        rows = [line.split() for line in CONFIG.read_text().splitlines() if line.strip() and not line.startswith('#')]
        self.assertEqual(len(rows), 2)
        self.assertEqual({row[1]: int(row[2], 8) for row in rows}, LOCKS)
        for row in rows:
            self.assertEqual(row[0], 'f')  # No f+, r/R, cleanup age or truncation.
            self.assertEqual(row[3:], ['root', 'root', '-', '-'])


@unittest.skipUnless(shutil.which('systemd-tmpfiles') and os.geteuid() == 0, 'Isolated root environment with real systemd-tmpfiles')
class BootFilesystemTests(unittest.TestCase):
    def test_boot_creation_repetition_active_lock_and_recreation_after_reboot(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            config = root / 'etc/tmpfiles.d' / CONFIG.name
            config.parent.mkdir(parents=True)
            config.write_bytes(CONFIG.read_bytes())
            (root / 'etc/passwd').write_text('root:x:0:0:root:/root:/bin/sh\n')
            (root / 'etc/group').write_text('root:x:0:\n')
            persistent = root / 'opt/synthetic-backup'
            persistent.parent.mkdir()
            persistent.write_bytes(b'preserved backup sentinel')
            def boot():
                result = subprocess.run(['systemd-tmpfiles', '--root=' + str(root), '--create', '--boot', CONFIG.name],
                                        capture_output=True, text=True, timeout=30)
                self.assertEqual(result.returncode, 0, result.stderr)
                for name, mode in LOCKS.items():
                    info = (root / name.lstrip('/')).lstat()
                    self.assertTrue(stat.S_ISREG(info.st_mode))
                    self.assertEqual(stat.S_IMODE(info.st_mode), mode)
                    self.assertEqual((info.st_uid, info.st_gid), (0, 0))
            boot()
            lock = root / 'run/lock/comic-diary-artifacts.lock'
            lock.write_bytes(b'nontruncation sentinel')
            inode = lock.stat().st_ino
            with lock.open('rb') as held:
                fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
                boot()
                self.assertEqual(lock.stat().st_ino, inode)
                self.assertEqual(lock.read_bytes(), b'nontruncation sentinel')
                with lock.open('rb') as other:
                    with self.assertRaises(BlockingIOError):
                        fcntl.flock(other, fcntl.LOCK_EX | fcntl.LOCK_NB)
            # Simulate the disappearance of only these volatile test files.
            for name in LOCKS:
                path = root / name.lstrip('/')
                self.assertTrue(path.is_relative_to(root))
                path.unlink()
            boot()
            self.assertEqual(persistent.read_bytes(), b'preserved backup sentinel')
