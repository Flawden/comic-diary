import copy
import subprocess
import unittest
import held_infrastructure as gate


class InfrastructureGate(unittest.TestCase):
    def event(self):
        return {'pull_request':{'base':{'ref':'master','sha':gate.BASE,'repo':{'full_name':gate.REPO}},
                                'head':{'ref':gate.BRANCH,'repo':{'full_name':gate.REPO}}}}

    def test_exact_event_only(self):
        gate.validate_event(self.event())
        for side,key,value in [('base','sha','0'*40),('base','ref','staging'),('head','ref','staging')]:
            event=copy.deepcopy(self.event());event['pull_request'][side][key]=value
            with self.assertRaises(ValueError):gate.validate_event(event)
        event=self.event();event['pull_request']['head']['repo']['full_name']='fork/comic-diary'
        with self.assertRaises(ValueError):gate.validate_event(event)

    def test_no_product_or_other_workflow_paths(self):
        for path in ['src/app/page.tsx','drizzle/meta/_journal.json','public/image.png',
                     'Dockerfile','package.json','deploy/staging/promotion.py',
                     '.github/workflows/extra.yml','docs/operations/../other']:
            self.assertFalse(gate.allowed_path(path),path)
        self.assertTrue(gate.allowed_path('deploy/production-migration/compose.closed.yml'))

    def test_workflow_is_exact_bounded_patch(self):
        original=subprocess.check_output(['git','show',gate.BASE+':.github/workflows/ci.yml']).decode()
        expected=gate.expected_workflow(original)
        self.assertIn('if: ${{ false }}',expected)
        self.assertIn('python3 deploy/staging/promotion.py',expected)
        self.assertEqual(expected.count('name: Staging release gate'),1)
        # All original workflow text outside the explicitly bounded edits survives.
        self.assertEqual(expected.count('jobs:'),original.count('jobs:'))

    def test_complete_diff_and_workflow_tampering_rejected(self):
        original=subprocess.check_output(['git','show',gate.BASE+':.github/workflows/ci.yml']).decode()
        candidate=gate.expected_workflow(original)
        def fake(paths,workflow=candidate,mode='100644'):
            def git(*args):
                if args[0]=='merge-base':return b''
                if args[:2]==('diff','--name-only'):return ('\n'.join(paths)+'\n').encode()
                if args[:2]==('diff','--raw'):return (':100644 '+mode+' 1234567 abcdef0 M\t'+paths[0]+'\n').encode()
                if args==('show',gate.BASE+':.github/workflows/ci.yml'):return original.encode()
                if args==('show','HEAD:.github/workflows/ci.yml'):return workflow.encode()
                raise AssertionError(args)
            return git
        gate.verify_tree(fake(['deploy/production-migration/backup_adapter.py']))
        for git in [fake(['src/app/page.tsx']),fake(['.github/workflows/new.yml']),
                    fake(['ROADMAP.md'],candidate.replace('if: ${{ false }}','if: ${{ true }}')),
                    fake(['ROADMAP.md'],mode='120000')]:
            with self.assertRaises(ValueError):gate.verify_tree(git)


if __name__=='__main__':unittest.main()
