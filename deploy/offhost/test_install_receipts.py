"""Host installer transaction tests; POSIX only, no real host paths changed."""
import base64
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import struct
import tempfile
import unittest
from unittest.mock import patch

if os.name=='posix':import install_receipts as installer
else:installer=None


@unittest.skipUnless(os.name=='posix','POSIX owner/atomic installation is exercised in Linux CI/root QA')
class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
        self.program=self.root/'program';self.program.mkdir()
        self.store=self.root/'keeper-state';self.store.mkdir()
        self.state=self.store/'offsite'
        self.targets={k:str(self.program/k) for k in installer.TARGETS}
        unchanged=self.root/'unchanged';unchanged.write_text('existing channel preserved')
        self.unchanged={str(unchanged):hashlib.sha256(unchanged.read_bytes()).hexdigest()}
        self.patches=[patch.object(installer,'PROGRAM',self.program),patch.object(installer,'ROLLBACK',self.store),
                      patch.object(installer,'STATE',self.state),patch.object(installer,'TARGETS',self.targets),patch.object(installer,'UNCHANGED',set(self.unchanged)),
                      patch.object(installer,'trusted',lambda p,directory=False:None),patch.object(installer,'ssh_environment')]
        for p in self.patches:p.start()
        (self.program/'.managed-v1').write_text('comic-diary-windows-pull-v1')
        (self.program/'exporter.py').write_text('unchanged export')
        self.bundle=self.root/'bundle';self.bundle.mkdir()
        files=[]
        for name,target in self.targets.items():
            mode=0o600 if name in ('keeper.py','offsite-public.json','offsite-allowed-signers') else 0o755
            source=self.bundle/name
            if name in ('receipt_receiver.py','offsite_receipts.py','offsite_model.py'):
                source.write_text((Path(__file__).parent/name).read_text())
            else:source.write_text('# synthetic install source\n')
            dest=Path(target)
            before=None;before_mode=None
            if name in ('keeper.py','ssh_entry.py'):
                dest.write_text('# original fixture '+name);dest.chmod(mode);before=installer.digest(dest);before_mode=mode
            files.append({'source':name,'target':target,'sha256':installer.digest(source),'mode':mode,'beforeSha256':before,'beforeMode':before_mode})
        public=struct.pack('>I',11)+b'ssh-ed25519'+struct.pack('>I',32)+bytes(range(32))
        policy={'schemaVersion':1,'managedBy':'comic-diary-offsite-v1','enabled':False,'storageIds':{'pc':'pc-'+'1'*16,'cloud':'gdrive-'+'2'*16},'signerSha256':hashlib.sha256(public).hexdigest()}
        (self.bundle/'offsite-public.json').write_text(json.dumps(policy))
        (self.bundle/'offsite-allowed-signers').write_text('comic-diary-backup-pc namespaces="comic-diary-offsite-v1" ssh-ed25519 '+base64.b64encode(public).decode()+'\n')
        for row in files:row['sha256']=installer.digest(self.bundle/row['source'])
        self.plan={'schemaVersion':1,'managedBy':'comic-diary-offsite-receipts-v1','files':files,
                   'exporterSha256':installer.digest(self.program/'exporter.py'),'stateExpectedAbsent':True,'unchanged':self.unchanged}
        self.save()
        self.backup=self.root/'REAL_BACKUP_MUST_NOT_CHANGE';self.backup.write_bytes(b'preserved')

    def save(self):
        self.manifest=self.bundle/'bundle.json';self.manifest.write_text(json.dumps(self.plan))

    def tearDown(self):
        for p in reversed(self.patches):p.stop()
        self.temp.cleanup()

    def test_default_plan_does_not_apply_or_write(self):
        with patch.object(installer.os,'geteuid',return_value=0),patch.object(installer,'read_bundle',return_value=self.plan),patch.object(installer,'preflight'),patch.object(installer,'apply') as apply,patch('sys.argv',['installer','--bundle',str(self.bundle)]),contextlib.redirect_stdout(io.StringIO()) as output:
            installer.main();apply.assert_not_called();self.assertEqual(json.loads(output.getvalue())['writes'],0)
        self.assertFalse(self.state.exists())

    def test_scope_and_reviewed_digest_and_off_are_mandatory(self):
        with self.assertRaises(ValueError):installer.read_bundle(self.bundle,'0'*64)
        self.plan['files'][0]['target']='/etc/shadow';self.save()
        with self.assertRaises(ValueError):installer.read_bundle(self.bundle)
        self.plan['files'][0]['target']=self.targets[self.plan['files'][0]['source']];self.save()
        with patch.object(installer.subprocess,'run'):
            installer.read_bundle(self.bundle)
        policy=json.loads((self.bundle/'offsite-public.json').read_text());policy['enabled']=True
        (self.bundle/'offsite-public.json').write_text(json.dumps(policy))
        next(r for r in self.plan['files'] if r['source']=='offsite-public.json')['sha256']=installer.digest(self.bundle/'offsite-public.json');self.save()
        with patch.object(installer.subprocess,'run'),self.assertRaisesRegex(ValueError,'INSTALL_MUST_BE_OFF'):installer.read_bundle(self.bundle)

    def test_install_off_and_exact_rollback_preserve_state_and_backups(self):
        before={k:Path(v).read_bytes() for k,v in self.targets.items() if Path(v).exists()}
        with patch.object(installer.subprocess,'run'),contextlib.redirect_stdout(io.StringIO()) as output:
            installer.apply(self.bundle,self.plan)
        result=json.loads(output.getvalue());self.assertEqual(result['status'],'INSTALLED_OFF')
        for row in self.plan['files']:self.assertEqual(installer.digest(Path(row['target'])),row['sha256'])
        (self.state/'ledger.json').write_text('preserve audit evidence')
        with contextlib.redirect_stdout(io.StringIO()):installer.restore(Path(result['rollbackRecord']))
        for name,target in self.targets.items():
            if name in before:self.assertEqual(Path(target).read_bytes(),before[name])
            else:self.assertFalse(Path(target).exists())
        self.assertEqual((self.state/'ledger.json').read_text(),'preserve audit evidence')
        self.assertEqual(self.backup.read_bytes(),b'preserved')

    def test_failure_after_rename_restores_all_changed_targets(self):
        real=installer.atomic;thrown=[False]
        def fail_after(path,data,mode):
            real(path,data,mode)
            if path==Path(self.targets['keeper.py']) and not thrown[0]:
                thrown[0]=True;raise OSError('SYNTHETIC_FSYNC_FAILURE_AFTER_RENAME')
        with patch.object(installer,'atomic',side_effect=fail_after),patch.object(installer.subprocess,'run'):
            with self.assertRaises(OSError):installer.apply(self.bundle,self.plan)
        self.assertTrue(thrown[0])
        for name,target in self.targets.items():
            if name in ('keeper.py','ssh_entry.py'):self.assertEqual(Path(target).read_text(),'# original fixture '+name)
            else:self.assertFalse(Path(target).exists())
        self.assertEqual(self.backup.read_bytes(),b'preserved')

    def test_unknown_existing_resource_and_changed_baseline_stop(self):
        Path(self.targets['receipt-wrapper']).write_text('unknown')
        with self.assertRaises(ValueError):installer.preflight(self.plan)
        self.assertFalse(self.state.exists())

    def test_rollback_drift_does_not_overwrite_unknown_changes(self):
        with patch.object(installer.subprocess,'run'),contextlib.redirect_stdout(io.StringIO()) as output:installer.apply(self.bundle,self.plan)
        result=json.loads(output.getvalue());Path(self.targets['keeper.py']).write_text('operator-change')
        with self.assertRaises(ValueError):installer.restore(Path(result['rollbackRecord']))
        self.assertEqual(Path(self.targets['keeper.py']).read_text(),'operator-change')


if __name__=='__main__':unittest.main()
