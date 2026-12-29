import copy
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import offsite
from offsite_cloud import NetworkFailure, encrypted_size
from offsite_model import (CORE, FILES, Refused, canonical, digest_bytes,
                           production_manifest, verified_production)
import offsite_receipts as receipts
from receipt_receiver import Receiver, read_signed
import receipt_outbox


class FakeCloud:
    """In-memory transport fault fixture; never a real cloud or crypto claim."""
    storage = 'gdrive-' + '1' * 16

    def __init__(self):
        self.data = {}
        self.writes = 0
        self.reads = 0
        self.failure = None

    def quota(self):
        return {'total': 10**12, 'used': sum(map(len, self.data.values())), 'free': 10**12 - sum(map(len, self.data.values()))}

    def objects(self):
        return {k: len(v) for k, v in self.data.items()}

    def upload(self, path, key):
        value = Path(path).read_bytes()
        if self.failure == 'before_commit':
            self.failure = None
            raise NetworkFailure('NETWORK_FAILED')
        if key in self.data and self.data[key] != value:
            raise Refused('IMMUTABLE_CONFLICT')
        if key not in self.data:
            self.data[key] = value
            self.writes += 1
        if self.failure == 'lost_response':
            self.failure = None
            raise NetworkFailure('RESPONSE_LOST')

    def verify_download(self, key, size, checksum, destination=None):
        self.reads += 1
        value = self.data[key]
        if len(value) != size or digest_bytes(value) != checksum:
            raise Refused('BAD_CHECKSUM')
        if destination:
            Path(destination).write_bytes(value)


class Fixtures(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='comic-offsite-test-')
        self.root = Path(self.temp.name).resolve()
        self.backup = self.root / 'backup-20261203T001749Z-1234abcd'
        self.backup.mkdir()
        self.clock = dt.datetime(2026, 12, 3, 10, tzinfo=dt.timezone.utc)
        for name in CORE:
            (self.backup / name).write_bytes(('synthetic-' + name).encode())
        (self.backup / 'backup.json').write_text(json.dumps({'managedBy': 'comic-diary-backup-v1'}))
        (self.backup / 'SUCCESS.json').write_text(json.dumps({'managedBy': 'comic-diary-backup-v1', 'completedAt': self.clock.isoformat()}))
        (self.backup / 'SHA256SUMS').write_text(''.join(
            digest_bytes((self.backup / n).read_bytes()) + '  ' + n + '\n' for n in CORE))
        raw = {'name': self.backup.name, 'completedAt': self.clock.isoformat(),
               'files': [{'name': n, 'size': (self.backup / n).stat().st_size,
                          'sha256': digest_bytes((self.backup / n).read_bytes())} for n in FILES]}
        (self.backup / '.verified.json').write_text(json.dumps({'managedBy': 'comic-diary-windows-pull-v1', 'backup': raw}))
        self.group = verified_production(self.backup)
        self.cloud = FakeCloud()

    def tearDown(self):
        # Explicitly bound recursive cleanup to this fixture's named temp root.
        assert self.root.parent == Path(tempfile.gettempdir()).resolve()
        assert self.root.name.startswith('comic-offsite-test-')
        if os.name == 'nt' and self.root.exists():
            # Crypt filenames are long: Windows requires the extended-length
            # path form even for a disposable synthetic ciphertext fixture.
            shutil.rmtree('\\\\?\\' + str(self.root))
        self.temp.cleanup()

    def run_cycle(self, state='state', **kwargs):
        return offsite.cycle([self.group], self.cloud, self.root / state,
                             10**10, 1024, clock=lambda: self.clock,
                             sleeper=lambda _: None, **kwargs)


class InventoryTests(Fixtures):
    def test_existing_seven_file_contract_and_tamper(self):
        manifest, _ = self.group
        self.assertEqual(len(manifest['files']), 7)
        (self.backup / 'database.dump').write_bytes(b'tampered')
        with self.assertRaises(Refused):
            verified_production(self.backup)

    def test_unexpected_secret_or_extra_file_refused(self):
        (self.backup / '.env').write_text('FAKE_SECRET_DO_NOT_UPLOAD')
        with self.assertRaises(Refused):
            verified_production(self.backup)

    def test_traversal_duplicate_and_float_sizes_refused(self):
        raw = json.loads((self.backup / '.verified.json').read_text())['backup']
        for replacement in ('../secret', raw['files'][0]['name']):
            bad = copy.deepcopy(raw)
            bad['files'][1]['name'] = replacement
            with self.assertRaises(Refused):
                production_manifest(bad)
        raw['files'][0]['size'] = 1.0
        with self.assertRaises(Refused):
            production_manifest(raw)

    def test_actual_rclone_encryption_overhead_formula(self):
        self.assertEqual(encrypted_size(1), 49)
        self.assertEqual(encrypted_size(1048576), 1048864)

    def test_existing_process_lock_blocks_second_writer(self):
        lock = self.root / '.pull.lock'
        with offsite.exclusive(lock):
            with self.assertRaises((Refused, OSError)):
                with offsite.exclusive(lock):
                    self.fail('Concurrent writer acquired exclusive lock')

    def test_restore_manifest_traversal_is_rejected_before_target_creation(self):
        manifest = copy.deepcopy(self.group[0])
        manifest['files'][0]['name'] = '../outside'
        target = self.root/'restored'
        with self.assertRaises(Refused):
            offsite.restore_verified(manifest,self.cloud,target)
        self.assertFalse(target.exists())

    def test_incomplete_state_temporary_is_not_treated_as_committed(self):
        from offsite_model import atomic_json
        state = self.root/'state';state.mkdir()
        interrupted=state/'.offsite-state-interrupted';interrupted.write_bytes(b'{partial')
        atomic_json(state/'committed.json',{'ok':True})
        self.assertEqual(json.loads((state/'committed.json').read_text()),{'ok':True})
        self.assertEqual(interrupted.read_bytes(),b'{partial')

    def test_profile_cannot_activate_unreviewed_receipt_transport(self):
        profile=json.loads((Path(__file__).parent/'offsite-profile.example.json').read_text())
        offsite.validate_profile(profile)
        profile['receiptTransportEnabled']=True
        with self.assertRaises(Refused):offsite.validate_profile(profile)


class CloudPermissionTests(unittest.TestCase):
    def test_private_sharing_must_be_confirmed_and_unknown_is_not_accepted(self):
        from offsite_cloud import RcloneCrypt
        cloud=RcloneCrypt.__new__(RcloneCrypt);cloud.plain_root='synthetic:Dracoteka-Offsite'
        for value in ({'IsDir':True,'Metadata':{'permissions':'[]'}},
                      {'IsDir':True,'Metadata':{'permissions':'{}'}}):
            cloud.json_or_text=lambda *_:[dict(value,Name='Dracoteka-Offsite',Path='Dracoteka-Offsite',ID='synthetic-folder-id')]
            self.assertEqual(cloud.privacy_check()['privateRootPermissions'],'VERIFIED_NO_NONOWNER_PERMISSIONS')
        for value in ({'IsDir':True,'Metadata':{}},
                      {'IsDir':True,'Metadata':{'permissions':'[{"type":"anyone","role":"reader"}]'}},
                      {'IsDir':False,'Metadata':{'permissions':'[]'}}):
            cloud.json_or_text=lambda *_:[dict(value,Name='Dracoteka-Offsite',Path='Dracoteka-Offsite',ID='synthetic-folder-id')]
            with self.assertRaises(Refused):cloud.privacy_check()


class DeliveryTests(Fixtures):
    def test_commit_and_readback_are_required_and_replay_does_not_refresh(self):
        first = self.run_cycle()
        self.assertEqual(first['copies'][0]['result'], 'VERIFIED')
        self.assertEqual(self.cloud.reads, 8)
        writes, reads = self.cloud.writes, self.cloud.reads
        self.clock += dt.timedelta(hours=1)
        again = self.run_cycle()
        self.assertEqual((self.cloud.writes, self.cloud.reads), (writes, reads))
        self.assertEqual(first['copies'][0]['verifiedAt'], again['copies'][0]['verifiedAt'])

    def test_network_failure_before_commit_and_lost_response_are_idempotent(self):
        for failure in ('before_commit', 'lost_response'):
            self.cloud = FakeCloud()
            self.cloud.failure = failure
            proof = self.run_cycle(state=failure)
            self.assertEqual(proof['status'], 'PASS')
            self.assertEqual(self.cloud.writes, 8)

    def test_same_size_corrupt_remote_never_becomes_verified_or_overwritten(self):
        row = self.group[0]['files'][0]
        key = 'objects/' + row['sha256']
        self.cloud.data[key] = b'x' * row['size']
        with self.assertRaises(Refused):
            self.run_cycle()
        self.assertEqual(self.cloud.data[key], b'x' * row['size'])
        self.assertFalse(any(k.startswith('manifests/') for k in self.cloud.data))
        state = next((self.root / 'state').glob('*.json'))
        self.assertEqual(json.loads(state.read_text())['result'], 'FAILED')

    def test_quota_failure_makes_zero_writes(self):
        self.cloud.quota = lambda: {'total': 100, 'free': 1, 'used': 99}
        with self.assertRaises(Refused):
            self.run_cycle()
        self.assertEqual(self.cloud.writes, 0)

    def test_resume_after_reboot_reuses_objects_but_verifies_before_commit(self):
        row = self.group[0]['files'][0]
        self.cloud.data['objects/' + row['sha256']] = self.group[1][row['name']].read_bytes()
        result = self.run_cycle()
        self.assertEqual(self.cloud.writes, 7)
        self.assertEqual(self.cloud.reads, 8)
        self.assertEqual(result['copies'][0]['result'], 'VERIFIED')

    def test_stale_copy_is_rechecked_without_reupload(self):
        first = self.run_cycle()
        self.clock += dt.timedelta(hours=25)
        second = self.run_cycle()
        self.assertEqual(self.cloud.writes, 8)
        self.assertEqual(self.cloud.reads, 16)
        self.assertNotEqual(first['copies'][0]['verifiedAt'], second['copies'][0]['verifiedAt'])

    def test_existing_cloud_files_survive_local_source_disappearance(self):
        self.run_cycle()
        cloud_before = dict(self.cloud.data)
        (self.backup / 'database.dump').unlink()
        with self.assertRaises(Refused):
            verified_production(self.backup)
        self.assertEqual(self.cloud.data, cloud_before)

    def test_no_secret_exception_text_in_persisted_diagnostics(self):
        def fail(*_):
            raise RuntimeError('SECRET_PASSWORD_ABC123 https://secret.invalid/TOKEN')
        self.cloud.verify_download = fail
        with self.assertRaises(Refused):
            self.run_cycle()
        for path in (self.root / 'state').glob('*.json'):
            self.assertNotIn('SECRET_PASSWORD', path.read_text())
            self.assertNotIn('secret.invalid', path.read_text())


class ReceiptTests(Fixtures):
    def setUp(self):
        super().setUp()
        self.sha = digest_bytes(canonical(self.group[0]))
        self.pending = receipts.challenge(self.backup.name, self.sha, 'cloud', self.cloud.storage, self.clock)
        self.value = receipts.payload(self.backup.name, self.sha, 'cloud', self.cloud.storage,
                                      self.clock.isoformat(), self.pending['nonce'])
        self.envelope = {'payload': self.value, 'signature': 'synthetic-only'}

    def accept(self, envelope=None, pending=None, previous=None):
        return receipts.accept(envelope or self.envelope, self.sha,
                               pending if pending is not None else self.pending,
                               previous, self.clock, lambda x: x['payload'])

    def test_receipt_replay_does_not_renew_timestamp_even_after_response_loss(self):
        first = self.accept()
        self.clock += dt.timedelta(hours=1)
        second = receipts.accept(self.envelope, self.sha, None, first, self.clock, lambda x: x['payload'])
        self.assertEqual(first, second)

    def test_wrong_manifest_challenge_location_and_future_refused(self):
        for key, value in (('manifestSha256', '0' * 64), ('challenge', '0' * 32),
                           ('location', 'pc'), ('verifiedAt', (self.clock + dt.timedelta(hours=1)).isoformat())):
            bad = copy.deepcopy(self.envelope)
            bad['payload'][key] = value
            with self.assertRaises(Refused):
                self.accept(bad)

    def test_expired_unknown_stale_and_wrong_backup_states_are_honest(self):
        record = self.accept()
        self.assertEqual(receipts.status(None, self.backup.name, self.sha, self.clock)['status'], 'UNKNOWN')
        self.assertEqual(receipts.status(record, self.backup.name, '0' * 64, self.clock)['status'], 'UNKNOWN')
        self.assertEqual(receipts.status(record, self.backup.name, self.sha, self.clock + dt.timedelta(hours=37))['status'], 'STALE')
        self.clock += dt.timedelta(hours=3)
        with self.assertRaises(Refused):
            self.accept()


class SignedReceiverTests(Fixtures):
    def setUp(self):
        super().setUp()
        self.keygen = shutil.which('ssh-keygen')
        if not self.keygen:
            self.fail('OpenSSH ssh-keygen is required for actual receipt authenticity tests')
        self.key = self.root / 'synthetic-signing-key'
        subprocess.run([self.keygen, '-t', 'ed25519', '-N', '', '-f', str(self.key), '-C', 'synthetic-offsite-test'],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=30)
        self.allowed = self.root / 'allowed-signers'
        public = (self.root / 'synthetic-signing-key.pub').read_text().split()
        self.allowed.write_text('comic-diary-backup-pc namespaces="'+receipts.NAMESPACE+'" '+public[0]+' '+public[1]+'\n')
        self.sha = digest_bytes(canonical(self.group[0]))
        self.state = self.root / 'receiver'
        self.state.mkdir()
        self.receiver = Receiver(self.state, {'cloud': self.cloud.storage, 'pc': 'pc-'+'2'*16},
                                 lambda backup: self.sha if backup == self.backup.name else (_ for _ in ()).throw(Refused('UNKNOWN_BACKUP')),
                                 lambda envelope: receipts.verify_signature(envelope, self.allowed, self.keygen))

    def signed(self, location='cloud', storage=None):
        storage = storage or self.cloud.storage
        pending = self.receiver.issue(self.backup.name, location, storage, self.clock)
        value = receipts.payload(self.backup.name, self.sha, location, storage,
                                  self.clock.isoformat(), pending['nonce'])
        return receipts.sign(value, self.key, self.keygen)

    def test_real_ed25519_signature_and_lost_acceptance_response(self):
        signed = self.signed()
        first = self.receiver.receive(signed, self.clock)
        self.clock += dt.timedelta(minutes=1)
        second = self.receiver.receive(signed, self.clock)
        self.assertEqual(first, second)
        copies = self.receiver.copies(self.backup.name, self.clock)
        self.assertEqual(copies['cloud']['status'], 'VERIFIED')
        self.assertEqual(copies['pc']['status'], 'UNKNOWN')

    def test_tampered_signed_payload_is_rejected(self):
        signed = self.signed()
        signed['payload']['manifestSha256'] = '0'*64
        with self.assertRaises(Refused):
            self.receiver.receive(signed, self.clock)

    def test_consumed_old_nonce_and_foreign_storage_rejected(self):
        signed = self.signed()
        self.receiver.receive(signed, self.clock)
        self.clock += dt.timedelta(minutes=1)
        new = self.signed()
        self.receiver.receive(new, self.clock)
        with self.assertRaises(Refused):
            self.receiver.receive(signed, self.clock)
        with self.assertRaises(Refused):
            self.receiver.issue(self.backup.name, 'cloud', 'gdrive-'+'9'*16, self.clock)

    def test_persisted_payload_tampering_is_failed_not_verified(self):
        self.receiver.receive(self.signed(), self.clock)
        ledger = json.loads((self.state/'ledger.json').read_text())
        ledger['channels']['cloud']['accepted']['payload']['verifiedAt'] = (self.clock+dt.timedelta(days=1)).isoformat()
        (self.state/'ledger.json').write_text(json.dumps(ledger))
        self.assertEqual(self.receiver.copies(self.backup.name,self.clock)['cloud']['status'],'FAILED')

    def test_bounded_input_and_duplicate_json_keys(self):
        import io
        for data in (b'x'*16385,b'{"payload":{},"payload":{}}'):
            with self.assertRaises(Refused):
                read_signed(io.BytesIO(data))

    def test_old_idempotent_ack_does_not_consume_new_challenge(self):
        original=self.signed();self.receiver.receive(original,self.clock)
        self.clock+=dt.timedelta(minutes=1)
        fresh=self.signed()
        self.receiver.receive(original,self.clock)
        result=self.receiver.receive(fresh,self.clock)
        self.assertEqual(result['verifiedAt'],self.clock.isoformat())

    def test_outbox_lost_response_retries_same_signed_receipt(self):
        copies=self.run_cycle()['copies']
        pending=self.receiver.issue(self.backup.name,'cloud',self.cloud.storage,self.clock)
        paths=receipt_outbox.prepare([self.group],copies,[pending],self.clock.isoformat(),
                                     self.root/'outbox',lambda v:receipts.sign(v,self.key,self.keygen))
        def lose_after_accept(envelope):
            self.receiver.receive(envelope,self.clock)
            raise NetworkFailure('LOST_RESPONSE')
        first=receipt_outbox.deliver(paths[0],lose_after_accept,self.clock)
        self.assertEqual(first['delivery'],'PENDING')
        self.clock+=dt.timedelta(minutes=1)
        second=receipt_outbox.deliver(paths[0],lambda e:self.receiver.receive(e,self.clock),self.clock)
        self.assertEqual(second['delivery'],'ACCEPTED')
        self.assertEqual(first['envelope'],second['envelope'])

    def test_old_cached_cloud_proof_cannot_be_signed_for_new_challenge(self):
        copies=self.run_cycle()['copies']
        self.clock+=dt.timedelta(minutes=1)
        pending=self.receiver.issue(self.backup.name,'cloud',self.cloud.storage,self.clock)
        with self.assertRaises(Refused):
            receipt_outbox.prepare([self.group],copies,[pending],self.clock.isoformat(),
                                   self.root/'outbox',lambda v:receipts.sign(v,self.key,self.keygen))

    def test_unaccepted_expired_challenge_requires_new_verification(self):
        copies=self.run_cycle()['copies']
        pending=self.receiver.issue(self.backup.name,'cloud',self.cloud.storage,self.clock)
        paths=receipt_outbox.prepare([self.group],copies,[pending],self.clock.isoformat(),
                                     self.root/'outbox',lambda v:receipts.sign(v,self.key,self.keygen))
        result=receipt_outbox.deliver(paths[0],lambda _: {'result':'REJECTED','reason':'FRESH_VERIFICATION_REQUIRED'},self.clock)
        self.assertEqual(result['delivery'],'REVERIFY_REQUIRED')
