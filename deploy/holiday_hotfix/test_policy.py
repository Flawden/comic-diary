import copy
import datetime as dt
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import policy


class EventTests(unittest.TestCase):
    def event(self):
        return {'repository': {'full_name': policy.REPO}, 'pull_request': {
            'base': {'ref': 'master', 'sha': policy.BASE, 'repo': {'full_name': policy.REPO}},
            'head': {'ref': policy.BRANCH, 'sha': 'a' * 40, 'repo': {'full_name': policy.REPO}}}}

    def test_exact_frozen_event(self):
        self.assertEqual(policy.validate_event(self.event()), 'a' * 40)

    def test_other_branches_forks_and_drift_reject(self):
        for side, field, value in [('head', 'ref', 'staging'), ('head', 'sha', 'x'*40), ('base', 'sha', 'b'*40), ('base', 'ref', 'staging')]:
            with self.subTest(side=side, field=field):
                e=self.event(); e['pull_request'][side][field]=value
                with self.assertRaises(ValueError): policy.validate_event(e)
        e=self.event();e['pull_request']['head']['repo']['full_name']='fork/comic-diary'
        with self.assertRaises(ValueError): policy.validate_event(e)


class SourceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
        self.git('init','-q');self.git('config','user.name','isolated QA');self.git('config','user.email','qa@example.invalid')
        self.write('src/app.ts','unchanged product')
        self.write(policy.CORRECTION_PATH,'approved fixed storage behavior')
        self.write('Dockerfile','fixed Dockerfile')
        self.write('.github/workflows/ci.yml','  publish:\n    if: staging-only\n\n  deploy:\n    if: master && false\n\n  deploy-staging:\n    if: staging-only\n')
        self.base=self.commit();self.write('src/holiday.ts','approved holiday');self.product=self.commit()
        self.addCleanup(patch.stopall);patch.object(policy,'BASE',self.base).start();patch.object(policy,'PRODUCT',self.product).start()
        patch.object(policy,'CORRECTION',self.product).start()

    def git(self,*args):
        return subprocess.check_output(['git',*args],cwd=self.root,stderr=subprocess.DEVNULL)

    def write(self,path,text):
        p=self.root/path;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(text)

    def commit(self):
        self.git('add','-A');self.git('commit','-qm','isolated fixture');return self.git('rev-parse','HEAD').decode().strip()

    def test_approved_product_plus_control_files(self):
        self.write('deploy/holiday_hotfix/policy.py','reviewed policy');self.commit()
        result=policy.verify_source(self.git)
        self.assertEqual(result['tree'],self.git('rev-parse','HEAD^{tree}').decode().strip())
        self.assertEqual(result['product'],self.product)

    def test_product_schema_dependency_and_docker_drift_reject(self):
        for path in ['src/app.ts','src/holiday.ts',policy.CORRECTION_PATH,'drizzle/0074.sql','package.json','Dockerfile','deploy/compose.production.yml','public/new.js','.github/workflows/unrelated.yml','scripts/unknown.mjs']:
            with self.subTest(path=path):
                self.git('reset','--hard',self.product);self.git('clean','-fd');self.write(path,'unapproved');self.commit()
                with self.assertRaises(ValueError):policy.verify_source(self.git)

    def test_ordinary_publish_and_deploy_cannot_change(self):
        original=(self.root/'.github/workflows/ci.yml').read_text()
        self.write('.github/workflows/ci.yml',original.replace('master && false','master && true'));self.commit()
        with self.assertRaises(ValueError):policy.verify_source(self.git)

    def test_control_files_cannot_be_executable_or_deleted(self):
        self.write('deploy/holiday_hotfix/policy.py','policy');self.commit()
        self.git('update-index','--chmod=+x','deploy/holiday_hotfix/policy.py');self.git('commit','-qm','mode drift')
        with self.assertRaises(ValueError):policy.verify_source(self.git)


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        self.now=dt.datetime(2026,12,30,12,tzinfo=dt.timezone.utc)
        self.identity={'sha':'a'*40,'tree':'b'*40,'base':policy.BASE,'product':policy.PRODUCT}
        self.record={'schema':'HOLIDAY_ISOLATED_QA_V1','sha':'a'*40,'tree':'b'*40,'base':policy.BASE,'product':policy.PRODUCT,
          'imageId':'sha256:'+'c'*64,'digest':None,'runId':'123','attempt':'1','createdAt':'2026-12-30T12:00:00Z',
          'status':'PASS','scenarios':12,'pageVisits':84,'migrations':58,'runtimeUnprivileged':True,'noExternalRequests':True,'runtimeOnOff':True}

    def test_genuine_matching_qa(self):
        self.assertEqual(policy.verify_qa(self.record,self.identity,'123','1',self.now),self.record['imageId'])

    def test_stale_mismatched_skipped_and_self_asserted_receipts_reject(self):
        changes={'sha':'d'*40,'tree':'d'*40,'base':'d'*40,'product':'d'*40,'runId':'124','attempt':'2','imageId':'moving:tag',
          'status':'skipped','scenarios':0,'pageVisits':0,'migrations':57,'runtimeUnprivileged':False,
          'noExternalRequests':False,'runtimeOnOff':False,'createdAt':'2026-12-29T12:00:00Z','schema':'STAGING_DEPLOYMENT_RECEIPT'}
        for key,value in changes.items():
            with self.subTest(key=key):
                r=copy.deepcopy(self.record);r[key]=value
                with self.assertRaises(ValueError):policy.verify_qa(r,self.identity,'123','1',self.now)
        for key in ['scenarios','migrations']:
            r=copy.deepcopy(self.record);r[key]=True
            with self.assertRaises(ValueError):policy.verify_qa(r,self.identity,'123','1',self.now)
        r=copy.deepcopy(self.record);r['extra']='self-authority'
        with self.assertRaises(ValueError):policy.verify_qa(r,self.identity,'123','1',self.now)


class CITests(unittest.TestCase):
    def setUp(self):
        self.sha='a'*40
        self.run={'head_sha':self.sha,'head_branch':'master','event':'push','status':'completed','conclusion':'success',
          'path':'.github/workflows/ci.yml','repository':{'full_name':policy.REPO}}
        self.jobs=[{'name':name,'status':'completed','conclusion':'success'} for name in ['Verify','Windows backup client','PostgreSQL release checks','Classify complete release diff']]

    def test_required_ci_positive(self):
        self.assertTrue(policy.verify_ci(self.run,self.jobs,self.sha))

    def test_wrong_workflow_commit_branch_or_incomplete_ci_reject(self):
        for key,value in {'head_sha':'b'*40,'head_branch':policy.BRANCH,'event':'pull_request','status':'in_progress','conclusion':'skipped','path':'.github/workflows/fake.yml'}.items():
            r=copy.deepcopy(self.run);r[key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):policy.verify_ci(r,self.jobs,self.sha)
        for conclusion in ['skipped','failure',None]:
            jobs=copy.deepcopy(self.jobs);jobs[0]['conclusion']=conclusion
            with self.assertRaises(ValueError):policy.verify_ci(self.run,jobs,self.sha)
        with self.assertRaises(ValueError):policy.verify_ci(self.run,self.jobs[1:],self.sha)
        with self.assertRaises(ValueError):policy.verify_ci(self.run,self.jobs+self.jobs[:1],self.sha)


class ReleaseTests(SourceTests):
    def merged(self):
        self.git('checkout','-qb','release-head')
        self.git('checkout','-B','master',self.base)
        self.git('merge','--no-ff','release-head','-m','normal protected merge')
        sha=self.git('rev-parse','HEAD').decode().strip()
        event={'ref':'refs/heads/master','repository':{'full_name':policy.REPO},'sender':{'login':'Flawden'},'inputs':{'expected_sha':sha}}
        run={'head_sha':sha,'head_branch':'master','event':'push','status':'completed','conclusion':'success','path':'.github/workflows/ci.yml','repository':{'full_name':policy.REPO}}
        jobs=[{'name':name,'status':'completed','conclusion':'success'} for name in ['Verify','Windows backup client','PostgreSQL release checks','Classify complete release diff']]
        return event,run,jobs

    def test_owner_dispatch_of_exact_normal_merge(self):
        e,r,j=self.merged()
        self.assertEqual(policy.verify_release(self.git,e,r,j)['sha'],r['head_sha'])

    def test_nonowner_old_sha_other_ref_and_squash_reject(self):
        e,r,j=self.merged()
        for field,value in [('sender',{'login':'other'}),('ref','refs/heads/staging'),('inputs',{'expected_sha':self.product})]:
            bad=copy.deepcopy(e);bad[field]=value
            with self.subTest(field=field),self.assertRaises(ValueError):policy.verify_release(self.git,bad,r,j)
        self.git('reset','--hard',self.product)
        e['inputs']['expected_sha']=self.product;r['head_sha']=self.product
        with self.assertRaises(ValueError):policy.verify_release(self.git,e,r,j)


if __name__=='__main__':unittest.main()
