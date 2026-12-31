import copy
import datetime as dt
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import policy

REPO_ROOT=Path(__file__).resolve().parents[2]
def original(path):return subprocess.check_output(['git','show',policy.PRODUCT+':'+path],cwd=REPO_ROOT).decode()

class FrozenSource(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
  names=['.github/workflows/ci.yml','.github/workflows/holiday-hotfix02-qa.yml','.github/workflows/holiday-hotfix02.yml','scripts/holiday03-image-qa.mjs','deploy/holiday_hotfix/test_workflow.py','deploy/holiday_hotfix02/qa.py','deploy/holiday_hotfix02/build.py']
  self.templates={p:original(p) for p in names}
  self.git('init','-q');self.git('config','user.name','isolated');self.git('config','user.email','qa@example.invalid')
  for p,s in self.templates.items():self.write(p,s)
  self.write('src/app.ts','original');self.base=self.commit();self.write('src/app.ts','accepted PR88 product');self.product=self.commit()
  self.addCleanup(patch.stopall);patch.object(policy,'BASE',self.base).start();patch.object(policy,'PRODUCT',self.product).start()
  for target,template,fn in [
   ('.github/workflows/ci.yml','.github/workflows/ci.yml',policy.render_ci),
   ('.github/workflows/holiday-hotfix03-qa.yml','.github/workflows/holiday-hotfix02-qa.yml',policy.render_qa),
   ('.github/workflows/holiday-hotfix03.yml','.github/workflows/holiday-hotfix02.yml',policy.render_publication),
   ('scripts/holiday03-image-qa.mjs','scripts/holiday03-image-qa.mjs',policy.render_image_qa),
   ('deploy/holiday_hotfix/test_workflow.py','deploy/holiday_hotfix/test_workflow.py',policy.render_legacy_test),
   ('deploy/holiday_hotfix03/qa.py','deploy/holiday_hotfix02/qa.py',policy.render_qa_helper),
   ('deploy/holiday_hotfix03/build.py','deploy/holiday_hotfix02/build.py',policy.render_qa_helper)]:self.write(target,fn(self.templates[template]))
  self.control=self.commit()
 def git(self,*a):return subprocess.check_output(['git',*a],cwd=self.root,stderr=subprocess.DEVNULL)
 def write(self,p,s):p=self.root/p;p.parent.mkdir(parents=True,exist_ok=True);p.write_text(s,encoding='utf8')
 def commit(self):self.git('add','-A');self.git('commit','-qm','fixture');return self.git('rev-parse','HEAD').decode().strip()
 def test_valid_frozen_source(self):self.assertEqual(policy.verify_source(self.git)['product'],self.product)
 def test_app_schema_dependencies_old_policy_and_new_workflows_cannot_drift(self):
  for p in ['src/app.ts','drizzle/0079.sql','package.json','deploy/holiday_hotfix/policy.py','.github/workflows/other.yml','public/injected.js']:
   with self.subTest(path=p):
    self.git('reset','--hard',self.control);self.write(p,'unexpected');self.commit()
    with self.assertRaises((ValueError,subprocess.CalledProcessError)):policy.verify_source(self.git)
 def test_workflow_and_image_qa_tampering_reject(self):
  for p in ['.github/workflows/ci.yml','.github/workflows/holiday-hotfix03.yml','.github/workflows/holiday-hotfix03-qa.yml','scripts/holiday03-image-qa.mjs','deploy/holiday_hotfix03/qa.py','deploy/holiday_hotfix03/build.py']:
   with self.subTest(path=p):
    self.git('reset','--hard',self.control);self.write(p,(self.root/p).read_text()+'\n# unexpected\n');self.commit()
    with self.assertRaises(ValueError):policy.verify_source(self.git)
 def test_dirty_and_untracked_source_reject(self):
  self.write('src/app.ts','dirty')
  with self.assertRaises(ValueError):policy.verify_source(self.git)
  self.git('reset','--hard',self.control);self.write('unknown','untracked')
  with self.assertRaises(ValueError):policy.verify_source(self.git)
 def test_mode_or_deletion_reject(self):
  p='.github/workflows/holiday-hotfix03.yml';self.git('update-index','--chmod=+x',p);self.git('commit','-qm','mode')
  with self.assertRaises(ValueError):policy.verify_source(self.git)
  self.git('reset','--hard',self.control);self.git('rm',p);self.commit()
  with self.assertRaises(ValueError):policy.verify_source(self.git)
 def test_ordinary_and_pr86_jobs_unchanged(self):
  old=policy.old_policy();candidate=policy.render_ci(self.templates['.github/workflows/ci.yml'])
  for job in ['publish','deploy','deploy-staging','holiday-acceptance','holiday02-acceptance']:
   self.assertEqual(old.job(candidate,job),old.job(self.templates['.github/workflows/ci.yml'],job))

 def test_new_workflow_permissions_gate_and_publication_are_bounded(self):
  ci=policy.render_ci(self.templates['.github/workflows/ci.yml']);old=policy.old_policy()
  qa=policy.render_qa(self.templates['.github/workflows/holiday-hotfix02-qa.yml'])
  publication=policy.render_publication(self.templates['.github/workflows/holiday-hotfix02.yml'])
  gate=old.job(ci,'staging-release-gate')
  self.assertIn('test "$HOLIDAY03_QA_RESULT" = success || exit 1',gate)
  self.assertIn('test "$CLASSIFICATION_RESULT" = success',gate)
  for forbidden in ['secrets.', 'packages: write','continue-on-error','ssh ']:self.assertNotIn(forbidden,qa)
  for required in ['contents: read','workflow_call:','if-no-files-found: error','scripts/holiday03-image-qa.mjs','src/shared/holiday/*.test.ts']:self.assertIn(required,qa)
  for forbidden in ['secrets.DEPLOY','ssh ','docker compose','environment: production','continue-on-error']:self.assertNotIn(forbidden,publication)
  for required in ['workflow_dispatch:','pulls/88','PR88','attest --qa','registry.py "$EXPECTED_SHA"','productionDeploymentAuthorized:false','docker logout']:self.assertIn(required,publication)


class ReceiptAndEvent(unittest.TestCase):
 def setUp(self):
  self.now=dt.datetime(2026,12,30,12,tzinfo=dt.timezone.utc);self.identity={'sha':'a'*40,'tree':'b'*40,'base':policy.BASE,'product':policy.PRODUCT}
  self.record={'schema':'HOLIDAY03_LANE_QA_V1',**self.identity,'imageId':'sha256:'+'c'*64,'digest':None,'runId':'123','attempt':'1','createdAt':'2026-12-30T12:00:00Z','status':'PASS','scenarios':12,'pageVisits':98,'migrations':58,'runtimeUnprivileged':True,'noExternalRequests':True,'runtimeOnOff':True,'performanceScenarios':12,'frameSamplesPerState':240,'publicationAuthorized':False,'productionDeploymentAuthorized':False}
  repo={'full_name':policy.REPO};self.event={'number':88,'repository':repo,'pull_request':{'base':{'ref':'master','sha':policy.BASE,'repo':repo},'head':{'ref':policy.BRANCH,'sha':'a'*40,'repo':repo}}}
 def test_exact_pr_and_receipt(self):
  self.assertEqual(policy.validate_event(self.event),'a'*40);policy.verify_qa(self.record,self.identity,'123','1',self.now)
 def test_wrong_pr_fork_base_or_branch_reject(self):
  for location,key,value in [('event','number',86),('base','sha','c'*40),('head','ref','staging'),('head','repo',{'full_name':'fork/repo'})]:
   e=copy.deepcopy(self.event);target=e if location=='event' else e['pull_request'][location];target[key]=value
   with self.subTest(case=location+key),self.assertRaises(ValueError):policy.validate_event(e)
 def test_receipt_cross_run_skips_stale_omissions_and_extra_keys_reject(self):
  for key,val in {'schema':'HOLIDAY03_LOCAL_ONLY_QA_V1','sha':'c'*40,'tree':'c'*40,'product':policy.BASE,'runId':'124','attempt':'2','status':'skipped','pageVisits':True,'performanceScenarios':11,'frameSamplesPerState':0,'runtimeUnprivileged':False,'noExternalRequests':False,'runtimeOnOff':False,'publicationAuthorized':True,'productionDeploymentAuthorized':True,'createdAt':'2026-12-29T12:00:00Z','imageId':'latest','extra':1}.items():
   r={**self.record,key:val}
   with self.subTest(key=key),self.assertRaises(ValueError):policy.verify_qa(r,self.identity,'123','1',self.now)
  for key in self.record:
   r=dict(self.record);del r[key]
   with self.subTest(missing=key),self.assertRaises(ValueError):policy.verify_qa(r,self.identity,'123','1',self.now)
 def test_registry_digest_binding(self):
  identity={**self.identity,'digest':'sha256:'+'d'*64}
  with self.assertRaises(ValueError):policy.verify_qa(self.record,identity,'123','1',self.now)
  policy.verify_qa({**self.record,'digest':identity['digest']},identity,'123','1',self.now)

 def test_pr87_and_other_schemas_and_future_receipts_reject(self):
  for schema in ['HOLIDAY02_LANE_QA_V1','HOLIDAY03_LOCAL_ONLY_QA_V1','HOLIDAY03_PUBLISHED_CANDIDATE_V1']:
   with self.subTest(schema=schema),self.assertRaises(ValueError):policy.verify_qa({**self.record,'schema':schema},self.identity,'123','1',self.now)
  with self.assertRaises(ValueError):policy.verify_qa({**self.record,'createdAt':'2026-12-30T12:01:01Z'},self.identity,'123','1',self.now)


class Release(FrozenSource):
 def merged(self):
  self.git('checkout','-qb','candidate');self.git('checkout','-B','master',self.base);self.git('merge','--no-ff','candidate','-m','normal merge');sha=self.git('rev-parse','HEAD').decode().strip()
  e={'ref':'refs/heads/master','repository':{'full_name':policy.REPO},'sender':{'login':'Flawden'},'inputs':{'expected_sha':sha,'ci_run_id':'123'}}
  r={'id':123,'head_sha':sha,'head_branch':'master','event':'push','status':'completed','conclusion':'success','path':'.github/workflows/ci.yml','repository':{'full_name':policy.REPO}}
  j=[{'name':n,'status':'completed','conclusion':'success'} for n in ['Verify','Windows backup client','PostgreSQL release checks','Classify complete release diff']]
  pr={'number':88,'merged':True,'state':'closed','merge_commit_sha':sha,'base':{'ref':'master','repo':{'full_name':policy.REPO}},'head':{'ref':policy.BRANCH,'sha':self.control,'repo':{'full_name':policy.REPO}}}
  return e,r,j,pr
 def test_exact_owner_merge_and_required_ci(self):
  e,r,j,pr=self.merged();self.assertEqual(policy.verify_release(self.git,e,r,j,pr)['sha'],r['head_sha'])
 def test_wrong_owner_sha_ci_skip_and_other_pr_reject(self):
  e,r,j,pr=self.merged()
  for field,val in [('sender',{'login':'other'}),('inputs',{'expected_sha':self.product,'ci_run_id':'123'}),('ref','refs/heads/staging')]:
   bad={**e,field:val}
   with self.assertRaises(ValueError):policy.verify_release(self.git,bad,r,j,pr)
  for n in range(len(j)):
   bad=copy.deepcopy(j);bad[n]['conclusion']='skipped'
   with self.assertRaises(ValueError):policy.verify_release(self.git,e,r,bad,pr)
  for key,val in [('number',87),('merged',False),('merge_commit_sha',self.product)]:
   with self.assertRaises(ValueError):policy.verify_release(self.git,e,r,j,{**pr,key:val})

 def test_squash_and_changed_master_base_reject(self):
  e,r,j,pr=self.merged()
  self.git('reset','--hard',self.control);e['inputs']['expected_sha']=self.control;r['head_sha']=self.control
  with self.assertRaises(ValueError):policy.verify_release(self.git,e,r,j,pr)
  self.git('checkout','-B','master',self.base);self.git('merge','--no-ff','candidate','-m','normal merge again');sha=self.git('rev-parse','HEAD').decode().strip();e['inputs']['expected_sha']=sha;r['head_sha']=sha;pr['merge_commit_sha']=sha
  with patch.object(policy,'BASE','f'*40):
   with self.assertRaises(ValueError):policy.verify_release(self.git,e,r,j,pr)

original_real_image=original('scripts/holiday03-image-qa.mjs')
if __name__=='__main__':unittest.main()
