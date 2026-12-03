import importlib.util,pathlib,unittest,sys,tempfile,hashlib
from unittest.mock import patch
ROOT=pathlib.Path(__file__).parent
sys.path.insert(0,str(ROOT))
def module(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/(name+'.py'));value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
manager=module('manager');promotion=module('promotion')
receipt=module('verify_receipt')
class StageBoundary(unittest.TestCase):
    def test_image_identity_is_fixed_repository_and_strict(self):
        self.assertEqual(manager.identity('a'*40,'sha256:'+'b'*64),'ghcr.io/flawden/comic-diary-stage@sha256:'+'b'*64)
        for sha,digest in [('master','sha256:'+'b'*64),('a'*40,'latest'),('a'*40+';id','sha256:'+'b'*64)]:
            with self.assertRaises(ValueError):manager.identity(sha,digest)
    def event(self,head='staging',repo='Flawden/comic-diary'):
        return {'pull_request':{'base':{'ref':'master'},'head':{'ref':head,'sha':'a'*40,'repo':{'full_name':repo}}}}
    def test_feature_and_fork_cannot_skip_staging(self):
        for event in [self.event('codex/feature'),self.event(repo='someone/fork')]:
            with self.assertRaises(ValueError):promotion.validate_event(event,'Flawden/comic-diary')
    def test_staged_and_merge_tree_must_match(self):
        with patch.object(promotion.subprocess,'check_output',side_effect=['tree1\n','tree2\n']):
            with self.assertRaises(ValueError):promotion.validate_event(self.event(),'Flawden/comic-diary')
        with patch.object(promotion.subprocess,'check_output',side_effect=['tree1\n','tree1\n']):self.assertEqual(promotion.validate_event(self.event(),'Flawden/comic-diary'),'a'*40)
    def test_host_operations_are_scoped(self):
        text=(ROOT/'manager.py').read_text();self.assertNotIn('/opt/comic-diary/',text);self.assertNotIn('compose.production',text);self.assertNotIn('system prune',text);self.assertIn("'--project-name','comic-diary-stage'",text)
    def test_low_host_memory_refuses_deployment_before_docker(self):
        with patch.object(manager,'available_mb',return_value=100),patch.object(manager,'command') as command:
            with self.assertRaises(RuntimeError):manager.deploy('a'*40,'sha256:'+'b'*64)
            command.assert_not_called()
    def test_ssh_shell_and_injection_are_denied(self):
        import subprocess,sys,os
        for value in ['id','bash','deploy master latest','probe '+('a'*40)+';id','watch','deploy '+('a'*40)+' sha256:'+('b'*64)+' extra']:
            result=subprocess.run([sys.executable,str(ROOT/'ssh_entry.py')],env={**os.environ,'SSH_ORIGINAL_COMMAND':value},capture_output=True)
            self.assertEqual(result.returncode,1);self.assertIn(b'STAGING_COMMAND_REFUSED',result.stderr)
    def test_receipt_requires_actual_installed_host_sources(self):
        with tempfile.TemporaryDirectory() as directory:
            source=pathlib.Path(directory)
            for name in receipt.FILES:(source/name).write_text('reviewed source')
            value={'status':'PASS','sha':'a'*40,'digest':'sha256:'+'b'*64,'mailDisabled':True,'historicalHashesMatch':True,'privateIngress':True,'secureLoginAndAuthenticatedPages':True,'basicAuthIngress':True,'hostConfigHashes':{name:hashlib.sha256((source/name).read_bytes()).hexdigest() for name in receipt.FILES}}
            receipt.validate_receipt(value,'a'*40,source=source)
            (source/'compose.yml').write_text('different host configuration')
            with self.assertRaises(ValueError):receipt.validate_receipt(value,'a'*40,source=source)
    def test_stage_image_is_not_a_production_rollback_candidate(self):
        import datetime as dt
        sys.path.insert(0,str(ROOT.parent/'disk-guard'))
        from retention_policy import plan, REPOSITORIES
        image={'id':'sha256:'+'b'*64,'refs':[manager.REPOSITORY+'@sha256:'+'b'*64]}
        result=plan([image],[],{}, {},{},[],dt.datetime.now(dt.timezone.utc),scopes=['production'])
        self.assertEqual(result['environments']['production']['ownedUniqueImages'],0)
        self.assertEqual(result['environments']['production']['rollbackImageIds'],[])
        self.assertEqual(result['resources'][0]['action'],'KEEP')
        self.assertEqual(result['resources'][0]['owners'],[])
if __name__=='__main__':unittest.main()
