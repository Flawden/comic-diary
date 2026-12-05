#!/usr/bin/env python3
"""Read-only, fail-closed release planning. Never writes deployment metadata."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess

SHA = re.compile(r'[0-9a-f]{40}')
SOURCE = 'https://github.com/Flawden/comic-diary'
EXCLUDED = ('deploy/disk-guard/', 'deploy/keeper/', 'deploy/offhost/', 'deploy/backup/', 'docs/', 'README.md')
# These participate in CI's accepted release receipts, not only host operations.
CRITICAL = {'deploy/disk-guard/release_receipt.py', 'deploy/disk-guard/retention_policy.py'}
SAFE = {'INFRASTRUCTURE', 'DOCUMENTATION'}
HOST_FILES = {
    # Exact files reviewed at PR65 F8 / PR66 9ba24c6. No wildcard extensions
    # for these newly isolated directories, including tests and documentation.
    'deploy/offhost': {
        'Connect-OwnerDrive.ps1', 'Install-WindowsPull.ps1', 'New-RecoveryKit.ps1',
        'OFFSITE_REPORT_RU.md', 'OFFSITE_RUNBOOK_RU.md', 'Pull-Backups.ps1',
        'Pull-Core.ps1', 'RecoveryKit-Core.ps1', 'Test-RecoveryKit.ps1',
        'Test-WindowsPull.ps1', 'build_receipt_bundle.py', 'check_local_crypt.py',
        'check_local_restore.py', 'check_owner_connection.py', 'check_receipt_host.py',
        'connect_owner.py', 'exporter.py', 'install_receipts.py', 'install_server.py',
        'offsite-profile.example.json', 'offsite.py', 'offsite_cloud.py', 'offsite_model.py',
        'offsite_receipts.py', 'owner-connection-requirements-win-py313.txt',
        'receipt-client.example.json', 'receipt-sudoers', 'receipt-wrapper',
        'receipt_client.py', 'receipt_outbox.py', 'receipt_receiver.py',
        'receipt_transport.py', 'ssh_entry.py', 'test_exporter.py',
        'test_history_rotation.py', 'test_install_receipts.py', 'test_offsite.py',
        'test_owner_connection.py', 'test_receipt_client.py', 'test_receipt_transport.py',
    },
    'deploy/backup': {
        'ROTATION_REVIEW_RU.md', 'backup-rotation-client.example.json',
        'backup-rotation.policy.example.json', 'backup.py', 'backup_rotation.py',
        'comic-diary-backup.service', 'comic-diary-backup.timer', 'install.sh',
        'test_backup.py', 'test_backup_rotation.py', 'test_release_status.py',
    },
    'deploy/disk-guard': {'guard.py', 'export_metadata.py', 'retention_artifacts.py',
                        'retention_install.py', 'retention_inventory.py', 'retention_registry.py',
                        'retention_runtime.py', 'retention_service.py', 'install.sh',
                        'comic-diary-disk-guard.service', 'comic-diary-disk-guard.timer',
                        'comic-diary-retention.conf'},
    'deploy/keeper': {'keeper.py', 'configure.py', 'install.sh',
                     'comic-diary-keeper.service', 'comic-diary-keeper.timer'},
}


class Uncertain(Exception):
    pass


def command(*args):
    p = subprocess.run(args, capture_output=True, timeout=60)
    if p.returncode:
        raise Uncertain('COMMAND_FAILED')
    return p.stdout


def git(*args):
    return command('git', *args)


def category(path):
    if not re.fullmatch(r'[A-Za-z0-9_.\-/]+', path) or any(x in ('', '.', '..') for x in path.split('/')):
        return 'UNKNOWN'
    if path in CRITICAL or path.startswith(('deploy/ci/', '.github/', 'deploy/staging/', 'deploy/postdeploy/')):
        return 'APPLICATION'
    if path == 'README.md' or (path.startswith('docs/') and path.endswith('.md')):
        return 'DOCUMENTATION'
    parent, _, name = path.rpartition('/')
    if parent in ('deploy/offhost', 'deploy/backup'):
        return 'INFRASTRUCTURE' if name in HOST_FILES[parent] else 'UNKNOWN'
    if parent in HOST_FILES:
        # Exact modules, not arbitrary *.py: e.g. a new json.py could shadow
        # Python's stdlib when CI executes the release receipt in this directory.
        if (name in HOST_FILES[parent] or re.fullmatch(r'test_[a-z0-9_]+\.py', name)
                or re.fullmatch(r'[A-Za-z0-9_-]+\.md', name)):
            return 'INFRASTRUCTURE'
        return 'UNKNOWN'
    if path.startswith(('src/', 'public/', 'drizzle/', 'scripts/')) or path in {
        'Dockerfile', '.dockerignore', 'package.json', 'package-lock.json',
        'next.config.ts', 'tsconfig.json', 'next-env.d.ts', 'postcss.config.mjs',
        'eslint.config.mjs', 'drizzle.config.ts', 'docker-compose.yml',
    }:
        return 'APPLICATION'
    return 'UNKNOWN'


def combine(kinds):
    kinds = set(kinds)
    if 'UNKNOWN' in kinds:
        return 'UNKNOWN'
    if len(kinds) > 1:
        return 'MIXED'
    return next(iter(kinds)) if kinds else 'DOCUMENTATION'


def diff(base, head, run=git):
    if not SHA.fullmatch(base or '') or not SHA.fullmatch(head or ''):
        raise Uncertain('INVALID_COMMIT')
    if run('rev-parse', '--is-shallow-repository').strip() != b'false':
        raise Uncertain('SHALLOW_HISTORY')
    for sha in (base, head):
        if run('rev-parse', sha + '^{commit}').decode().strip() != sha:
            raise Uncertain('MISSING_COMMIT')
    run('merge-base', '--is-ancestor', base, head)
    # No GitHub files endpoint/truncation, path filters, merge-base-only diff,
    # rename heuristic, external diff, textconv or executable repository helper.
    raw = run('diff', '--raw', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', base, head, '--')
    parts = raw.split(b'\0')
    if parts.pop() != b'' or len(parts) % 2:
        raise Uncertain('INCOMPLETE_DIFF')
    rows = []
    for header, name in zip(parts[::2], parts[1::2]):
        fields = header.decode('ascii').split()
        if len(fields) != 5 or not fields[0].startswith(':'):
            raise Uncertain('INVALID_DIFF')
        old, new, _, _, status = fields
        if status not in ('A', 'D', 'M') or old[1:] not in ('000000', '100644', '100755') or new not in ('000000', '100644', '100755'):
            raise Uncertain('UNSAFE_FILE_TYPE_OR_STATUS')
        path = name.decode('utf-8', errors='strict')
        rows.append({'path': path, 'status': status, 'category': category(path)})
    return rows


def context_safe(head, run=git):
    # Docker COPY . . includes host sources until these explicit exclusions are
    # installed. Refuse all negations rather than implement a second Docker glob
    # engine. Changes to Dockerfile/.dockerignore always require a release.
    lines = run('show', head + ':.dockerignore').decode().splitlines()
    rules = [x.strip() for x in lines if x.strip() and not x.startswith('#')]
    if any(x.startswith('!') for x in rules) or not set(EXCLUDED).issubset(rules):
        raise Uncertain('BUILD_CONTEXT_NOT_ISOLATED')


def gh(path):
    return json.loads(command('gh', 'api', '--hostname', 'github.com', path))


def deployed(environment, api=gh):
    """Last actual CI acceptance; no source-only merge can manufacture it.

    A newer pending/failed/unrecognized record blocks use of older success.
    No API write, SSH, host installation or infrastructure-version claim.
    """
    branch = 'master' if environment == 'production' else 'staging'
    prefix = 'repos/Flawden/comic-diary/'
    records = api(prefix + 'deployments?environment=' + environment + '&per_page=100')
    if not isinstance(records, list) or not records:
        raise Uncertain('DEPLOYED_VERSION_UNKNOWN')
    item = records[0]
    payload = item.get('payload')
    sha = item.get('sha', '')
    repository = 'ghcr.io/flawden/comic-diary' + ('-stage' if environment == 'staging' else '')
    if (not SHA.fullmatch(sha) or item.get('environment') != environment or
            item.get('creator', {}).get('login') != 'github-actions[bot]' or
            not isinstance(payload, dict) or payload.get('managedBy') != 'comic-diary-retention-v2' or
            payload.get('accepted') is not True or payload.get('source') != SOURCE or
            payload.get('environment') != environment or payload.get('branch') != branch or
            payload.get('revision') != sha or payload.get('repository') != repository or
            not re.fullmatch(r'sha256:[0-9a-f]{64}', payload.get('registryManifestDigest', ''))):
        raise Uncertain('UNCONFIRMED_LATEST_DEPLOYMENT')
    identifier = item.get('id')
    if type(identifier) is not int or identifier <= 0:
        raise Uncertain('INVALID_DEPLOYMENT_ID')
    statuses = api(prefix + f'deployments/{identifier}/statuses?per_page=100')
    if (not isinstance(statuses, list) or not statuses or statuses[0].get('state') not in ('success', 'inactive')
            or not any(s.get('state') == 'success' for s in statuses)):
        raise Uncertain('LATEST_DEPLOYMENT_NOT_SUCCESSFUL')
    if statuses[0]['state'] == 'inactive':
        # GitHub's automatic environment record completes AFTER our receipt and
        # can mark that receipt inactive. Accept only the same actual SHA, never
        # an older release, with a successful automatic record corroboration.
        automatic = [r for r in records[1:] if r.get('sha') == sha and
                     r.get('environment') == environment and r.get('ref') in (branch, 'refs/heads/' + branch) and
                     r.get('creator', {}).get('login') in ('github-actions[bot]', 'Flawden') and
                     not (isinstance(r.get('payload'), dict) and r['payload'].get('managedBy'))]
        if not automatic or type(automatic[0].get('id')) is not int:
            raise Uncertain('INACTIVE_RECEIPT_WITHOUT_SAME_SHA_ENVIRONMENT')
        current = api(prefix + f'deployments/{automatic[0]["id"]}/statuses?per_page=100')
        if not current or current[0].get('state') != 'success':
            raise Uncertain('SAME_SHA_ENVIRONMENT_NOT_SUCCESSFUL')
    # A receipt is emitted near the end of deployment. Require the exact push
    # workflow to have completed successfully, not just receipt creation.
    runs = api(prefix + f'actions/runs?head_sha={sha}&event=push&status=completed&per_page=100')
    matches = [r for r in runs.get('workflow_runs', []) if r.get('head_sha') == sha and
               r.get('head_branch') == branch and r.get('event') == 'push' and
               r.get('path') == '.github/workflows/ci.yml' and r.get('conclusion') == 'success']
    if not matches:
        raise Uncertain('DEPLOYMENT_WORKFLOW_NOT_ACCEPTED')
    job = 'Deploy production' if environment == 'production' else 'Deploy staging'
    jobs = api(prefix + f'actions/runs/{matches[0]["id"]}/jobs?per_page=100')
    if not any(j.get('name') == job and j.get('conclusion') == 'success' for j in jobs.get('jobs', [])):
        raise Uncertain('NO_ACTUAL_DEPLOYMENT_JOB')
    return {'sha': sha, 'deploymentId': identifier, 'digest': payload['registryManifestDigest'],
            'evidence': 'actual-successful-CI-deployment-and-acceptance'}


def plan(base, head, environments, read_deployed=deployed, run=git):
    result = {'schemaVersion': 1, 'gitSha': head, 'category': 'UNKNOWN',
              'requiresDeployment': True, 'safeSourceOnly': False, 'deployedApplications': {},
              'installedInfrastructure': 'NOT_OBSERVED_BY_CI; SEPARATE_CONTROLLED_INSTALLATION',
              'changes': [], 'deployedDiffs': {}, 'reason': 'UNCONFIRMED'}
    try:
        if not environments or len(set(environments)) != len(environments) or not set(environments) <= {'production', 'staging'}:
            raise Uncertain('INVALID_TARGET_ENVIRONMENTS')
        rows = diff(base, head, run)
        result['changes'] = rows
        result['category'] = combine(x['category'] for x in rows)
        if result['category'] not in SAFE:
            result['reason'] = 'STANDARD_RELEASE_REQUIRED'
            return result
        context_safe(head, run)
        kinds = [x['category'] for x in rows]
        for environment in environments:
            evidence = read_deployed(environment)
            result['deployedApplications'][environment] = evidence
            pending = diff(evidence['sha'], head, run)
            result['deployedDiffs'][environment] = pending
            kinds.extend(x['category'] for x in pending)
        result['category'] = combine(kinds)
        if result['category'] not in SAFE:
            result['reason'] = 'PREVIOUSLY_UNDEPLOYED_OR_UNKNOWN_CHANGES'
            return result
        result.update(requiresDeployment=False, safeSourceOnly=True, reason='COMPLETE_NON_APPLICATION_DIFFS')
    except Exception:
        # No exception body/URL/credential can enter a report or job output.
        result.update(category='UNKNOWN', reason='EVIDENCE_OR_DIFF_UNAVAILABLE')
    return result


def event_range(event, event_name, sha, ref, repository, run=git):
    if repository != 'Flawden/comic-diary':
        raise Uncertain('WRONG_REPOSITORY')
    if event_name == 'pull_request':
        pr = event['pull_request']
        if pr['head']['repo']['full_name'] != repository or pr['base']['ref'] not in ('staging', 'master'):
            raise Uncertain('UNTRUSTED_PR')
        base = pr['base']['sha']
        if run('rev-parse', sha + '^2').decode().strip() != pr['head']['sha']:
            raise Uncertain('NOT_EXACT_PR_MERGE')
        if run('rev-parse', sha + '^1').decode().strip() != base:
            raise Uncertain('NOT_CURRENT_BASE_MERGE')
        target = pr['base']['ref']
    elif event_name == 'push':
        base, target = event['before'], ref.removeprefix('refs/heads/')
        if not ref.startswith('refs/heads/'):
            raise Uncertain('NOT_A_BRANCH_PUSH')
        if event.get('after') != sha or event.get('forced') is not False or event.get('deleted') is not False:
            raise Uncertain('UNTRUSTED_PUSH')
    else:
        raise Uncertain('UNSUPPORTED_EVENT')
    return base, ['production', 'staging'] if target == 'master' else ['staging']


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--output', required=True)
    args = p.parse_args()
    head = os.environ.get('GITHUB_SHA', '')
    try:
        event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
        base, environments = event_range(event, os.environ['GITHUB_EVENT_NAME'], head,
                                        os.environ['GITHUB_REF'], os.environ['GITHUB_REPOSITORY'])
        result = plan(base, head, environments)
    except Exception:
        result = {'gitSha': head, 'category': 'UNKNOWN', 'requiresDeployment': True,
                  'safeSourceOnly': False, 'reason': 'EVENT_OR_HISTORY_UNAVAILABLE'}
    Path(args.output).write_text(json.dumps(result, indent=2) + '\n')
    with open(os.environ['GITHUB_OUTPUT'], 'a') as output:
        output.write('requires_deployment=' + str(result['requiresDeployment']).lower() + '\n')
        output.write('safe_source_only=' + str(result['safeSourceOnly']).lower() + '\n')
        output.write('category=' + result['category'] + '\n')
    print(json.dumps(result))


if __name__ == '__main__':
    main()
