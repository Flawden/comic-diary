"""PR87 frozen admission. No deployment capability; PR86 remains independent."""
import argparse
import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess

BASE = '1c94c6fffef472bc37c17c07213a1eb585bb80d3'
PRODUCT = '62bed50e8b17692b3ae2b3dc9708b12ad8dd02d1'
BRANCH = 'codex/holiday-hotfix-02'
REPO = 'Flawden/comic-diary'
PR = 87
SHA = re.compile(r'[a-f0-9]{40}')
IMAGE = re.compile(r'sha256:[a-f0-9]{64}')
CONTROL = {
 '.github/workflows/ci.yml', '.github/workflows/holiday-hotfix02-qa.yml',
 '.github/workflows/holiday-hotfix02.yml', 'deploy/holiday_hotfix02/qa.py',
 'deploy/holiday_hotfix02/policy.py', 'deploy/holiday_hotfix02/test_policy.py',
 'scripts/holiday02-image-qa.mjs', 'docs/holiday-hotfix02/CONTROL-WINDOW.md',
 'deploy/holiday_hotfix/test_workflow.py',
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
 value=replace(original,'      - name: Frozen holiday admission policy and isolated image guards',
  "      - name: PR87 frozen lane adversarial tests\n        run: python3 -m unittest discover -s deploy/holiday_hotfix02 -p 'test*.py' -v\n\n      - name: Frozen holiday admission policy and isolated image guards")
 value=replace(value,'  staging-release-gate:\n',"  holiday02-acceptance:\n    if: github.event_name == 'pull_request' && github.head_ref == 'codex/holiday-hotfix-02' && github.base_ref == 'master'\n    permissions:\n      contents: read\n    uses: ./.github/workflows/holiday-hotfix02-qa.yml\n\n  staging-release-gate:\n")
 value=replace(value,'    needs: [classify, holiday-acceptance]','    needs: [classify, holiday-acceptance, holiday02-acceptance]')
 value=replace(value,"&& github.head_ref != 'codex/holiday-production-hotfix'", "&& github.head_ref != 'codex/holiday-production-hotfix' && github.head_ref != 'codex/holiday-hotfix-02'")
 value=replace(value,'          HOLIDAY_QA_JSON: ${{ needs.holiday-acceptance.outputs.receipt }}',
  '          HOLIDAY_QA_JSON: ${{ needs.holiday-acceptance.outputs.receipt }}\n          HOLIDAY02_QA_RESULT: ${{ needs.holiday02-acceptance.result }}\n          HOLIDAY02_QA_JSON: ${{ needs.holiday02-acceptance.outputs.receipt }}')
 value=replace(value,'            python3 deploy/holiday_hotfix/policy.py admit --qa "$RUNNER_TEMP/holiday-qa.json"',
  '            python3 deploy/holiday_hotfix/policy.py admit --qa "$RUNNER_TEMP/holiday-qa.json"\n          elif [ "$GITHUB_HEAD_REF" = "codex/holiday-hotfix-02" ]; then\n            test "$HOLIDAY02_QA_RESULT" = success\n            printf "%s" "$HOLIDAY02_QA_JSON" > "$RUNNER_TEMP/holiday02-qa.json"\n            export CURRENT_MASTER_SHA="$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/master" --jq .object.sha)"\n            python3 deploy/holiday_hotfix02/policy.py admit --qa "$RUNNER_TEMP/holiday02-qa.json"')
 return value

def render_qa(original):
 value=replace(original,'  pull_request:\n    branches: [master]', '  workflow_call:\n    outputs:\n      receipt:\n        value: ${{ jobs.isolated-qa.outputs.receipt }}')
 value=replace(value,"    if: github.head_ref == 'codex/holiday-hotfix-02'\n",'')
 value=replace(value,'    name: Holiday 02 actual image QA (no release authority)', '    name: Holiday 02 actual image QA (no release authority)\n    outputs:\n      receipt: ${{ steps.qa.outputs.receipt }}')
 value=replace(value,'      - name: Actual image, synthetic PostgreSQL and browsers\n', '      - name: Actual image, synthetic PostgreSQL and browsers\n        id: qa\n')
 return replace(value,'          node scripts/holiday02-image-qa.mjs', '          node scripts/holiday02-image-qa.mjs\n          printf "receipt=%s\\n" "$(cat .qa/holiday/latest-holiday02-qa.json)" >> "$GITHUB_OUTPUT"')

def render_publication(original):
 value=original.replace('Frozen holiday candidate publication','Frozen PR87 holiday candidate publication').replace('frozen-holiday-candidate','frozen-pr87-holiday-candidate')
 for old,new in [('deploy/holiday_hotfix/policy.py','deploy/holiday_hotfix02/policy.py'),('deploy/holiday_hotfix/run_image_qa.py','deploy/holiday_hotfix02/build.py'),('.qa/holiday/built-image.json','.qa/holiday02/built-image.json'),('scripts/holiday-image-qa.mjs','scripts/holiday02-image-qa.mjs'),('latest-image-qa.json','latest-holiday02-qa.json'),('HOLIDAY_PUBLISHED_CANDIDATE_V1','HOLIDAY02_PUBLISHED_CANDIDATE_V1'),('holiday-published-candidate-','holiday02-published-candidate-')]: value=value.replace(old,new)
 value=replace(value,'          python3 deploy/holiday_hotfix02/policy.py release --ci-run', '          gh api "repos/$GITHUB_REPOSITORY/pulls/87" > "$RUNNER_TEMP/pr87.json"\n          python3 deploy/holiday_hotfix02/policy.py release --pr "$RUNNER_TEMP/pr87.json" --ci-run')
 value=replace(value,'          node -e ', '          python3 deploy/holiday_hotfix02/policy.py attest --qa .qa/holiday/latest-holiday02-qa.json\n          node -e ')
 return replace(value,'            .qa/holiday/image-*/screenshots/*.png','            .qa/holiday/image-*/screenshots/*.png\n            .qa/holiday/image-*/paired-performance.json')

def render_image_qa(original):
 return replace(replace(original,"schema:'HOLIDAY02_ISOLATED_QA_V1'","schema:'HOLIDAY02_LANE_QA_V1'"),'scenarios:12,pageVisits:acceptance.pageVisits,migrations:58','performanceScenarios:performance.results.length,frameSamplesPerState:performance.samplesPerStatePerScenario,scenarios:12,pageVisits:acceptance.pageVisits,migrations:58')

def render_legacy_test(original):
 return replace(original,"        candidate=(ROOT/'.github/workflows/ci.yml').read_text(encoding='utf-8')", "        candidate=subprocess.check_output(['git','show','62bed50e8b17692b3ae2b3dc9708b12ad8dd02d1:.github/workflows/ci.yml'],cwd=ROOT).decode()\n        actual=(ROOT/'.github/workflows/ci.yml').read_text(encoding='utf-8')\n        import importlib.util\n        spec=importlib.util.spec_from_file_location('pr87_contract',ROOT/'deploy/holiday_hotfix02/policy.py')\n        lane=importlib.util.module_from_spec(spec);spec.loader.exec_module(lane)\n        self.assertEqual(actual,lane.render_ci(candidate))\n        for name in ['publish','deploy','deploy-staging','holiday-acceptance']:\n            self.assertEqual(policy.job(actual,name),policy.job(candidate,name))")

def render_qa_helper(original):
 start=original.index('def verify_source(git):');end=original.index("if __name__",start)
 return original[:start]+"def verify_source(git):\n from policy import verify_source as frozen_source\n return frozen_source(git)\n\n"+original[end:]

def _verify_source(git):
 git('merge-base','--is-ancestor',PRODUCT,'HEAD')
 need(not git('diff','--name-only','HEAD').strip() and not git('ls-files','--others','--exclude-standard').strip(),'CLEAN_SOURCE_REQUIRED')
 paths=[x for x in git('diff','--name-only','--no-renames','-z',PRODUCT,'HEAD').decode().split('\0') if x]
 need(all(x in CONTROL for x in paths),'FROZEN_PRODUCT_BLOBS_REQUIRED')
 for x in paths: need(text(git,'ls-tree','HEAD','--',x).startswith('100644 '),'REGULAR_CONTROL_FILES_ONLY')
 for path,render in [('.github/workflows/ci.yml',render_ci),('.github/workflows/holiday-hotfix02-qa.yml',render_qa),('.github/workflows/holiday-hotfix.yml',render_publication),('scripts/holiday02-image-qa.mjs',render_image_qa),('deploy/holiday_hotfix/test_workflow.py',render_legacy_test),('deploy/holiday_hotfix02/qa.py',render_qa_helper)]:
  candidate_path='.github/workflows/holiday-hotfix02.yml' if render is render_publication else path
  need(git('show','HEAD:'+candidate_path).decode()==render(git('show',PRODUCT+':'+path).decode()),'EXACT_REVIEWED_WORKFLOW_REQUIRED')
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
  isinstance(head.get('sha'),str) and SHA.fullmatch(head['sha']),'EXACT_PR87_EVENT_REQUIRED')
 return head['sha']

def verify_qa(record,identity,run_id,attempt,now):
 need(isinstance(record,dict),'EXACT_QA_RECORD_REQUIRED')
 extra={'publicationAuthorized','productionDeploymentAuthorized','performanceScenarios','frameSamplesPerState'}
 need(all(record.get(k) is False for k in ['publicationAuthorized','productionDeploymentAuthorized']),'NO_QA_RELEASE_AUTHORITY')
 need(type(record.get('performanceScenarios')) is int and record['performanceScenarios']==12 and
  type(record.get('frameSamplesPerState')) is int and record['frameSamplesPerState']==240,'COMPLETE_PERFORMANCE_REQUIRED')
 converted={k:v for k,v in record.items() if k not in extra}
 need(converted.get('schema')=='HOLIDAY02_LANE_QA_V1' and type(converted.get('pageVisits')) is int and converted['pageVisits']==98,'PR87_COMPLETE_QA_REQUIRED')
 converted['schema']='HOLIDAY_ISOLATED_QA_V1';converted['pageVisits']=84
 return old_policy().verify_qa(converted,identity,run_id,attempt,now)

def verify_release(git,event,run,jobs,pr):
 identity=verify_source(git)
 need(event.get('ref')=='refs/heads/master' and event.get('repository',{}).get('full_name')==REPO and event.get('sender',{}).get('login')=='Flawden' and
  event.get('inputs',{}).get('expected_sha')==identity['sha'],'OWNER_EXACT_MASTER_DISPATCH_REQUIRED')
 parents=text(git,'rev-list','--parents','-n','1','HEAD').split()
 need(len(parents)==3 and parents[1]==BASE,'NORMAL_MERGE_ON_FROZEN_BASE_REQUIRED')
 need(text(git,'rev-parse',parents[2]+'^{tree}')==identity['tree'],'EXACT_ACCEPTED_MERGE_TREE_REQUIRED')
 need(isinstance(pr,dict) and type(pr.get('number')) is int and pr['number']==PR and pr.get('merged') is True and pr.get('state')=='closed' and pr.get('merge_commit_sha')==identity['sha'] and pr.get('base',{}).get('ref')=='master' and pr.get('base',{}).get('repo',{}).get('full_name')==REPO and pr.get('head',{}).get('ref')==BRANCH and pr.get('head',{}).get('repo',{}).get('full_name')==REPO and pr.get('head',{}).get('sha')==parents[2],'EXACT_MERGED_PR87_REQUIRED')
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
  print(json.dumps({'mode':'FROZEN_PR87_QA','stagingDeploymentClaimed':False,'ordinaryProductionReleaseHeld':True,**identity,'sha':head}))
 elif args.action=='attest':
  need(os.environ.get('GITHUB_EVENT_NAME')=='workflow_dispatch','DISPATCH_ONLY')
  ref=os.environ.get('HOLIDAY_QA_IMAGE','');need(re.fullmatch(r'ghcr\.io/flawden/comic-diary@sha256:[a-f0-9]{64}',ref),'EXACT_PULLED_REGISTRY_REF_REQUIRED')
  verify_qa(json.loads(args.qa.read_text()),{**identity,'digest':ref.split('@')[1]},os.environ['GITHUB_RUN_ID'],os.environ['GITHUB_RUN_ATTEMPT'],dt.datetime.now(dt.timezone.utc))
  print('PR87_PULLED_DIGEST_QA_VERIFIED_NO_DEPLOYMENT_AUTHORITY')
 elif args.action=='release':
  need(os.environ.get('GITHUB_EVENT_NAME')=='workflow_dispatch' and os.environ.get('CURRENT_MASTER_SHA')==identity['sha'],'CURRENT_MASTER_OWNER_DISPATCH_ONLY')
  jobs=json.loads(args.ci_jobs.read_text());need(type(jobs.get('total_count')) is int and jobs['total_count']==len(jobs.get('jobs',[])),'COMPLETE_CI_JOBS_REQUIRED')
  identity=verify_release(git,json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()),json.loads(args.ci_run.read_text()),jobs['jobs'],json.loads(args.pr.read_text()))
  print(json.dumps(identity))
 else: print(json.dumps(identity))

if __name__=='__main__':main()
