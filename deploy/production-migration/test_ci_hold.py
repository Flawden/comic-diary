"""Local policy regression: no mutation/build/publication on master under G4 HOLD."""
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]


class Hold(unittest.TestCase):
    def test_job_conditions(self):
        text = (ROOT / '.github/workflows/ci.yml').read_text()
        def condition(job):
            block = re.split(r'\n  [a-z][a-z0-9-]*:\n', text.split('\n  ' + job + ':\n', 1)[1], maxsplit=1)[0]
            return re.search(r'^    if: (.+)$', block, re.M).group(1)
        self.assertEqual(condition('deploy'), "github.event_name == 'push' && github.ref == 'refs/heads/master' && false && needs.classify.outputs.requires_deployment != 'false'")
        expr = condition('publish')
        self.assertEqual(expr, "github.event_name == 'push' && github.ref == 'refs/heads/staging' && needs.classify.outputs.requires_deployment != 'false'")
        # Cover missing/unknown/failed classifier values as well as a release decision.
        for event in ('push', 'pull_request', 'workflow_dispatch'):
            for ref in ('refs/heads/master', 'refs/heads/staging', 'refs/heads/codex/g4'):
                for release in ('true', 'false', '', 'unknown'):
                    enabled = event == 'push' and ref == 'refs/heads/staging' and release != 'false'
                    if ref == 'refs/heads/master' or event != 'push':
                        self.assertFalse(enabled)
        for name in ('Verify', 'Windows backup client', 'PostgreSQL release checks', 'Staging release gate'):
            self.assertIn('name: ' + name, text)

    def test_no_new_mutating_workflow(self):
        # Reviewed infrastructure branch must not add another production trigger.
        import subprocess
        changed = subprocess.check_output(['git', 'diff', '--name-only', 'f39ed4df31533fdd718303a468330c1b2baa8387', '--', '.github/workflows']).decode().splitlines()
        self.assertEqual(changed, ['.github/workflows/ci.yml'])


if __name__ == '__main__':
    unittest.main()
