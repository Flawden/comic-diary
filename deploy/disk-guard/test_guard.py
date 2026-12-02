import datetime as dt
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import guard


class DiskGuardTests(unittest.TestCase):
    def test_severity_and_thresholds(self):
        gib=1024**3
        self.assertEqual(guard.severity({'percent':40,'free':19*gib}), 'ok')
        self.assertFalse(guard.needs_pruning({'percent':40,'free':19*gib}))
        self.assertTrue(guard.needs_pruning({'percent':75,'free':8*gib}))
        self.assertEqual(guard.severity({'percent':80,'free':6*gib}), 'warning')
        self.assertEqual(guard.severity({'percent':60,'free':4*gib}), 'warning')
        self.assertEqual(guard.severity({'percent':90,'free':6*gib}), 'critical')
        self.assertEqual(guard.severity({'percent':60,'free':1*gib}), 'critical')

    def test_legacy_opt_in_cannot_enable_new_destructive_capabilities(self):
        with patch.object(guard, 'read_secure', return_value={'managedBy': guard.MANAGED, 'autoPruneEnabled': True}), \
             patch.object(guard, 'atomic_write') as write, patch('sys.argv', ['guard.py', '--enable-auto-prune']):
            with self.assertRaises(ValueError):
                guard.main()
            write.assert_not_called()

    def test_internal_cache_not_in_public_report(self):
        from retention_service import public_result
        self.assertEqual(public_result({'status': 'AUDIT', '_cache': {'private': 1}}), {'status': 'AUDIT'})

    def test_alert_dedup_and_recovery(self):
        now=dt.datetime(2026,11,5,7,tzinfo=dt.timezone.utc)
        self.assertTrue(guard.should_notify('warning',{},now))
        state={'level':'warning','sentAt':now.isoformat()}
        self.assertFalse(guard.should_notify('warning',state,now+dt.timedelta(hours=5)))
        self.assertTrue(guard.should_notify('warning',state,now+dt.timedelta(hours=6)))
        self.assertTrue(guard.should_notify('ok',state,now+dt.timedelta(hours=1)))
        self.assertFalse(guard.should_notify('ok',{'level':'ok'},now))


if __name__=='__main__':
    unittest.main()
