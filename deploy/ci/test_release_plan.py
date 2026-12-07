import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import release_plan as policy


class GitPlanningTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.old = Path.cwd()
        os.chdir(self.temporary.name)
        self.addCleanup(self.temporary.cleanup)
        self.addCleanup(os.chdir, self.old)
        self.git('init', '-q')
        self.git('config', 'user.name', 'CI fixture')
        self.git('config', 'user.email', 'fixture@example.invalid')
        self.write('.dockerignore', '\n'.join(policy.EXCLUDED) + '\n')
        self.write('README.md', 'original')
        self.write('src/app.ts', 'original')
        self.write('deploy/disk-guard/guard.py', 'original')
        self.base = self.commit()

    def git(self, *args):
        return subprocess.check_output(['git', *args], stderr=subprocess.DEVNULL).decode().strip()

    def write(self, name, value='changed'):
        p = Path(name)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(value)

    def commit(self):
        self.git('add', '-A')
        self.git('commit', '-qm', 'fixture')
        return self.git('rev-parse', 'HEAD')

    def plan(self, head, base=None, deployed=None):
        return policy.plan(base or self.base, head, ['staging'],
                           lambda _: {'sha': deployed or self.base, 'digest': 'existing-actual-image'})

    def test_required_path_matrix(self):
        cases = {
            'README.md': ('DOCUMENTATION', False),
            'docs/operations.md': ('DOCUMENTATION', False),
            'deploy/disk-guard/test_new.py': ('INFRASTRUCTURE', False),
            'deploy/disk-guard/BOOT-LOCKS.md': ('INFRASTRUCTURE', False),
            'deploy/disk-guard/guard.py': ('INFRASTRUCTURE', False),
            'deploy/keeper/keeper.py': ('INFRASTRUCTURE', False),
            'src/app.ts': ('APPLICATION', True),
            'drizzle/0058_example.sql': ('APPLICATION', True),
            'package-lock.json': ('APPLICATION', True),
            'package.json': ('APPLICATION', True),
            'Dockerfile': ('APPLICATION', True),
            '.dockerignore': ('APPLICATION', True),
            '.github/workflows/ci.yml': ('APPLICATION', True),
            'deploy/ci/release_plan.py': ('APPLICATION', True),
            'deploy/staging/promotion.py': ('APPLICATION', True),
            'deploy/disk-guard/release_receipt.py': ('APPLICATION', True),
            'deploy/disk-guard/retention_policy.py': ('APPLICATION', True),
            'unreviewed/new-file.txt': ('UNKNOWN', True),
            'deploy/disk-guard/hidden-app.ts': ('UNKNOWN', True),
            'deploy/disk-guard/json.py': ('UNKNOWN', True),
            'deploy/disk-guard/urllib.py': ('UNKNOWN', True),
            'deploy/keeper/new_unreviewed_module.py': ('UNKNOWN', True),
            'deploy/offhost/receipt_receiver.py': ('INFRASTRUCTURE', False),
            'deploy/offhost/Pull-Core.ps1': ('INFRASTRUCTURE', False),
            'deploy/offhost/owner-connection-requirements-win-py313.txt': ('INFRASTRUCTURE', False),
            'deploy/backup/backup_rotation.py': ('INFRASTRUCTURE', False),
            'deploy/backup/backup-rotation.policy.example.json': ('INFRASTRUCTURE', False),
            'deploy/offhost/json.py': ('UNKNOWN', True),
            'deploy/offhost/test_unreviewed.py': ('UNKNOWN', True),
            'deploy/offhost/UNREVIEWED.md': ('UNKNOWN', True),
            'deploy/backup/new_helper.py': ('UNKNOWN', True),
            'deploy/backup/hidden-app.ts': ('UNKNOWN', True),
        }
        for name, (category, release) in cases.items():
            with self.subTest(path=name):
                self.git('reset', '--hard', self.base)
                self.git('clean', '-fdq')
                self.write(name)
                result = self.plan(self.commit())
                self.assertEqual(result['category'], category)
                self.assertEqual(result['requiresDeployment'], release)
                self.assertEqual(result['safeSourceOnly'], not release)

    def test_mixed_documentation_and_infrastructure_requires_release(self):
        self.write('README.md', 'updated')
        self.write('deploy/keeper/keeper.py')
        result = self.plan(self.commit())
        self.assertEqual(result['category'], 'MIXED')
        self.assertTrue(result['requiresDeployment'])

    def test_mixed_application_and_documentation_requires_release(self):
        self.write('README.md', 'updated')
        self.write('src/app.ts')
        result = self.plan(self.commit())
        self.assertEqual(result['category'], 'MIXED')
        self.assertTrue(result['requiresDeployment'])

    def test_rename_checks_both_old_and_new_paths(self):
        self.git('mv', 'src/app.ts', 'deploy/disk-guard/moved.py')
        result = self.plan(self.commit())
        self.assertTrue(result['requiresDeployment'])
        self.assertEqual({x['status'] for x in result['changes']}, {'A', 'D'})
        self.assertEqual({x['path'] for x in result['changes']}, {'src/app.ts', 'deploy/disk-guard/moved.py'})

    def test_delete_documentation_and_delete_application(self):
        self.git('rm', 'README.md')
        self.assertFalse(self.plan(self.commit())['requiresDeployment'])
        self.git('rm', 'src/app.ts')
        self.assertTrue(self.plan(self.commit())['requiresDeployment'])

    def test_prior_undeployed_application_is_not_hidden_by_docs_pr(self):
        self.write('src/app.ts')
        intermediate = self.commit()
        self.write('README.md', 'new docs')
        result = self.plan(self.commit(), base=intermediate)
        self.assertEqual(result['changes'][0]['category'], 'DOCUMENTATION')
        self.assertTrue(result['requiresDeployment'])
        self.assertEqual(result['reason'], 'PREVIOUSLY_UNDEPLOYED_OR_UNKNOWN_CHANGES')

    def test_actual_deployed_sha_is_preserved_and_no_host_install_is_claimed(self):
        self.write('README.md', 'new docs')
        head = self.commit()
        result = self.plan(head)
        self.assertNotEqual(head, self.base)
        self.assertEqual(result['gitSha'], head)
        self.assertEqual(result['deployedApplications']['staging']['sha'], self.base)
        self.assertIn('SEPARATE_CONTROLLED_INSTALLATION', result['installedInfrastructure'])
        self.assertFalse(result['requiresDeployment'])

    def test_both_production_and_staging_baselines_are_checked(self):
        self.write('README.md', 'new docs')
        head = self.commit()
        calls = []
        def actual(env):
            calls.append(env)
            return {'sha': self.base}
        result = policy.plan(self.base, head, ['production', 'staging'], actual)
        self.assertFalse(result['requiresDeployment'])
        self.assertEqual(calls, ['production', 'staging'])

    def test_missing_exclusion_or_later_negation_forbids_skipping(self):
        for ignore in ('node_modules\n', '\n'.join(policy.EXCLUDED) + '\n!docs/important.md\n'):
            self.write('.dockerignore', ignore)
            before = self.commit()
            self.write('README.md', before)
            result = self.plan(self.commit(), base=before, deployed=before)
            self.assertEqual(result['category'], 'UNKNOWN')
            self.assertTrue(result['requiresDeployment'])

    def test_missing_commit_and_nonancestor_fail_closed(self):
        self.write('README.md', 'new docs')
        head = self.commit()
        for base in ('0' * 40, head):
            result = policy.plan(base, self.base, ['staging'], lambda _: {'sha': self.base})
            self.assertTrue(result['requiresDeployment'])
            self.assertEqual(result['category'], 'UNKNOWN')

    def test_diff_failure_shallow_history_and_truncated_diff(self):
        head = self.base
        for mode in ('failure', 'shallow', 'truncated'):
            def broken(*args):
                if mode == 'failure':
                    raise OSError('secret transport payload')
                if args == ('rev-parse', '--is-shallow-repository'):
                    return b'true' if mode == 'shallow' else b'false'
                if args[0] == 'diff':
                    return b':100644 100644 a b M\0README.md'  # no final NUL
                if args[0] == 'rev-parse':
                    return head.encode()
                return b''
            result = policy.plan(head, head, ['staging'], run=broken)
            self.assertEqual(result['category'], 'UNKNOWN')
            self.assertTrue(result['requiresDeployment'])
            self.assertNotIn('secret', json.dumps(result))

    @unittest.skipUnless(hasattr(os, 'symlink') and os.name != 'nt', 'POSIX Git symlink fixture')
    def test_symlink_in_allowed_directory_is_not_an_infra_file(self):
        Path('deploy/disk-guard/test_link.py').symlink_to('../../src/app.ts')
        self.assertEqual(self.plan(self.commit())['category'], 'UNKNOWN')

    def test_deleted_or_forced_push_and_wrong_repository_fail_closed(self):
        event = {'before': self.base, 'after': self.base, 'forced': False, 'deleted': False}
        for key in ('forced', 'deleted'):
            bad = {**event, key: True}
            with self.assertRaises(policy.Uncertain):
                policy.event_range(bad, 'push', self.base, 'refs/heads/staging', 'Flawden/comic-diary')
        with self.assertRaises(policy.Uncertain):
            policy.event_range(event, 'push', self.base, 'refs/heads/staging', 'attacker/fork')
        with self.assertRaises(policy.Uncertain):
            policy.event_range(event, 'push', self.base, 'refs/tags/unreviewed', 'Flawden/comic-diary')

    def test_real_pr_merge_and_source_only_gate_never_call_api_or_ssh(self):
        self.git('checkout', '-qb', 'staging')
        self.write('deploy/disk-guard/guard.py')
        head = self.commit()
        self.git('checkout', '-qB', 'synthetic', self.base)
        self.git('merge', '--no-ff', '-qm', 'synthetic merge', head)
        merge = self.git('rev-parse', 'HEAD')
        event = {'pull_request': {'base': {'sha': self.base, 'ref': 'master'},
                                 'head': {'sha': head, 'ref': 'staging',
                                          'repo': {'full_name': 'Flawden/comic-diary'}}}}
        base, environments = policy.event_range(event, 'pull_request', merge,
                                               'refs/pull/1/merge', 'Flawden/comic-diary')
        result = policy.plan(base, merge, environments, lambda _: {'sha': self.base})
        self.assertTrue(result['safeSourceOnly'])
        event['pull_request']['base']['sha'] = head
        with self.assertRaises(policy.Uncertain):
            policy.event_range(event, 'pull_request', merge, 'refs/pull/1/merge', 'Flawden/comic-diary')
        event['pull_request']['base']['sha'] = self.base
        # Exercise the actual gate, including branch and identical tree checks.
        sys.path.insert(0, str(self.old / 'deploy/staging'))
        self.addCleanup(sys.path.pop, 0)
        import promotion
        file = Path('event.json')
        file.write_text(json.dumps(event))
        with patch.dict(os.environ, {'GITHUB_REPOSITORY': 'Flawden/comic-diary',
                                     'GITHUB_EVENT_PATH': str(file.resolve())}), \
             patch('sys.argv', ['promotion.py', '--source-only']), \
             patch.object(promotion, 'gh', side_effect=AssertionError('Source-only gate must not access API/SSH')):
            promotion.main()
        with patch.dict(os.environ, {'GITHUB_REPOSITORY': 'Flawden/comic-diary',
                                     'GITHUB_EVENT_PATH': str(file.resolve())}), \
             patch('sys.argv', ['promotion.py']), patch.object(promotion, 'gh', return_value=[]) as api:
            with self.assertRaisesRegex(ValueError, 'No current successful staging deployment'):
                promotion.main()
            api.assert_called_once()
        event['pull_request']['head']['ref'] = 'feature'
        file.write_text(json.dumps(event))
        with patch.dict(os.environ, {'GITHUB_REPOSITORY': 'Flawden/comic-diary',
                                     'GITHUB_EVENT_PATH': str(file.resolve())}), \
             patch('sys.argv', ['promotion.py', '--source-only']):
            with self.assertRaises(ValueError):
                promotion.main()

    def test_real_shallow_clone_cannot_authorize_skipping(self):
        self.write('README.md', 'second commit')
        head = self.commit()
        clone = Path(self.temporary.name) / 'shallow'
        self.git('clone', '-q', '--depth=1', Path.cwd().as_uri(), str(clone))
        os.chdir(clone)
        result = self.plan(head)
        self.assertEqual(result['category'], 'UNKNOWN')
        self.assertTrue(result['requiresDeployment'])

    def test_missing_target_cannot_remove_deployed_baseline_requirement(self):
        result = policy.plan(self.base, self.base, [])
        self.assertTrue(result['requiresDeployment'])
        self.assertEqual(result['category'], 'UNKNOWN')

    @unittest.skipIf(os.name == 'nt', 'Runs the actual trusted-policy selection shell')
    def test_feature_push_never_executes_policy_from_its_unreviewed_previous_commit(self):
        workflow = (self.old / '.github/workflows/ci.yml').read_text()
        step = workflow.split('      - name: Plan using the trusted base classifier', 1)[1]
        block = step.split('        run: |\n', 1)[1].split('      - name:', 1)[0].rstrip()
        script = '\n'.join(line[10:] for line in block.splitlines())
        def stub(marker):
            return ('import sys,json\nfrom pathlib import Path\n'
                    'Path(sys.argv[-1]).write_text(json.dumps({"marker":' + repr(marker) + '}))\n')
        self.write('deploy/ci/release_plan.py', stub('PROTECTED'))
        protected = self.commit()
        self.git('update-ref', 'refs/remotes/origin/staging', protected)
        self.write('deploy/ci/release_plan.py', stub('UNREVIEWED'))
        unreviewed = self.commit()
        self.write('README.md', 'a second innocent-looking push')
        self.commit()
        runtime = Path('runtime').resolve()
        runtime.mkdir()
        env = {**os.environ, 'GITHUB_EVENT_NAME': 'push', 'GITHUB_REF': 'refs/heads/feature',
               'BASE_BRANCH': '', 'TRUSTED_BASE': unreviewed, 'RUNNER_TEMP': str(runtime),
               'GITHUB_OUTPUT': str(runtime / 'output'), 'GITHUB_STEP_SUMMARY': str(runtime / 'summary')}
        process = subprocess.run(['bash', '-c', script], env=env, capture_output=True, timeout=15)
        self.assertEqual(process.returncode, 0, process.stderr)
        self.assertEqual(json.loads((runtime / 'release-plan.json').read_text())['marker'], 'PROTECTED')
        # If protected policy cannot be retrieved, never fall back to feature code.
        self.git('update-ref', '-d', 'refs/remotes/origin/staging')
        process = subprocess.run(['bash', '-c', script], env=env, capture_output=True, timeout=15)
        self.assertEqual(process.returncode, 0, process.stderr)
        result = json.loads((runtime / 'release-plan.json').read_text())
        self.assertTrue(result['requiresDeployment'])
        self.assertEqual(result['category'], 'UNKNOWN')


class DeploymentEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.sha = 'a' * 40
        self.record = {'id': 42, 'sha': self.sha, 'environment': 'production',
                       'creator': {'login': 'github-actions[bot]'}, 'payload': {
                           'managedBy': 'comic-diary-retention-v2', 'accepted': True,
                           'source': policy.SOURCE, 'environment': 'production',
                           'branch': 'master', 'revision': self.sha,
                           'repository': 'ghcr.io/flawden/comic-diary',
                           'registryManifestDigest': 'sha256:' + 'b' * 64}}
        self.status = 'success'
        self.job_status = 'success'
        self.calls = []

    def api(self, path):
        self.calls.append(path)
        if '/statuses?' in path:
            return [{'state': self.status}]
        if '/jobs?' in path:
            return {'jobs': [{'name': 'Deploy production', 'conclusion': self.job_status}]}
        if '/actions/runs?' in path:
            return {'workflow_runs': [{'id': 123, 'head_sha': self.sha, 'head_branch': 'master',
                                      'event': 'push', 'path': '.github/workflows/ci.yml', 'conclusion': 'success'}]}
        return [self.record]

    def test_only_real_successful_deployment_can_be_a_baseline(self):
        value = policy.deployed('production', self.api)
        self.assertEqual(value['sha'], self.sha)
        self.assertEqual(value['deploymentId'], 42)
        self.assertEqual(len(self.calls), 4)  # all read-only API calls

    def test_source_only_success_without_deploy_job_cannot_fake_deployed_sha(self):
        self.job_status = 'skipped'
        with self.assertRaises(policy.Uncertain):
            policy.deployed('production', self.api)

    def test_latest_pending_failed_or_unrecognized_record_cannot_use_older_success(self):
        for state in ('pending', 'failure', 'inactive', 'in_progress'):
            self.status = state
            with self.assertRaises(policy.Uncertain):
                policy.deployed('production', self.api)
        self.status = 'success'
        self.record['payload'] = {}
        with self.assertRaises(policy.Uncertain):
            policy.deployed('production', self.api)

    def test_wrong_creator_or_identity_is_not_deployment_evidence(self):
        self.record['creator']['login'] = 'untrusted'
        with self.assertRaises(policy.Uncertain):
            policy.deployed('production', self.api)

    def test_inactive_receipt_needs_same_sha_successful_automatic_environment(self):
        original = self.api
        def api(path):
            if '/deployments?' in path:
                return [self.record, {'id': 41, 'sha': self.sha, 'environment': 'production',
                                     'ref': 'master', 'creator': {'login': 'Flawden'}, 'payload': {}}]
            if '/deployments/42/statuses?' in path:
                return [{'state': 'inactive'}, {'state': 'success'}]
            if '/deployments/41/statuses?' in path:
                return [{'state': 'success'}]
            return original(path)
        self.assertEqual(policy.deployed('production', api)['sha'], self.sha)
        def pending(path):
            return [{'state': 'pending'}] if '/deployments/41/statuses?' in path else api(path)
        with self.assertRaises(policy.Uncertain):
            policy.deployed('production', pending)


class WorkflowBoundaryTests(unittest.TestCase):
    @unittest.skipIf(os.name == 'nt', 'Runs the actual Linux CI shell guard')
    def test_actual_required_check_guard_rejects_failure_and_inconsistent_outputs(self):
        root = Path(__file__).resolve().parents[2]
        text = (root / '.github/workflows/ci.yml').read_text()
        step = text.split('      - name: Require a successful and consistent classification', 1)[1]
        block = step.split('        run: |\n', 1)[1].split('\n\n', 1)[0]
        script = '\n'.join(line[10:] for line in block.splitlines())
        cases = [
            ('success', 'true', 'false', 'UNKNOWN', True),
            ('success', 'true', 'false', 'APPLICATION', True),
            ('success', 'false', 'true', 'INFRASTRUCTURE', True),
            ('success', 'false', 'true', 'DOCUMENTATION', True),
            ('failure', 'false', 'true', 'INFRASTRUCTURE', False),
            ('skipped', 'false', 'true', 'INFRASTRUCTURE', False),
            ('cancelled', 'true', 'false', 'UNKNOWN', False),
            ('success', 'false', 'true', 'APPLICATION', False),
            ('success', 'false', 'true', 'MIXED', False),
            ('success', 'false', 'true', 'UNKNOWN', False),
            ('success', '', '', '', False),
            ('success', 'false', 'false', 'DOCUMENTATION', False),
        ]
        for result, release, safe, category, expected in cases:
            with self.subTest(result=result, release=release, safe=safe, category=category):
                process = subprocess.run(['bash', '-c', script], capture_output=True, timeout=5,
                    env={**os.environ, 'CLASSIFICATION_RESULT': result, 'REQUIRES_DEPLOYMENT': release,
                         'SAFE_SOURCE_ONLY': safe, 'CATEGORY': category})
                self.assertEqual(process.returncode == 0, expected)

    def test_required_jobs_and_secrets_are_gated_without_skip_ci_or_labels(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / '.github/workflows/ci.yml').read_text()
        self.assertIn('git show "$TRUSTED_BASE:deploy/ci/release_plan.py"', workflow)
        self.assertIn('TRUSTED_BASE="$(git rev-parse --verify refs/remotes/origin/staging', workflow)
        self.assertIn('fetch-depth: 0', workflow)
        self.assertIn("needs.classify.outputs.requires_deployment != 'false'", workflow)
        self.assertIn("needs.classify.outputs.safe_source_only != 'true'", workflow)
        self.assertIn('needs: [classify]', workflow)
        verify = workflow.split('\n  verify:\n', 1)[1].split('\n  windows-backup-client:', 1)[0]
        self.assertIn('if: always()', verify)
        self.assertIn('test "$CLASSIFICATION_RESULT" = success', verify)
        self.assertIn('case "$REQUIRES_DEPLOYMENT:$SAFE_SOURCE_ONLY"', verify)
        for job in ('publish', 'deploy-staging', 'deploy'):
            section = workflow.split('\n  ' + job + ':\n', 1)[1].split('\n    runs-on:', 1)[0]
            self.assertIn("needs.classify.outputs.requires_deployment != 'false'", section)
            self.assertIn('classify', section.split('needs:', 1)[1])
        self.assertNotIn('skip-ci', workflow)
        self.assertNotIn('pull_request.labels', workflow)
        for name in ('Verify', 'Windows backup client', 'PostgreSQL release checks', 'Staging release gate'):
            self.assertIn('name: ' + name, workflow)
        # A source-only promotion validates the existing branch and merge tree
        # before returning, without making deployment or SSH calls.
        promotion = (root / 'deploy/staging/promotion.py').read_text()
        self.assertLess(promotion.index('sha=validate_event'), promotion.index("['--source-only']"))
        self.assertLess(promotion.index("['--source-only']"), promotion.index('deployments=gh('))


if __name__ == '__main__':
    unittest.main()
