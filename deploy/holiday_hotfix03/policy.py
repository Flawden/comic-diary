"""PR88 frozen admission. No deployment capability; previous lanes remain independent."""
import argparse
import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess

BASE = 'ddc7c9f640c015c1ab5953ba9720cecc741e1a6b'
PRODUCT = '7a8097a0d48db73dffc0c97677113b644b1ee743'
BRANCH = 'codex/holiday-hotfix-03'
REPO = 'Flawden/comic-diary'
PR = 88
SHA = re.compile(r'[a-f0-9]{40}')
IMAGE = re.compile(r'sha256:[a-f0-9]{64}')
CONTROL = {
 '.github/workflows/ci.yml', '.github/workflows/holiday-hotfix03-qa.yml',
 '.github/workflows/holiday-hotfix03.yml', 'deploy/holiday_hotfix03/qa.py',
 'deploy/holiday_hotfix03/build.py', 'deploy/holiday_hotfix03/policy.py',
 'deploy/holiday_hotfix03/test_policy.py', 'scripts/holiday03-image-qa.mjs',
 'docs/holiday-hotfix03/CONTROL-WINDOW.md', 'deploy/holiday_hotfix/test_workflow.py',
}


def need(ok, reason):
 if not ok: raise ValueError(reason)

def old_policy():
 spec=importlib.util.spec_from_file_location('holiday01_frozen',Path(__file__).parents[1]/'holiday_hotfix/policy.py')
 module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 return module

def text(git,*args): return git(*args).decode().strip()

def replace(value,old,new):
 need(value.count(old)==1,'EXACT_CI_ANCHOR_REQUIRED')
 return value.replace(old,new)

def render_ci(original):
 value=replace(original,'      - name: PR87 frozen lane adversarial tests',
  "      - name: PR88 frozen lane adversarial tests\n        run: python3 -m unittest discover -s deploy/holiday_hotfix03 -p 'test*.py' -v\n\n      - name: PR87 frozen lane adversarial tests")
 value=replace(value,'  staging-release-gate:\n',"  holiday03-acceptance:\n    if: github.event_name == 'pull_request' && github.head_ref == 'codex/holiday-hotfix-03' && github.base_ref == 'master'\n    permissions:\n      contents: read\n    uses: ./.github/workflows/holiday-hotfix03-qa.yml\n\n  staging-release-gate:\n")
 value=replace(value,'    needs: [classify, holiday-acceptance, holiday02-acceptance]','    needs: [classify, holiday-acceptance, holiday02-acceptance, holiday03-acceptance]')
 value=replace(value,"&& github.head_ref != 'codex/holiday-hotfix-02'", "&& github.head_ref != 'codex/holiday-hotfix-02' && github.head_ref != 'codex/holiday-hotfix-03'")
 value=replace(value,'          HOLIDAY02_QA_JSON: ${{ needs.holiday02-acceptance.outputs.receipt }}',
  '          HOLIDAY02_QA_JSON: ${{ needs.holiday02-acceptance.outputs.receipt }}\n          HOLIDAY03_QA_RESULT: ${{ needs.holiday03-acceptance.result }}\n          HOLIDAY03_QA_JSON: ${{ needs.holiday03-acceptance.outputs.receipt }}')
 value=replace(value,'            python3 deploy/holiday_hotfix02/policy.py admit --qa "$RUNNER_TEMP/holiday02-qa.json"',
  '            python3 deploy/holiday_hotfix02/policy.py admit --qa "$RUNNER_TEMP/holiday02-qa.json"\n          elif [ "$GITHUB_HEAD_REF" = "codex/holiday-hotfix-03" ]; then\n            test "$HOLIDAY03_QA_RESULT" = success || exit 1\n            printf "%s" "$HOLIDAY03_QA_JSON" > "$RUNNER_TEMP/holiday03-qa.json"\n            export CURRENT_MASTER_SHA="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/master" --jq .object.sha)"\n            python3 deploy/holiday_hotfix03/policy.py admit --qa "$RUNNER_TEMP/holiday03-qa.json"')
 return value


def render_qa(original):
 value=original.replace('Holiday 02','Holiday 03').replace('holiday02','holiday03').replace('holiday_hotfix02','holiday_hotfix03')
 return value


def render_publication(original):
 return original.replace('PR87','PR88').replace('pr87','pr88').replace('pulls/87','pulls/88').replace('holiday02','holiday03').replace('holiday_hotfix02','holiday_hotfix03').replace('HOLIDAY02_','HOLIDAY03_')


def render_image_qa(original):
 start=original.index('// Local-only proof.');end=original.index('\nconst imageInfo=',start)
 value=original[:start]+"const identity=JSON.parse(execFileSync(process.platform==='win32'?'python':'python3',['deploy/holiday_hotfix03/qa.py','source'],{encoding:'utf8'}));"+original[end:]
 return value.replace('HOLIDAY03_LOCAL_ONLY_QA_V1','HOLIDAY03_LANE_QA_V1').replace('latest-holiday03-local-qa.json','latest-holiday03-qa.json').replace('/** LOCAL ONLY actual-image experiment. Cannot satisfy any release gate. Private synthetic DB, no host ports or registry writes. */','/** PR88 frozen actual-image QA. No publication or deployment authority. */')


def render_legacy_test(original):
 return replace(original,'        self.assertEqual(actual,lane.render_ci(candidate))',
  "        spec3=importlib.util.spec_from_file_location('pr88_contract',ROOT/'deploy/holiday_hotfix03/policy.py')\n        lane3=importlib.util.module_from_spec(spec3);spec3.loader.exec_module(lane3)\n        self.assertEqual(actual,lane3.render_ci(lane.render_ci(candidate)))")


def render_qa_helper(original):
 return original.replace('holiday_hotfix02','holiday_hotfix03').replace('holiday02','holiday03')


def _verify_source(git):
 git('merge-base','--is-ancestor',BASE,'HEAD')
 git('merge-base','--is-ancestor',PRODUCT,'HEAD')
 need(not git('diff','--name-only','HEAD').strip() and not git('ls-files','--others','--exclude-standard').strip(),'CLEAN_SOURCE_REQUIRED')
 paths=[x for x in git('diff','--name-only','--no-renames','-z',PRODUCT,'HEAD').decode().split('\0') if x]
 need(all(x in CONTROL for x in paths),'FROZEN_PRODUCT_BLOBS_REQUIRED')
 for x in paths: need(text(git,'ls-tree','HEAD','--',x).startswith('100644 '),'REGULAR_CONTROL_FILES_ONLY')
 for target,template,render in [
  ('.github/workflows/ci.yml','.github/workflows/ci.yml',render_ci),
  ('.github/workflows/holiday-hotfix03-qa.yml','.github/workflows/holiday-hotfix02-qa.yml',render_qa),
  ('.github/workflows/holiday-hotfix03.yml','.github/workflows/holiday-hotfix02.yml',render_publication),
  ('scripts/holiday03-image-qa.mjs','scripts/holiday03-image-qa.mjs',render_image_qa),
  ('deploy/holiday_hotfix/test_workflow.py','deploy/holiday_hotfix/test_workflow.py',render_legacy_test),
  ('deploy/holiday_hotfix03/qa.py','deploy/holiday_hotfix02/qa.py',render_qa_helper),
  ('deploy/holiday_hotfix03/build.py','deploy/holiday_hotfix02/build.py',render_qa_helper)]:
  need(git('show','HEAD:'+target).decode()==render(git('show',PRODUCT+':'+template).decode()),'EXACT_REVIEWED_WORKFLOW_REQUIRED')
 # CI exact rendering preserves all ordinary and PR86 release jobs byte-for-byte.
 return {'sha':text(git,'rev-parse','HEAD'),'tree':text(git,'rev-parse','HEAD^{tree}'),'base':BASE,'product':PRODUCT}

def verify_source(git):
 try:return _verify_source(git)
 except (subprocess.CalledProcessError,UnicodeError) as error:raise ValueError('FROZEN_SOURCE_PROVENANCE_REQUIRED') from error

def validate_event(event):
 pr=event.get('pull_request',{});base=pr.get('base',{});head=pr.get('head',{})
 need(event.get('repository',{}).get('full_name')==REPO and type(event.get('number')) is int and event['number']==PR and
  base.get('ref')=='master' and base.get('sha')==BASE and base.get('repo',{}).get('full_name')==REPO and
  head.get('repo',{}).get('full_name')==REPO and head.get('ref')==BRANCH and
  isinstance(head.get('sha'),str) and SHA.fullmatch(head['sha']),'EXACT_PR88_EVENT_REQUIRED')
 return head['sha']

def verify_qa(record,identity,run_id,attempt,now):
 need(isinstance(record,dict),'EXACT_QA_RECORD_REQUIRED')
 extra={'publicationAuthorized','productionDeploymentAuthorized','performanceScenarios','frameSamplesPerState'}
 need(all(record.get(k) is False for k in ['publicationAuthorized','productionDeploymentAuthorized']),'NO_QA_RELEASE_AUTHORITY')
 need(type(record.get('performanceScenarios')) is int and record['performanceScenarios']==12 and
  type(record.get('frameSamplesPerState')) is int and record['frameSamplesPerState']==240,'COMPLETE_PERFORMANCE_REQUIRED')
 converted={k:v for k,v in record.items() if k not in extra}
 need(converted.get('schema')=='HOLIDAY03_LANE_QA_V1' and type(converted.get('pageVisits')) is int and converted['pageVisits']==98,'PR88_COMPLETE_QA_REQUIRED')
 converted['schema']='HOLIDAY_ISOLATED_QA_V1';converted['pageVisits']=84
 return old_policy().verify_qa(converted,identity,run_id,attempt,now)

def verify_release(git,event,run,jobs,pr):
 identity=verify_source(git)
 need(event.get('ref')=='refs/heads/master' and event.get('repository',{}).get('full_name')==REPO and event.get('sender',{}).get('login')=='Flawden' and
  event.get('inputs',{}).get('expected_sha')==identity['sha'],'OWNER_EXACT_MASTER_DISPATCH_REQUIRED')
 parents=text(git,'rev-list','--parents','-n','1','HEAD').split()
 need(len(parents)==3 and parents[1]==BASE,'NORMAL_MERGE_ON_FROZEN_BASE_REQUIRED')
 need(text(git,'rev-parse',parents[2]+'^{tree}')==identity['tree'],'EXACT_ACCEPTED_MERGE_TREE_REQUIRED')
 need(isinstance(pr,dict) and type(pr.get('number')) is int and pr['number']==PR and pr.get('merged') is True and pr.get('state')=='closed' and pr.get('merge_commit_sha')==identity['sha'] and pr.get('base',{}).get('ref')=='master' and pr.get('base',{}).get('repo',{}).get('full_name')==REPO and pr.get('head',{}).get('ref')==BRANCH and pr.get('head',{}).get('repo',{}).get('full_name')==REPO and pr.get('head',{}).get('sha')==parents[2],'EXACT_MERGED_PR88_REQUIRED')
 need(type(run.get('id')) is int and run['id']>0 and run.get('id')==int(event['inputs'].get('ci_run_id','0')),'EXACT_CI_RUN_ID_REQUIRED')
 old_policy().verify_ci(run,jobs,identity['sha'])
 return identity

def main():
 parser=argparse.ArgumentParser();parser.add_argument('action',choices=['source','admit','release','attest']);parser.add_argument('--qa',type=Path);parser.add_argument('--pr',type=Path);parser.add_argument('--ci-run',type=Path);parser.add_argument('--ci-jobs',type=Path);args=parser.parse_args()
 def git(*args): return subprocess.check_output(['git',*args],stderr=subprocess.DEVNULL)
 identity=verify_source(git)
 if args.action=='admit':
  need(os.environ.get('GITHUB_EVENT_NAME')=='pull_request' and os.environ.get('CURRENT_MASTER_SHA')==BASE,'PR_CURRENT_FROZEN_MASTER_REQUIRED')
  head=validate_event(json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()))
  need(text(git,'rev-parse',head+'^{tree}')==identity['tree'],'EXACT_TESTED_MERGE_TREE_REQUIRED')
  verify_qa(json.loads(args.qa.read_text()),{**identity,'sha':head},os.environ['GITHUB_RUN_ID'],os.environ['GITHUB_RUN_ATTEMPT'],dt.datetime.now(dt.timezone.utc))
  print(json.dumps({'mode':'FROZEN_PR88_QA','stagingDeploymentClaimed':False,'ordinaryProductionReleaseHeld':True,**identity,'sha':head}))
 elif args.action=='attest':
  need(os.environ.get('GITHUB_EVENT_NAME')=='workflow_dispatch','DISPATCH_ONLY')
  ref=os.environ.get('HOLIDAY_QA_IMAGE','');need(re.fullmatch(r'ghcr\.io/flawden/comic-diary@sha256:[a-f0-9]{64}',ref),'EXACT_PULLED_REGISTRY_REF_REQUIRED')
  verify_qa(json.loads(args.qa.read_text()),{**identity,'digest':ref.split('@')[1]},os.environ['GITHUB_RUN_ID'],os.environ['GITHUB_RUN_ATTEMPT'],dt.datetime.now(dt.timezone.utc))
  print('PR88_PULLED_DIGEST_QA_VERIFIED_NO_DEPLOYMENT_AUTHORITY')
 elif args.action=='release':
  need(os.environ.get('GITHUB_EVENT_NAME')=='workflow_dispatch' and os.environ.get('CURRENT_MASTER_SHA')==identity['sha'],'CURRENT_MASTER_OWNER_DISPATCH_ONLY')
  jobs=json.loads(args.ci_jobs.read_text());need(type(jobs.get('total_count')) is int and jobs['total_count']==len(jobs.get('jobs',[])),'COMPLETE_CI_JOBS_REQUIRED')
  identity=verify_release(git,json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()),json.loads(args.ci_run.read_text()),jobs['jobs'],json.loads(args.pr.read_text()))
  print(json.dumps(identity))
 else: print(json.dumps(identity))

if __name__=='__main__':main()
