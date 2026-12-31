from pathlib import Path
import subprocess
import unittest
import policy


ROOT=Path(__file__).resolve().parents[2]


class WorkflowTests(unittest.TestCase):
    def test_ci_is_exact_bounded_extension_and_ordinary_jobs_identical(self):
        original=subprocess.check_output(['git','show',policy.PRODUCT+':.github/workflows/ci.yml'],cwd=ROOT).decode()
        candidate=subprocess.check_output(['git','show','62bed50e8b17692b3ae2b3dc9708b12ad8dd02d1:.github/workflows/ci.yml'],cwd=ROOT).decode()
        actual=(ROOT/'.github/workflows/ci.yml').read_text(encoding='utf-8')
        import importlib.util
        spec=importlib.util.spec_from_file_location('pr87_contract',ROOT/'deploy/holiday_hotfix02/policy.py')
        lane=importlib.util.module_from_spec(spec);spec.loader.exec_module(lane)
        spec3=importlib.util.spec_from_file_location('pr88_contract',ROOT/'deploy/holiday_hotfix03/policy.py')
        lane3=importlib.util.module_from_spec(spec3);spec3.loader.exec_module(lane3)
        self.assertEqual(actual,lane3.render_ci(lane.render_ci(candidate)))
        for name in ['publish','deploy','deploy-staging','holiday-acceptance']:
            self.assertEqual(policy.job(actual,name),policy.job(candidate,name))
        self.assertEqual(candidate,policy.render_workflow(original))
        self.assertIn('fetch-depth: 0',policy.job(candidate,'verify'),'pinned historical product fixture must exist on the Verify runner')
        for name in ['publish','deploy','deploy-staging']:
            self.assertEqual(policy.job(candidate,name),policy.job(original,name))
        qa=policy.job(candidate,'holiday-acceptance')
        self.assertNotIn('secrets.',qa);self.assertNotIn('packages: write',qa)
        self.assertIn('contents: read',qa)
        self.assertIn('node scripts/holiday-image-qa.mjs',qa)
        self.assertIn('include-hidden-files: true',qa)
        self.assertIn('if-no-files-found: error',qa)
        self.assertNotIn('if-no-files-found: warn',qa)
        for secret in ['connection.json','fixture-private.json','pg.env','app-0.env','migration.env']:
            self.assertNotIn(secret,qa)
        gate=policy.job(candidate,'staging-release-gate')
        self.assertIn('needs: [classify, holiday-acceptance]',gate)
        self.assertIn('test "$HOLIDAY_QA_RESULT" = success',gate)
        self.assertIn('python3 deploy/staging/promotion.py',gate)
        self.assertNotIn('continue-on-error',candidate)

    def test_manual_candidate_cannot_deploy_or_open_general_pipeline(self):
        workflow=(ROOT/'.github/workflows/holiday-hotfix.yml').read_text(encoding='utf-8')
        for text in ['workflow_dispatch:','github.ref == \'refs/heads/master\' && github.actor == \'Flawden\'',
                     'policy.py release','registry.py "$EXPECTED_SHA"','node scripts/holiday-image-qa.mjs',
                     'productionDeploymentAuthorized:false','docker logout','CURRENT_MASTER_SHA']:
            self.assertIn(text,workflow)
        for text in ['secrets.DEPLOY','ssh ','docker compose','deploy SHA','continue-on-error','refs/heads/staging']:
            self.assertNotIn(text,workflow)
        self.assertNotIn('environment: production',workflow,'publication must not create a false production deployment')
        self.assertIn('recheck_existing',workflow)
        self.assertIn('ghcr.io/flawden/comic-diary@$EXISTING_DIGEST',workflow)
        self.assertIn('include-hidden-files: true',workflow)
        self.assertIn('if-no-files-found: error',workflow)
        self.assertNotIn('if-no-files-found: warn',workflow)


if __name__=='__main__':unittest.main()
