"""Receipt protocol/authentication tests; no live SSH, Drive or Telegram."""
import contextlib
import copy
import datetime as dt
import io
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import offsite_receipts as signatures
import receipt_receiver as receiver
import receipt_transport as wire
import ssh_entry
import test_offsite as fixtures
from offsite_model import Refused, canonical, digest_bytes


class SigningFixture(fixtures.Fixtures):
    def setUp(self):
        super().setUp()
        self.keygen=shutil.which('ssh-keygen')
        if not self.keygen:self.fail('Actual OpenSSH required')
        self.key=self.root/'signing-fixture'
        subprocess.run([self.keygen,'-t','ed25519','-N','','-f',str(self.key)],check=True,
                       stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=30)
        public=Path(str(self.key)+'.pub').read_text().split()
        self.signers=self.root/'signers'
        self.signers.write_text('comic-diary-backup-pc namespaces="'+signatures.NAMESPACE+'" '+' '.join(public[:2])+'\n')
        self.state=self.root/'receiver';self.state.mkdir()
        self.ids={'pc':'pc-'+'2'*16,'cloud':self.cloud.storage}
        self.sha=digest_bytes(canonical(self.group[0]))
        self.rc=receiver.Receiver(self.state,self.ids,lambda b:self.sha if b==self.backup.name else (_ for _ in ()).throw(Refused('RECEIPT_MUST_MATCH_CURRENT_SERVER_BACKUP')),
            lambda e:signatures.verify_signature(e,self.signers,self.keygen))

    @contextlib.contextmanager
    def context(self):yield self.rc

    def send(self,value):
        raw=canonical(value) if not isinstance(value,bytes) else value
        with patch.object(wire,'admit',return_value=True),patch.object(wire,'audit'):
            return wire.serve(io.BytesIO(raw),self.context,lambda:self.clock)

    def challenge(self,location='cloud'):
        return {'schemaVersion':1,'action':'challenge','backupId':self.backup.name,'location':location,'storageId':self.ids[location]}

    def envelope(self,location='cloud',failed=False):
        c=self.send(self.challenge(location))['challenge']
        f=signatures.failed_payload if failed else signatures.payload
        return signatures.sign(f(self.backup.name,self.sha,location,self.ids[location],self.clock.isoformat(),c['nonce']),self.key,self.keygen)

class WireTests(SigningFixture):
    def test_roundtrip_and_restart_preserve_original_ack(self):
        envelope=self.envelope();request={'schemaVersion':1,'action':'accept','envelope':envelope}
        ack=self.send(request);self.assertEqual(ack['result'],'ACCEPTED')
        self.rc=receiver.Receiver(self.state,self.ids,self.rc.expected,self.rc.verifier)
        self.clock+=dt.timedelta(hours=1)
        self.assertEqual(self.send(request),ack)
        statuses=self.send({'schemaVersion':1,'action':'status','backupId':self.backup.name})['copies']
        self.assertEqual(statuses['cloud']['status'],'VERIFIED')
        self.assertEqual(statuses['pc']['status'],'UNKNOWN')
        self.clock+=dt.timedelta(hours=36)
        self.assertEqual(self.send({'schemaVersion':1,'action':'status','backupId':self.backup.name})['copies']['cloud']['status'],'STALE')

    def test_failed_attempt_is_signed_and_does_not_invent_verified_at(self):
        ack=self.send({'schemaVersion':1,'action':'accept','envelope':self.envelope(failed=True)})
        self.assertIn('failedAt',ack);self.assertNotIn('verifiedAt',ack)
        saved=self.rc.copies(self.backup.name,self.clock)['cloud']
        self.assertEqual(saved['status'],'FAILED');self.assertNotIn('verifiedAt',saved)
        self.clock+=dt.timedelta(minutes=1)
        self.send({'schemaVersion':1,'action':'accept','envelope':self.envelope()})
        self.assertEqual(self.rc.copies(self.backup.name,self.clock)['cloud']['status'],'VERIFIED')

    def test_signature_corruption_does_not_replace_good_record(self):
        value=self.envelope();self.send({'schemaVersion':1,'action':'accept','envelope':value})
        before=(self.state/'ledger.json').read_bytes()
        bad=copy.deepcopy(value);bad['signature']=bad['signature'].replace('U','V')
        result=self.send({'schemaVersion':1,'action':'accept','envelope':bad})
        self.assertEqual(result['result'],'FAILED');self.assertEqual(before,(self.state/'ledger.json').read_bytes())

    def test_server_backup_age_blocks_new_receipt_not_stale_status_read(self):
        import exporter
        (self.root/'last-success.json').write_text(json.dumps({'managedBy':'comic-diary-backup-v1','backup':self.backup.name}))
        with patch.object(exporter,'ROOT',self.root):
            with self.assertRaises(Refused):receiver.expected_from_server(self.backup.name,self.clock+dt.timedelta(hours=37))
            self.assertEqual(receiver.expected_from_server(self.backup.name,self.clock+dt.timedelta(hours=37),require_fresh=False),self.sha)

    def test_wrong_scope_expiry_future_and_reused_nonce(self):
        value=self.envelope()
        for field,replacement in [('manifestSha256','0'*64),('backupId','backup-20260101T000000Z-00000000'),('storageId','gdrive-'+'9'*16),('challenge','0'*32)]:
            v=copy.deepcopy(value['payload']);v[field]=replacement
            signed=signatures.sign(v,self.key,self.keygen)
            self.assertNotEqual(self.send({'schemaVersion':1,'action':'accept','envelope':signed})['result'],'ACCEPTED')
        self.clock+=dt.timedelta(hours=3)
        self.assertEqual(self.send({'schemaVersion':1,'action':'accept','envelope':value})['reason'],'FRESH_VERIFICATION_REQUIRED')

    def test_duplicate_nonce_request_is_idempotent_and_cooldown_is_persistent(self):
        first=self.send(self.challenge());self.assertEqual(first,self.send(self.challenge()))
        value=self.envelope();self.send({'schemaVersion':1,'action':'accept','envelope':value})
        self.assertEqual(self.send(self.challenge())['reason'],'CHALLENGE_COOLDOWN')
        self.clock+=dt.timedelta(seconds=60)
        self.assertNotEqual(self.send(self.challenge())['challenge']['nonce'],first['challenge']['nonce'])
        # Old ACK cannot consume the fresh nonce.
        self.send({'schemaVersion':1,'action':'accept','envelope':value})
        fresh=self.envelope();self.assertEqual(self.send({'schemaVersion':1,'action':'accept','envelope':fresh})['result'],'ACCEPTED')

    def test_malformed_oversized_duplicate_nested_and_command_data_never_echo(self):
        sentinel='SECRET_VALUE_MUST_NOT_LEAK'
        values=[b'',b'x'*16385,b'{}{}',b'{"schemaVersion":1,"schemaVersion":1}',b'\xff',b'['*2000,b'{"schemaVersion":NaN}',b'{}'.decode().encode('utf-16')]
        for action in ('id','receipt;id','$(id)','sh','status\nwhoami'):
            values.append(canonical({'schemaVersion':1,'action':action,'path':'/etc/'+sentinel}))
        for value in values:
            result=self.send(value)
            self.assertNotIn(sentinel,json.dumps(result));self.assertEqual(result['result'],'FAILED')
        for key in ('path','env','command','args','signature'):
            v=self.challenge();v[key]=sentinel
            self.assertEqual(self.send(v)['result'],'FAILED')

    def test_busy_and_disabled_do_not_touch_state_or_report_failed(self):
        @contextlib.contextmanager
        def busy():raise BlockingIOError();yield
        result=wire.serve(io.BytesIO(b''),busy)
        self.assertEqual(result['result'],'BUSY');self.assertFalse(list(self.state.iterdir()))
        @contextlib.contextmanager
        def off():raise Refused('RECEIPTS_NOT_ACTIVATED');yield
        self.assertEqual(wire.serve(io.BytesIO(b''),off)['result'],'OFF')


class DispatcherTests(unittest.TestCase):
    def test_literal_receipt_and_existing_list_get(self):
        for command in ('receipt','list','get backup-20261204T000000Z-1234abcd'):
            with patch.dict(os.environ,{'SSH_ORIGINAL_COMMAND':command},clear=True),patch.object(ssh_entry.subprocess,'run') as run:
                run.return_value.returncode=0;self.assertEqual(ssh_entry.main(),0)
                argv=run.call_args.args[0]
                self.assertNotIn('shell',run.call_args.kwargs)
                if command=='receipt':
                    self.assertEqual(argv,['/usr/bin/sudo','-n','--','/usr/local/lib/comic-diary-backup-pull/receipt-wrapper'])
                    self.assertEqual(set(run.call_args.kwargs['env']),{'PATH','LANG','LC_ALL'})
                else:self.assertEqual(argv[2],'/usr/local/lib/comic-diary-backup-pull/exporter.py')

    def test_every_command_expansion_path_and_extra_argument_is_rejected(self):
        for command in ('receipt ',' receipt','receipt\n','receipt;id','receipt && id','receipt | sh','receipt $(id)','receipt `id`',
                        'env X=y receipt','receipt /etc/passwd','receipt --action status','scp -f /etc/passwd','sftp','sh','get ../../passwd', 'x'*161):
            with patch.dict(os.environ,{'SSH_ORIGINAL_COMMAND':command},clear=True),patch.object(ssh_entry.subprocess,'run') as run:
                with self.assertRaises(Exception):ssh_entry.main()
                run.assert_not_called()


@unittest.skipUnless(os.name=='posix','POSIX state/FD durability; covered by Linux CI and root QA')
class StateTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
        self.now=dt.datetime(2026,12,4,10,tzinfo=dt.timezone.utc)
        original=receiver.private_root_file
        self.guard=patch.object(receiver,'private_root_file',lambda p:original(p,root=False));self.guard.start()
    def tearDown(self):self.guard.stop();self.temp.cleanup()

    def test_rate_limit_restart_next_window_and_clock_rollback(self):
        for _ in range(wire.REQUESTS_PER_MINUTE):self.assertTrue(wire.admit(self.root,self.now))
        snapshot=(self.root/'rate.json').read_bytes()
        self.assertFalse(wire.admit(self.root,self.now));self.assertEqual(snapshot,(self.root/'rate.json').read_bytes())
        self.assertFalse(wire.admit(self.root,self.now-dt.timedelta(seconds=1)))
        self.assertTrue(wire.admit(self.root,self.now+dt.timedelta(seconds=60)))
        self.assertLess((self.root/'rate.json').stat().st_size,4096)

    def test_audit_rotation_is_bounded_and_contains_no_request(self):
        for _ in range(150):wire.audit(self.root,'DENIED',self.now)
        data=json.loads((self.root/'audit.json').read_text())
        self.assertEqual(len(data['events']),64)
        self.assertTrue(all(set(e)=={'at','result'} for e in data['events']))
        self.assertLess((self.root/'audit.json').stat().st_size,16384)

    def test_fixed_scratch_recovers_without_accumulation_and_rejects_links(self):
        for _ in range(5):
            p=self.root/'.ledger.json.pending';p.write_text('partial');p.chmod(0o600)
            receiver.atomic_state(self.root/'ledger.json',{'schemaVersion':1,'channels':{}})
            self.assertEqual(len(list(self.root.iterdir())),1)
        scratch=self.root/'.ledger.json.pending';scratch.symlink_to(self.root/'ledger.json')
        with self.assertRaises(Refused):receiver.atomic_state(self.root/'ledger.json',{})
        with self.assertRaises(Refused):receiver.atomic_state(self.root/'unregistered.json',{})
        with self.assertRaises(Refused):receiver.atomic_state(self.root/'audit.json',{'large':'x'*32769})

    def test_slow_open_pipe_is_bounded_by_real_deadline(self):
        @contextlib.contextmanager
        def context():
            class Receiver:root=self.root
            yield Receiver()
        read,write=os.pipe()
        old=signal.signal(signal.SIGALRM,lambda *_:(_ for _ in ()).throw(TimeoutError()))
        signal.setitimer(signal.ITIMER_REAL,0.1)
        try:
            with os.fdopen(read,'rb') as stream: result=wire.serve(stream,context,lambda:self.now)
            self.assertEqual(result['result'],'FAILED')
        finally:
            signal.setitimer(signal.ITIMER_REAL,0);signal.signal(signal.SIGALRM,old);os.close(write)


if __name__=='__main__':unittest.main()
