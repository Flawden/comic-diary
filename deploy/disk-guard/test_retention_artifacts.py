import copy
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import tarfile
import tempfile
import unittest
from retention_artifacts import clean_media_copies, busy, file_hash
from retention_policy import MANAGED

NOW = dt.datetime(2026, 12, 2, 12, tzinfo=dt.timezone.utc)
OP = '12345678-1234-4234-8234-123456789abc'


@unittest.skipUnless(hasattr(os, 'O_NOFOLLOW') and getattr(shutil.rmtree, 'avoids_symlink_attacks', False), 'Linux isolated filesystem tests')
class ArtifactTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.scratch, self.backups = root / 'scratch', root / 'backups'
        self.operation, self.bundle = self.scratch / OP, self.backups / 'verified'
        self.operation.mkdir(parents=True, mode=0o700)
        self.bundle.mkdir(parents=True)
        (self.operation / '.managed.json').write_text(json.dumps({'managedBy': MANAGED, 'id': OP}))
        for folder in ('captured-media', 'restored-media'):
            path = self.operation / folder
            path.mkdir()
            (path / 'scene.webp').write_bytes(b'preserved media bytes')
        with tarfile.open(self.bundle / 'media.tar.gz', 'w:gz') as archive:
            archive.add(self.operation / 'captured-media/scene.webp', arcname='scene.webp')
        (self.bundle / 'database.dump').write_bytes(b'PGDMP synthetic')
        (self.bundle / 'media-manifest.json').write_text(json.dumps({'scene.webp': hashlib.sha256(b'preserved media bytes').hexdigest()}))
        (self.bundle / 'restore-report.json').write_text(json.dumps({'status': 'PASS', 'requiresExpandedMedia': False, 'operationId': OP}))
        (self.bundle / 'SHA256SUMS').write_text(file_hash(self.bundle / 'database.dump') + '  database.dump\n' + file_hash(self.bundle / 'media.tar.gz') + '  media.tar.gz\n')
        self.record = {'managedBy': MANAGED, 'id': OP, 'purpose': 'full-restore', 'state': 'SUCCEEDED', 'keep': False,
                       'createdAt': '2026-12-01T10:00:00Z', 'expiresAt': '2026-12-01T11:00:00Z',
                       'bundle': {'root': str(self.bundle), 'hashes': {p.name: file_hash(p) for p in self.bundle.iterdir()}}}
        self.saved = {p.name: p.read_bytes() for p in self.bundle.iterdir()}

    def tearDown(self):
        self.temp.cleanup()

    def clean(self, **overrides):
        args = dict(record=self.record, now=NOW, docker_sources=[], scratch=self.scratch,
                    bundle_root=self.backups, dry_run=False, busy_check=lambda *args: False)
        args.update(overrides)
        return clean_media_copies(**args)

    def test_only_verified_expanded_copies_are_removed_and_bundle_bytes_stay_exact(self):
        result = self.clean()
        self.assertEqual(result['action'], 'REMOVED')
        self.assertEqual(len(result['removed']), 2)
        self.assertTrue((self.operation / '.managed.json').exists())
        self.assertEqual({p.name: p.read_bytes() for p in self.bundle.iterdir()}, self.saved)
        self.assertEqual(self.clean()['action'], 'ALREADY_CLEAN')

    def test_dry_run_changes_no_file(self):
        result = self.clean(dry_run=True)
        self.assertEqual(result['action'], 'WOULD_DELETE')
        self.assertTrue((self.operation / 'captured-media/scene.webp').exists())

    def test_interrupted_removal_of_part_of_a_copy_resumes_without_recreating_files(self):
        (self.operation / 'captured-media/scene.webp').unlink()
        result = self.clean()
        self.assertEqual(result['action'], 'REMOVED')
        self.assertEqual({p.name: p.read_bytes() for p in self.bundle.iterdir()}, self.saved)

    def test_unknown_historical_record_is_kept(self):
        for patch in ({'managedBy': 'unknown'}, {'id': '../../backup'}, {'purpose': 'historical-image-export'}):
            self.assertEqual(self.clean(record={**self.record, **patch})['action'], 'KEEP')

    def test_running_pinned_and_unexpired_operation_are_kept(self):
        for patch in ({'state': 'RUNNING'}, {'keep': True}, {'expiresAt': '2099-01-01T00:00:00Z'}):
            self.assertEqual(self.clean(record={**self.record, **patch})['action'], 'KEEP')

    def test_bad_preserved_checksum_keeps_both_copies(self):
        (self.bundle / 'database.dump').write_bytes(b'changed')
        self.assertEqual(self.clean()['reason'], 'PRESERVED_BUNDLE_CHECKSUM_MISMATCH')
        self.assertTrue((self.operation / 'restored-media').is_dir())

    def test_unarchived_or_changed_media_is_not_deleted(self):
        path = self.operation / 'captured-media/unique.webp'
        path.write_bytes(b'only copy')
        self.assertEqual(self.clean()['action'], 'KEEP')
        path.unlink()
        (self.operation / 'captured-media/scene.webp').write_bytes(b'changed bytes')
        self.assertEqual(self.clean()['reason'], 'MEDIA_COPY_BYTES_DIFFER')

    def test_symlink_and_hardlink_cannot_escape_delete_root(self):
        folder = self.operation / 'captured-media'
        shutil.rmtree(folder)
        folder.symlink_to(self.bundle, target_is_directory=True)
        self.assertEqual(self.clean()['action'], 'KEEP')
        folder.unlink()
        folder.mkdir()
        os.link(self.bundle / 'database.dump', folder / 'scene.webp')
        self.assertEqual(self.clean()['action'], 'KEEP')
        self.assertEqual((self.bundle / 'database.dump').read_bytes(), self.saved['database.dump'])

    def test_mount_or_open_descriptor_blocks_cleanup(self):
        result = self.clean(busy_check=lambda *args: True)
        self.assertEqual(result['reason'], 'ARTIFACT_OPEN_OR_MOUNTED')
        folder = self.operation / 'captured-media'
        self.assertTrue(busy(folder, [str(folder)]))
        with (folder / 'scene.webp').open('rb'):
            self.assertTrue(busy(folder, []))

    def test_changed_state_before_second_delete_is_reported_as_partial(self):
        calls = []
        def become_busy(folder, sources):
            calls.append(str(folder))
            return len(calls) >= 4  # Plan two, execute first, block execute second.
        result = self.clean(busy_check=become_busy)
        self.assertEqual(result['action'], 'PARTIAL')
        self.assertEqual(len(result['removed']), 1)
        self.assertTrue((self.operation / 'restored-media').exists())
        self.assertEqual({p.name: p.read_bytes() for p in self.bundle.iterdir()}, self.saved)

    def test_reports_or_checksum_files_cannot_depend_on_deleted_paths(self):
        path = self.bundle / 'restore-report.json'
        path.write_text(json.dumps({'status': 'PASS', 'requiresExpandedMedia': True, 'operationId': OP}))
        record = copy.deepcopy(self.record)
        record['bundle']['hashes']['restore-report.json'] = file_hash(path)
        self.assertEqual(self.clean(record=record)['reason'], 'RESTORE_REPORT_NOT_INDEPENDENT')
        sums = self.bundle / 'SHA256SUMS'
        sums.write_text('a' * 64 + '  ../captured-media/scene.webp\n')
        record['bundle']['hashes']['SHA256SUMS'] = file_hash(sums)
        self.assertEqual(self.clean(record=record)['reason'], 'CHECKSUM_DEPENDS_ON_UNPRESERVED_PATH')

    def test_unregistered_files_are_kept_even_if_all_known_copies_match(self):
        (self.operation / 'do-not-lose.txt').write_text('unique notes')
        self.assertEqual(self.clean()['reason'], 'UNREGISTERED_SCRATCH_CONTENT')


if __name__ == '__main__':
    unittest.main()
