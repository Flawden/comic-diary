#!/usr/bin/env python3
"""Require current successful staging deployment AND identical merge tree."""
import json,os,subprocess,sys

def validate_event(event,repository):
    pr=event['pull_request']
    if pr['base']['ref']!='master' or pr['head']['ref']!='staging' or pr['head']['repo']['full_name']!=repository: raise ValueError('Promote the staging branch through a PR to master')
    sha=pr['head']['sha']
    # Checkout's synthetic merge must contain exactly the staged source tree.
    merged=subprocess.check_output(['git','rev-parse','HEAD^{tree}'],text=True).strip()
    staged=subprocess.check_output(['git','rev-parse',sha+'^{tree}'],text=True).strip()
    if merged!=staged: raise ValueError('Master changes are not present on staging; integrate and retest')
    return sha

def gh(path): return json.loads(subprocess.check_output(['gh','api',path],text=True))

def main():
    repo=os.environ['GITHUB_REPOSITORY'];sha=validate_event(json.load(open(os.environ['GITHUB_EVENT_PATH'])),repo)
    deployments=gh(f'repos/{repo}/deployments?environment=staging&sha={sha}&per_page=100')
    passed=False
    for deployment in deployments:
        if deployment.get('ref') not in ('staging','refs/heads/staging'): continue
        statuses=gh(f'repos/{repo}/deployments/{deployment["id"]}/statuses?per_page=1')
        if statuses and statuses[0]['state']=='success': passed=True;break
    if not passed: raise ValueError('No current successful staging deployment for exact head SHA')
    # Fresh stage probe prevents stale green metadata after a manual stage change.
    result=json.loads(subprocess.check_output(['ssh','-T','-i',os.environ['STAGE_KEY_PATH'],'-p',os.environ['STAGING_DEPLOY_PORT'],'-o','IdentitiesOnly=yes','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15',os.environ['STAGING_DEPLOY_USER']+'@'+os.environ['STAGING_DEPLOY_HOST'],'probe '+sha],text=True))
    if result.get('status')!='PASS' or result.get('sha')!=sha or result.get('mailDisabled') is not True: raise ValueError('Fresh stage probe failed')
    print('STAGING_RELEASE_GATE=PASS; EXACT_SHA_AND_TREE; FRESH_STAGE_PROBE; '+sha)

if __name__=='__main__':
    try: main()
    except Exception as error: print('STAGING_RELEASE_GATE=FAIL; '+str(error),file=sys.stderr);sys.exit(1)
