"""Mandatory Linux/root acceptance; missing, skipped or failed tests fail CI."""
import json
import os
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
# Floors describe the accepted regression suites, not a way to count skips as tests.
SUITES = [('deploy/staging-approval', 28), ('deploy/staging-migration', 14)]


def require_environment():
    if sys.platform != 'linux' or not hasattr(os, 'geteuid') or os.geteuid() != 0:
        raise RuntimeError('LINUX_ROOT_REQUIRED_NO_SKIP')


def require_result(result, expected):
    if not result.wasSuccessful() or result.skipped or result.testsRun != expected:
        raise RuntimeError('INCOMPLETE_OR_FAILED_ACCEPTANCE_NO_SKIP')


def main():
    require_environment()
    all_tests = unittest.TestSuite()
    for relative, minimum in SUITES:
        loader = unittest.TestLoader()
        suite = loader.discover(str(ROOT / relative), pattern='test*.py')
        if loader.errors or suite.countTestCases() < minimum:
            raise RuntimeError('MISSING_ACCEPTANCE_TESTS')
        all_tests.addTests(suite)
    expected = all_tests.countTestCases()
    result = unittest.TextTestRunner(verbosity=2).run(all_tests)
    print(json.dumps({'contract': 'STAGING_APPROVAL_MANAGER_ACCEPTANCE_V1',
                      'expected': expected, 'run': result.testsRun,
                      'skipped': len(result.skipped), 'failures': len(result.failures),
                      'errors': len(result.errors)}), flush=True)
    require_result(result, expected)


if __name__ == '__main__':
    main()
