"""The mandatory runner must reject skips and incomplete execution."""
import types
import unittest
from unittest.mock import patch
import ci_acceptance as gate


class AcceptanceGateTests(unittest.TestCase):
    def result(self, **kw):
        return types.SimpleNamespace(wasSuccessful=lambda: kw.get('success', True),
                                     skipped=kw.get('skipped', []), testsRun=kw.get('run', 37))

    def test_complete_result_is_accepted(self):
        gate.require_result(self.result(), 37)

    def test_skip_is_failure_even_if_unittest_calls_it_success(self):
        with self.assertRaises(RuntimeError):
            gate.require_result(self.result(skipped=[('test', 'not root')]), 37)

    def test_failed_or_incomplete_execution_is_rejected(self):
        for result in [self.result(success=False), self.result(run=36)]:
            with self.subTest(result=result), self.assertRaises(RuntimeError):
                gate.require_result(result, 37)

    def test_non_root_is_failure_not_skip(self):
        with patch.object(gate.os, 'geteuid', return_value=1000):
            with self.assertRaisesRegex(RuntimeError, 'LINUX_ROOT_REQUIRED'):
                gate.require_environment()

    def test_non_linux_is_failure_not_skip(self):
        with patch.object(gate.sys, 'platform', 'win32'):
            with self.assertRaisesRegex(RuntimeError, 'LINUX_ROOT_REQUIRED'):
                gate.require_environment()
