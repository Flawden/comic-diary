"""One reviewed product delta, isolated acceptance, no general release authority."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess
BASE = 'e7642d7d5c10e944975402afbbc82cf3c2018988'
PRODUCT = 'e8eb690221316ab9dea179ed4d1051073156afe5'
CORRECTION = 'f3583c83ded2168040c1807b2071a1d420af9849'
CORRECTION_PATH = 'src/shared/holiday/HolidaySnow.tsx'
BRANCH = 'codex/holiday-production-hotfix'
REPO = 'Flawden/comic-diary'
SHA = re.compile(r'[a-f0-9]{40}')
IMAGE = re.compile(r'sha256:[a-f0-9]{64}')
ACCEPTANCE_JOB = r'''  holiday-acceptance:
    name: Holiday immutable image acceptance
    if: (github.event_name == 'pull_request' && github.head_ref == 'codex/holiday-production-hotfix' && github.base_ref == 'master') || (github.event_name == 'push' && github.ref == 'refs/heads/codex/holiday-production-hotfix')
    runs-on: ubuntu-latest
    timeout-minutes: 35
    permissions:
      contents: read
    outputs:
      receipt: ${{ steps.qa.outputs.receipt }}
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
          ref: ${{ github.event.pull_request.head.sha || github.sha }}
      - uses: actions/setup-node@v5
        with:
          node-version: 22
      - name: Install exact application dependencies and isolated browsers
        run: |
          node --version
          docker version
      - name: Frozen source and adversarial admission tests
        run: |
          python3 -m unittest discover -s deploy/holiday_hotfix -p 'test*.py' -v
          node --test scripts/holiday-image-contract.test.mjs
          python3 deploy/holiday_hotfix/policy.py source
      - name: Build exact candidate from clean Git archive
        run: python3 deploy/holiday_hotfix/run_image_qa.py
      - name: Accept actual immutable image in isolated PostgreSQL and browsers
        id: qa
        run: |
          export HOLIDAY_QA_IMAGE="$(node -p "require('./.qa/holiday/built-image.json').imageId")"
          export HOLIDAY_QA_CONTROLLER="$(node -p "require('./.qa/holiday/built-image.json').controllerImageId")"
          node scripts/holiday-image-qa.mjs
          printf 'receipt=%s\n' "$(cat .qa/holiday/latest-image-qa.json)" >> "$GITHUB_OUTPUT"
      - name: Preserve isolated acceptance evidence only
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: holiday-isolated-qa-${{ github.run_id }}-${{ github.run_attempt }}
          path: |
            .qa/holiday/latest-image-qa.json
            .qa/holiday/image-*/screenshots/*.png
          include-hidden-files: true
          if-no-files-found: error
          retention-days: 7

'''
CONTROL_FILES = {
    '.github/workflows/ci.yml', '.github/workflows/holiday-hotfix.yml', 'ROADMAP.md',
    'scripts/holiday-fullapp-setup.mjs', 'scripts/holiday-fullapp-browser.mjs',
    'scripts/holiday-image-qa.mjs',
    'scripts/holiday-qa-target.mjs', 'scripts/holiday-image-contract.test.mjs', 'scripts/holiday-preference.test.mjs',
    'deploy/holiday_hotfix/qa-controller.Dockerfile',
    'docs/superpowers/plans/2026-12-30-holiday-hotfix-lane.md',
}


def need(condition, reason):
    if not condition:
        raise ValueError(reason)


def text(git, *args):
    return git(*args).decode().strip()


def job(workflow, name):
    match = re.search(r'^  '+re.escape(name)+r':\n.*?(?=^  [a-zA-Z0-9_-]+:\n|\Z)', workflow, re.M | re.S)
    need(match is not None, 'REQUIRED_JOB_MISSING')
    return match.group().rstrip()


def control_path(path):
    if not re.fullmatch(r'[A-Za-z0-9_./-]+', path) or '..' in path.split('/'):
        return False
    return (path in CONTROL_FILES or
            bool(re.fullmatch(r'deploy/holiday_hotfix/(policy|registry|operator_patch|run_image_qa|test_[a-z0-9_]+)\.py', path)) or
            bool(re.fullmatch(r'docs/holiday-hotfix/[A-Za-z0-9_.-]+\.(md|json|png|log)', path)))


def render_workflow(original):
    """The only admitted edit to the existing CI workflow; ordinary jobs unchanged."""
    def replace_once(value, old, new):
        need(value.count(old) == 1, 'EXACT_EXISTING_CI_CONTRACT_REQUIRED')
        return value.replace(old,new)
    result=replace_once(original,'      - name: INFRA-CI-01 complete diff and release boundary tests',
        "      - name: Frozen holiday admission policy and isolated image guards\n        run: |\n          python3 -m unittest discover -s deploy/holiday_hotfix -p 'test*.py' -v\n          node --test scripts/holiday-image-contract.test.mjs scripts/holiday-preference.test.mjs\n\n      - name: INFRA-CI-01 complete diff and release boundary tests")
    old_verify=job(result,'verify')
    new_verify=replace_once(old_verify,'      - name: Checkout repository\n        uses: actions/checkout@v5',
        '      - name: Checkout repository\n        uses: actions/checkout@v5\n        with:\n          fetch-depth: 0')
    result=replace_once(result,old_verify,new_verify)
    old_gate=job(result,'staging-release-gate')
    new_gate=replace_once(old_gate,'    needs: [classify]','    needs: [classify, holiday-acceptance]')
    old_if="        if: needs.classify.outputs.safe_source_only != 'true' && github.head_ref != 'codex/g4-production-infra-20261221'"
    new_gate=replace_once(new_gate,old_if,old_if+" && github.head_ref != 'codex/holiday-production-hotfix'")
    new_gate=replace_once(new_gate,'          SAFE_SOURCE_ONLY: ${{ needs.classify.outputs.safe_source_only }}',
        '          SAFE_SOURCE_ONLY: ${{ needs.classify.outputs.safe_source_only }}\n          HOLIDAY_QA_RESULT: ${{ needs.holiday-acceptance.result }}\n          HOLIDAY_QA_JSON: ${{ needs.holiday-acceptance.outputs.receipt }}')
    new_gate=replace_once(new_gate,'          if [ "$GITHUB_HEAD_REF" = "codex/g4-production-infra-20261221" ]; then',
        '          if [ "$GITHUB_HEAD_REF" = "codex/holiday-production-hotfix" ]; then\n            test "$HOLIDAY_QA_RESULT" = success\n            printf \'%s\' "$HOLIDAY_QA_JSON" > "$RUNNER_TEMP/holiday-qa.json"\n            python3 deploy/holiday_hotfix/policy.py admit --qa "$RUNNER_TEMP/holiday-qa.json"\n          elif [ "$GITHUB_HEAD_REF" = "codex/g4-production-infra-20261221" ]; then')
    result=replace_once(result,old_gate,new_gate)
    return replace_once(result,'  staging-release-gate:\n',ACCEPTANCE_JOB+'  staging-release-gate:\n')

def validate_event(event):
    pr=event.get('pull_request', {})
    base, head=pr.get('base', {}), pr.get('head', {})
    need(event.get('repository', {}).get('full_name') == REPO and
         base.get('ref') == 'master' and base.get('sha') == BASE and
         base.get('repo', {}).get('full_name') == REPO and
         head.get('repo', {}).get('full_name') == REPO and head.get('ref') == BRANCH and
         isinstance(head.get('sha'), str) and SHA.fullmatch(head['sha']), 'EXACT_HOLIDAY_EVENT_REQUIRED')
    return head['sha']

def verify_source(git):
    try:
        git('merge-base', '--is-ancestor', BASE, 'HEAD')
        git('merge-base', '--is-ancestor', PRODUCT, 'HEAD')
        git('merge-base', '--is-ancestor', CORRECTION, 'HEAD')
        need(text(git,'rev-parse','HEAD:'+CORRECTION_PATH)==text(git,'rev-parse',CORRECTION+':'+CORRECTION_PATH), 'ONLY_EXACT_APPROVED_STORAGE_CORRECTION_ALLOWED')
        git('diff', '--quiet', 'HEAD', '--')
        need(not git('ls-files', '--others', '--exclude-standard').strip(), 'CLEAN_CHECKOUT_REQUIRED')
        paths=git('diff', '--name-only', '--no-renames', '-z', PRODUCT, 'HEAD', '--').decode().split('\0')
        paths=[p for p in paths if p]
        need(all(p==CORRECTION_PATH or control_path(p) for p in paths), 'ONLY_FROZEN_PRODUCT_AND_CONTROL_FILES_ALLOWED')
        for path in paths:
            mode=text(git, 'ls-tree', 'HEAD', '--', path).split(' ', 1)[0]
            need(mode == '100644', 'NO_DELETIONS_SYMLINKS_EXECUTABLES_OR_SUBMODULES')
        original=git('show', PRODUCT+':.github/workflows/ci.yml').decode()
        candidate=git('show', 'HEAD:.github/workflows/ci.yml').decode()
        for name in ['publish', 'deploy', 'deploy-staging']:
            need(job(candidate, name) == job(original, name), 'ORDINARY_RELEASE_JOBS_MUST_REMAIN_IDENTICAL')
        need(candidate == original or candidate == render_workflow(original), 'ONLY_REVIEWED_HOLIDAY_CI_EXTENSION_ALLOWED')
        return {'sha': text(git, 'rev-parse', 'HEAD'), 'tree': text(git, 'rev-parse', 'HEAD^{tree}'),
                'base': BASE, 'product': PRODUCT}
    except (subprocess.CalledProcessError, UnicodeError) as error:
        raise ValueError('FROZEN_SOURCE_PROVENANCE_REQUIRED') from error

def verify_qa(record, identity, run_id, attempt, now):
    keys={'schema','sha','tree','base','product','imageId','digest','runId','attempt','createdAt','status',
          'scenarios','pageVisits','migrations','runtimeUnprivileged','noExternalRequests','runtimeOnOff'}
    need(isinstance(record, dict) and set(record) == keys, 'EXACT_QA_RECORD_REQUIRED')
    need(record['schema'] == 'HOLIDAY_ISOLATED_QA_V1' and record['status'] == 'PASS', 'ISOLATED_QA_PASS_REQUIRED')
    need(all(record[k] == identity[k] for k in ['sha','tree','base','product']), 'QA_SOURCE_IDENTITY_MISMATCH')
    need(isinstance(record['imageId'], str) and IMAGE.fullmatch(record['imageId']), 'IMMUTABLE_IMAGE_ID_REQUIRED')
    need(record['digest'] is None or isinstance(record['digest'], str) and IMAGE.fullmatch(record['digest']), 'INVALID_REGISTRY_DIGEST')
    if identity.get('digest') is not None:
        need(record['digest'] == identity['digest'], 'QA_REGISTRY_DIGEST_MISMATCH')
    need(record['runId'] == str(run_id) and record['attempt'] == str(attempt) and
         re.fullmatch(r'[1-9][0-9]*', record['runId']) and re.fullmatch(r'[1-9][0-9]*', record['attempt']), 'QA_RUN_ATTEMPT_MISMATCH')
    need(all(type(record[k]) is int and record[k] == n for k,n in [('scenarios',12),('pageVisits',84),('migrations',58)]), 'COMPLETE_EXECUTED_QA_REQUIRED')
    need(all(record[k] is True for k in ['runtimeUnprivileged','noExternalRequests','runtimeOnOff']), 'QA_SAFETY_GUARDS_REQUIRED')
    need(isinstance(record['createdAt'], str) and record['createdAt'].endswith('Z'), 'UTC_QA_TIME_REQUIRED')
    try: created=dt.datetime.fromisoformat(record['createdAt'].replace('Z','+00:00'))
    except ValueError as error: raise ValueError('UTC_QA_TIME_REQUIRED') from error
    age=(now-created).total_seconds()
    need(-60 <= age <= 7200, 'FRESH_QA_REQUIRED')
    return record['imageId']

def verify_ci(run, jobs, sha):
    need(run.get('head_sha') == sha and run.get('head_branch') == 'master' and run.get('event') == 'push' and
         run.get('status') == 'completed' and run.get('conclusion') == 'success' and
         run.get('path') == '.github/workflows/ci.yml' and run.get('repository', {}).get('full_name') == REPO, 'EXACT_SUCCESSFUL_MASTER_CI_REQUIRED')
    for name in ['Verify','Windows backup client','PostgreSQL release checks','Classify complete release diff']:
        found=[j for j in jobs if j.get('name') == name]
        need(len(found) == 1 and found[0].get('status') == 'completed' and found[0].get('conclusion') == 'success', 'REQUIRED_CI_NOT_SUCCESS:'+name)
    return True

def verify_release(git, event, run, jobs):
    identity=verify_source(git)
    expected=event.get('inputs', {}).get('expected_sha')
    need(event.get('ref') == 'refs/heads/master' and event.get('repository', {}).get('full_name') == REPO and
         event.get('sender', {}).get('login') == 'Flawden' and expected == identity['sha'], 'OWNER_MASTER_EXACT_SHA_DISPATCH_REQUIRED')
    parents=text(git, 'rev-list', '--parents', '-n', '1', 'HEAD').split()
    need(len(parents) == 3 and parents[1] == BASE, 'NORMAL_MERGE_ON_FROZEN_MASTER_REQUIRED')
    need(text(git, 'rev-parse', parents[2]+'^{tree}') == identity['tree'], 'ACCEPTED_HEAD_MERGE_TREE_REQUIRED')
    verify_ci(run,jobs,identity['sha'])
    return identity


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('action', choices=['source','admit','release'])
    parser.add_argument('--qa', type=Path)
    parser.add_argument('--ci-run', type=Path)
    parser.add_argument('--ci-jobs', type=Path)
    args=parser.parse_args()
    def git(*parts): return subprocess.check_output(['git',*parts],stderr=subprocess.DEVNULL)
    identity=verify_source(git)
    if args.action == 'admit':
        need(os.environ.get('GITHUB_EVENT_NAME') == 'pull_request', 'PR_ONLY')
        event=json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
        head=validate_event(event)
        need(text(git, 'rev-parse', head+'^{tree}') == identity['tree'], 'EXACT_TESTED_MERGE_TREE_REQUIRED')
        expected={**identity,'sha':head}
        verify_qa(json.loads(args.qa.read_text()),expected,os.environ['GITHUB_RUN_ID'],os.environ['GITHUB_RUN_ATTEMPT'],dt.datetime.now(dt.timezone.utc))
        print(json.dumps({'status':'PASS','gate':'Staging release gate','mode':'FROZEN_HOLIDAY_ISOLATED_QA',
                          'stagingDeploymentClaimed':False,'ordinaryProductionReleaseHeld':True,**expected}))
    elif args.action == 'release':
        need(os.environ.get('GITHUB_EVENT_NAME') == 'workflow_dispatch', 'DISPATCH_ONLY')
        identity=verify_release(git,json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()),
                                json.loads(args.ci_run.read_text()),json.loads(args.ci_jobs.read_text())['jobs'])
        need(os.environ.get('CURRENT_MASTER_SHA') == identity['sha'], 'CURRENT_MASTER_REQUIRED')
        print(json.dumps(identity))
    else: print(json.dumps(identity))


if __name__ == '__main__':
    try: main()
    except Exception as error:
        print(json.dumps({'status':'STOP','errorType':type(error).__name__,'reason':str(error) if isinstance(error,ValueError) else 'VERIFICATION_FAILED'}))
        raise SystemExit(1)
