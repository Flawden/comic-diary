"""QA provenance ONLY. This is not an admission, publication or deployment gate."""
import json
import re
import subprocess
import sys

BASE = '1c94c6fffef472bc37c17c07213a1eb585bb80d3'
FILES = {
 'src/shared/components/shell/AppShell.tsx',
 'src/shared/holiday/HolidaySnow.tsx','src/shared/holiday/holiday.css','src/shared/holiday/snow.ts',
 'src/shared/holiday/snow.test.ts','src/shared/holiday/palettes.ts','src/shared/holiday/preferences.ts',
 'src/shared/holiday/preferences.test.ts','src/shared/holiday/preference-client.ts',
 'src/shared/holiday/garland.ts','src/shared/holiday/garland.test.ts',
 'scripts/holiday-fixture.tsx','scripts/holiday-preference.test.mjs',
 'scripts/holiday02-setup.mjs','scripts/holiday02-browser.mjs','scripts/holiday02-image-qa.mjs','scripts/holiday02-performance.mjs',
 '.github/workflows/holiday-hotfix02-qa.yml','deploy/holiday_hotfix02/qa.py',
 'deploy/holiday_hotfix02/build.py','deploy/holiday_hotfix02/test_qa.py',
}
def need(condition, reason):
 if not condition: raise ValueError(reason)
def allowed(path):
 return path in FILES or bool(re.fullmatch(r'docs/holiday-hotfix02/[A-Za-z0-9_.-]+\.(md|json|png|log)',path))
def verify_source(git):
 git('merge-base','--is-ancestor',BASE,'HEAD')
 need(not git('diff','--name-only','HEAD').strip(),'CLEAN_CHECKOUT_REQUIRED')
 need(not git('ls-files','--others','--exclude-standard').strip(),'NO_UNTRACKED_SOURCE')
 paths=git('diff','--name-only','--no-renames',BASE,'HEAD').decode().splitlines()
 need(all(allowed(p) for p in paths),'HOLIDAY02_SCOPE_ONLY')
 for p in paths:need(git('ls-tree','HEAD','--',p).decode().startswith('100644 '),'REGULAR_FILES_ONLY')
 return {'sha':git('rev-parse','HEAD').decode().strip(),'tree':git('rev-parse','HEAD^{tree}').decode().strip(),'base':BASE,'product':BASE}
if __name__=='__main__':
 need(sys.argv[1:]==['source'],'QA_SOURCE_ONLY')
 def git(*args):return subprocess.check_output(['git',*args],stderr=subprocess.DEVNULL)
 print(json.dumps(verify_source(git)))
