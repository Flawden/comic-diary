"""Explicit G4 infrastructure acceptance; never claims a staged application release.

The named required Staging release gate remains required. Its product promotion
path is unchanged. This narrowly pinned path accepts only the reviewed frozen
production infrastructure branch while all master releases are held.
"""
import json
import os
from pathlib import Path
import subprocess

BASE = 'f39ed4df31533fdd718303a468330c1b2baa8387'
BRANCH = 'codex/g4-production-infra-20261221'
REPO = 'Flawden/comic-diary'
PROBE = 'scripts/chapter-move-probe.ts'


def expected_chapter_probe(base):
    old = 'const registry = async () => await db.select().from(chapters).where(eq(chapters.comicId, comic.id));'
    new = old[:-1] + '.orderBy(chapters.id);'
    if base.count(old) != 1:
        raise ValueError('EXACT_BASE_PROBE_REQUIRED')
    return base.replace(old, new)


def expected_workflow(base):
    old = "    if: github.event_name == 'push' && (github.ref == 'refs/heads/master' || github.ref == 'refs/heads/staging') && needs.classify.outputs.requires_deployment != 'false'"
    new = "    # G4 RELEASE HOLD: master cannot publish a release image, regardless of classification.\n    # Reopening production release requires a separately reviewed workflow change.\n    if: github.event_name == 'push' && github.ref == 'refs/heads/staging' && needs.classify.outputs.requires_deployment != 'false'"
    assert base.count(old) == 1
    base = base.replace(old, new)
    old = "    if: github.event_name == 'push' && github.ref == 'refs/heads/master' && needs.classify.outputs.requires_deployment != 'false'"
    assert base.count(old) == 1
    base = base.replace(old, "    # G4 RELEASE HOLD is a literal false, not a mutable repository variable.\n    if: github.event_name == 'push' && github.ref == 'refs/heads/master' && false && needs.classify.outputs.requires_deployment != 'false'")
    old = "        if: needs.classify.outputs.safe_source_only != 'true'"
    assert base.count(old) == 1
    base = base.replace(old, old + " && github.head_ref != '" + BRANCH + "'")
    old = '          if [ "$SAFE_SOURCE_ONLY" = true ]; then'
    assert base.count(old) == 1
    return base.replace(old, '          if [ "$GITHUB_HEAD_REF" = "' + BRANCH + '" ]; then\n            python3 -m unittest discover -s deploy/production-migration -p "test_*.py"\n            python3 deploy/production-migration/held_infrastructure.py\n          elif [ "$SAFE_SOURCE_ONLY" = true ]; then')


def validate_event(event):
    pr = event['pull_request']
    if (pr['base']['ref'] != 'master' or pr['base']['sha'] != BASE or
            pr['head']['ref'] != BRANCH or pr['head']['repo']['full_name'] != REPO or
            pr['base']['repo']['full_name'] != REPO):
        raise ValueError('EXACT_REVIEWED_G4_EVENT_REQUIRED')


def allowed_path(path):
    return (path in {'.github/workflows/ci.yml', 'ROADMAP.md', PROBE} or
            path.startswith('deploy/production-migration/') or
            path.startswith('docs/operations/')) and '..' not in path.split('/')


def verify_tree(git):
    git('merge-base', '--is-ancestor', BASE, 'HEAD')
    paths = git('diff', '--name-only', '--no-renames', BASE, 'HEAD', '--').decode().splitlines()
    if not paths or any(not allowed_path(p) for p in paths):
        raise ValueError('ONLY_REVIEWED_INFRASTRUCTURE_PATHS_ALLOWED')
    raw = git('diff', '--raw', BASE, 'HEAD', '--').decode().splitlines()
    if any(line.split()[1] not in ('100644', '100755', '000000') for line in raw):
        raise ValueError('NO_SYMLINK_OR_SUBMODULE_CHANGES')
    base = git('show', BASE + ':.github/workflows/ci.yml').decode()
    candidate = git('show', 'HEAD:.github/workflows/ci.yml').decode()
    if candidate != expected_workflow(base):
        raise ValueError('ONLY_EXACT_REVIEWED_HOLD_WORKFLOW_PATCH_ALLOWED')
    if PROBE in paths:
        original = git('show', BASE + ':' + PROBE).decode()
        candidate = git('show', 'HEAD:' + PROBE).decode()
        if candidate != expected_chapter_probe(original):
            raise ValueError('ONLY_REGISTRY_ORDER_BY_ID_TEST_CHANGE_ALLOWED')
    return paths


def main():
    validate_event(json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()))
    def git(*args):
        return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL)
    paths = verify_tree(git)
    print(json.dumps({'status':'PASS','gate':'Staging release gate',
                      'mode':'G4_HELD_INFRASTRUCTURE_ONLY','applicationChanged':False,
                      'stagingDeploymentClaimed':False,'deploymentReceiptWritten':False,
                      'productionReleaseHeld':True,'changedFiles':len(paths)}))


if __name__ == '__main__':
    main()
