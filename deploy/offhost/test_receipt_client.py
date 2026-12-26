"""Receipt PC client: only synthetic data and mocked SSH; default OFF."""
import copy
import datetime as dt
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import receipt_client as client
import receipt_transport as wire
import offsite_receipts as sig
from offsite_model import Refused
import test_receipt_transport as fixtures


class ClientTests(fixtures.SigningFixture):
    def test_windows_signature_armor_is_normalized_for_linux_without_resigning_payload(self):
        from types import SimpleNamespace
        original=self.envelope()
        lf=original['signature'].replace('\r\n','\n')
        crlf=lf.replace('\n','\r\n').encode('ascii')
        with patch.object(sig.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout=crlf)):
            signed=sig.sign(original['payload'],'SYNTHETIC_UNREAD_KEY')
        self.assertEqual(signed['payload'],original['payload'])
        self.assertEqual(signed['signature'],lf)
        self.assertNotIn('\r',signed['signature'])

    # Reuse setup/signing fixture, not inherited test methods.
    def run_attest(self, locations=('pc','cloud'), verifier=None):
        owner=self
        class Transport:
            def call(self,op,value):
                assert op=='receipt'
                return owner.send(value)
            def accept(self,envelope):
                result=owner.send({'schemaVersion':1,'action':'accept','envelope':envelope})
                if owner.lose and envelope['payload']['location']=='cloud':
                    owner.lose=False;raise OSError('ACK_LOST_SYNTHETIC')
                return result
        return client.attest(self.group[0],locations,self.ids,self.root/'outbox',Transport(),
                             verifier or (lambda loc,m:self.calls.append(loc)),
                             lambda v:sig.sign(v,self.key,self.keygen),lambda:self.clock)
    def setUp(self):
        super().setUp();self.calls=[];self.lose=False

    def test_client_positive_actual_signature_and_independent_failure(self):
        def verify(loc,m):
            self.calls.append(loc)
            if loc=='cloud':raise Refused('SYNTHETIC_CLOUD_CORRUPTION')
        result=self.run_attest(verifier=verify)
        self.assertEqual(result,{'pc':'ACCEPTED','cloud':'FAILED'})
        statuses=self.rc.copies(self.backup.name,self.clock)
        self.assertEqual(statuses['pc']['status'],'VERIFIED');self.assertEqual(statuses['cloud']['status'],'FAILED')
        self.assertNotIn('verifiedAt',statuses['cloud'])
        self.assertEqual(sorted(p.name for p in (self.root/'outbox').iterdir()),['pending.cloud.json','pending.pc.json'])

    def test_client_lost_ack_retries_without_renewal_or_cloud_reverification(self):
        self.lose=True;first=self.run_attest();self.assertEqual(first['cloud'],'PENDING')
        old=self.rc.copies(self.backup.name,self.clock)['cloud']['verifiedAt']
        self.calls=[];self.clock+=dt.timedelta(minutes=2)
        second=self.run_attest();self.assertEqual(second['cloud'],'ACCEPTED')
        self.assertNotIn('cloud',self.calls)
        self.assertEqual(self.rc.copies(self.backup.name,self.clock)['cloud']['verifiedAt'],old)

    def test_secret_unknown_ack_fields_never_enter_outbox(self):
        import receipt_outbox
        from offsite_model import atomic_json
        envelope=self.envelope();path=self.root/'pending.cloud.json'
        atomic_json(path,{'schemaVersion':1,'delivery':'PENDING','envelope':envelope})
        response={'result':'ACCEPTED','backupId':self.backup.name,'location':'cloud',
                  'verifiedAt':self.clock.isoformat(),'acceptedAt':self.clock.isoformat(),'path':'SECRET_DO_NOT_SAVE'}
        result=receipt_outbox.deliver(path,lambda _:response,self.clock)
        self.assertEqual(result['delivery'],'PENDING')
        self.assertNotIn('SECRET_DO_NOT_SAVE',path.read_text())
        self.assertEqual(result['envelope'],envelope)

    def test_client_checks_challenge_every_identity_time_and_schema_field(self):
        c=self.send(self.challenge())
        for field,value in (('backupId','backup-20260101T000000Z-00000000'),('manifestSha256','0'*64),('storageId','gdrive-'+'9'*16),('location','pc'),('nonce','bad'),('issuedAt','2099-01-01T00:00:00+00:00')):
            bad=copy.deepcopy(c);bad['challenge'][field]=value
            with self.assertRaises((Refused,ValueError)):client.checked_challenge(bad,self.group[0],'cloud',self.ids['cloud'],self.clock)
        bad=copy.deepcopy(c);bad['path']='/etc/passwd'
        with self.assertRaises(Refused):client.checked_challenge(bad,self.group[0],'cloud',self.ids['cloud'],self.clock)


class ConfigAndTransportTests(unittest.TestCase):
    def test_existing_installer_ssh_template_only_never_extra_directives(self):
        with tempfile.TemporaryDirectory() as name:
            path=Path(name)/'ssh_config';known='C:\\PRIVATE\\known_hosts'
            pull={'emptyConfig':str(path),'knownHosts':known}
            expected=b'Host *\n    UserKnownHostsFile "C:/PRIVATE/known_hosts"\n'
            for raw in (b'',expected):
                path.write_bytes(raw);client.validate_pull_ssh_config(pull)
            for raw in (expected+b'    ProxyCommand arbitrary-command\n',b'Include *\n',b'x'*4097):
                path.write_bytes(raw)
                with self.assertRaises(Refused):client.validate_pull_ssh_config(pull)
            pull['knownHosts']='x"\nProxyCommand arbitrary-command'
            with self.assertRaises(Refused):client.validate_pull_ssh_config(pull)

    def test_windows_openssh_programdata_survives_without_agent_or_loader_environment(self):
        with patch.dict(os.environ, {'PROGRAMDATA':'SYNTHETIC_WINDOWS_DATA',
                                     'SSH_AUTH_SOCK':'SECRET_AGENT', 'LD_PRELOAD':'SECRET_LOADER'}):
            transport=client.Transport({'keyPath':'SYNTHETIC','sshExe':'SYNTHETIC','emptyConfig':'SYNTHETIC'})
        self.assertEqual(transport.env['PROGRAMDATA'],'SYNTHETIC_WINDOWS_DATA')
        self.assertNotIn('SSH_AUTH_SOCK',transport.env)
        self.assertNotIn('LD_PRELOAD',transport.env)

    def test_default_off_never_reads_cloud_or_connects(self):
        with tempfile.TemporaryDirectory() as name:
            path=Path(name)/'policy.json';path.write_text(json.dumps({'schemaVersion':1,'managedBy':'comic-diary-offsite-receipts-v1','enabled':False,'locations':['pc'],'storageIds':{'pc':'pc-'+'0'*16,'cloud':'gdrive-'+'0'*16},'outboxRoot':'C:/PRIVATE/outbox'}))
            args=['receipt_client','--config',str(path),'--pull-config','must-not-be-read','--offsite-profile','must-not-be-read']
            with patch.object(sys,'argv',args),patch.object(client.Transport,'call') as call,patch('sys.stdout',new_callable=io.StringIO) as output:
                client.main();call.assert_not_called();self.assertEqual(json.loads(output.getvalue())['status'],'OFF')

    def test_transport_bound_response_timeout_and_literal_operation(self):
        original=subprocess.Popen
        transport=client.Transport({'keyPath':'SYNTHETIC_KEY_PATH','sshExe':'SYNTHETIC_EXE','emptyConfig':'SYNTHETIC_EMPTY_CONFIG'})
        calls=[]
        def child(args,**kwargs):
            calls.append((args,kwargs))
            return original([sys.executable,'-c','import sys; sys.stdin.buffer.read(); sys.stdout.write("x"*262144)'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        with patch.object(client.subprocess,'Popen',side_effect=child):
            with self.assertRaises(Refused):transport.call('receipt',{'schemaVersion':1,'action':'status'})
        argv,options=calls[0]
        self.assertEqual(argv[-1],'receipt');self.assertIn('StrictHostKeyChecking=yes',argv);self.assertIn('ClearAllForwardings=yes',argv)
        self.assertNotIn('shell',options);self.assertNotIn('SSH_AUTH_SOCK',options['env'])
        with self.assertRaises(Refused):transport.call('receipt; id',{})
        def slow(args,**kwargs):
            return original([sys.executable,'-c','import time; time.sleep(10)'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
        with patch.object(client.subprocess,'Popen',side_effect=slow),patch.object(client,'TIMEOUT',0.1):
            with self.assertRaises(Refused):transport.call('receipt',{})


if __name__=='__main__':unittest.main()
