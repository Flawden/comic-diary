import unittest
from qa import allowed
class Scope(unittest.TestCase):
 def test_cosmetic_paths(self):
  for p in ['src/shared/holiday/preferences.ts','scripts/holiday02-browser.mjs','docs/holiday-hotfix02/REPORT.md']: self.assertTrue(allowed(p))
 def test_no_deployment_or_product_expansion(self):
  for p in ['src/modules/achievements/service.ts','drizzle/0079.sql','package.json','Dockerfile','.github/workflows/ci.yml','deploy/holiday_hotfix/policy.py','docs/holiday-hotfix02/../../secret.md','docs/holiday-hotfix02/private.env']: self.assertFalse(allowed(p),p)
if __name__=='__main__':unittest.main()
