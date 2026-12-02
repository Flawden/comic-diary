import copy
import datetime as dt
import unittest
from retention_policy import MANAGED, REPOSITORIES, SOURCE, UnsafeFacts, plan, validate_receipt

NOW = dt.datetime(2026, 12, 2, 12, tzinfo=dt.timezone.utc)
SCHEMA = '9' * 64


def image(number, environment='production', created='2026-01-01T00:00:00Z'):
    digit = format(number, 'x')
    return {'id': 'sha256:' + digit * 64,
            'refs': [REPOSITORIES[environment] + '@sha256:' + digit * 64],
            'created': created, 'sizeBytes': 1000, 'sharedBytes': 700,
            'labels': {'org.opencontainers.image.revision': digit * 40,
                       'org.opencontainers.image.source': SOURCE}}


def receipt(number, environment='production', schema=SCHEMA, day=None):
    digit = format(number, 'x')
    return {'managedBy': MANAGED, 'environment': environment, 'repository': REPOSITORIES[environment],
            'source': SOURCE, 'revision': digit * 40, 'registryManifestDigest': 'sha256:' + digit * 64,
            'platformManifestDigest': 'sha256:' + digit * 64, 'imageConfigDigest': 'sha256:' + 'f' * 64,
            'schemaFingerprint': schema, 'platform': 'linux/amd64', 'accepted': True,
            'acceptedAt': '2026-11-%02dT12:00:00Z' % (day or number)}


class RetentionPolicyTests(unittest.TestCase):
    def setUp(self):
        self.images = [image(n) for n in range(1, 5)]
        self.history = {'production': [receipt(n) for n in range(1, 5)]}
        self.current = {'production': self.images[-1]['id']}
        self.schemas = {'production': SCHEMA}
        self.containers = [{'id': 'running', 'imageId': self.images[-1]['id'], 'running': True}]

    def run_plan(self, **overrides):
        values = dict(images=self.images, containers=self.containers, current=self.current,
                      schemas=self.schemas, receipts=self.history, pins=[], now=NOW, scopes=['production'])
        values.update(overrides)
        return plan(**values)

    def deletions(self, result):
        return [r['id'] for r in result['resources'] if r['action'] == 'DELETE']

    def test_current_and_two_successful_previous_unique_ids_are_protected(self):
        result = self.run_plan()
        self.assertEqual(self.deletions(result), [self.images[0]['id']])
        self.assertEqual(result['environments']['production']['rollbackImageIds'],
                         [self.images[2]['id'], self.images[1]['id']])

    def test_creation_time_cannot_replace_successful_history(self):
        self.images[0]['created'] = '2099-12-01T00:00:00Z'
        self.images[2]['created'] = '2000-01-01T00:00:00Z'
        self.assertEqual(self.deletions(self.run_plan()), [self.images[0]['id']])

    def test_stopped_container_image_is_protected(self):
        self.containers.append({'id': 'stopped', 'imageId': self.images[0]['id'], 'running': False})
        self.assertEqual(self.deletions(self.run_plan()), [])

    def test_explicit_pin_and_all_aliases_are_protected(self):
        alias = REPOSITORIES['production'] + ':' + '1' * 40
        self.images[0]['refs'].append(alias)
        self.assertEqual(self.deletions(self.run_plan(pins=[alias])), [])
        self.assertEqual(self.deletions(self.run_plan(pins=[self.images[0]['id']])), [])

    def test_multiple_tags_do_not_reduce_previous_image_count(self):
        self.images[2]['refs'] += [REPOSITORIES['production'] + ':' + c * 40 for c in ('a', 'b', 'c')]
        self.history['production'].append(receipt(3))
        result = self.run_plan()
        self.assertEqual(len(result['environments']['production']['rollbackImageIds']), 2)
        self.assertEqual(self.deletions(result), [self.images[0]['id']])

    def test_digest_only_staging_preserves_current_and_one_previous(self):
        images = [image(n, 'staging') for n in range(1, 4)]
        result = self.run_plan(images=images, containers=[], current={'staging': images[2]['id']},
                               schemas={'staging': SCHEMA}, scopes=['staging'],
                               receipts={'staging': [receipt(n, 'staging') for n in range(1, 4)]})
        self.assertEqual(self.deletions(result), [images[0]['id']])
        self.assertEqual(result['environments']['staging']['rollbackImageIds'], [images[1]['id']])

    def test_missing_success_history_fails_closed(self):
        result = self.run_plan(receipts={'production': []})
        self.assertEqual(self.deletions(result), [])
        self.assertEqual(result['blocked'], ['production'])

    def test_absent_current_image_fails_closed(self):
        self.assertEqual(self.deletions(self.run_plan(current={})), [])

    def test_schema_incompatible_previous_images_cannot_be_chosen(self):
        self.history['production'][1]['schemaFingerprint'] = '8' * 64
        self.history['production'][0]['schemaFingerprint'] = '8' * 64
        result = self.run_plan()
        self.assertEqual(self.deletions(result), [])
        self.assertIn('INSUFFICIENT_SCHEMA_COMPATIBLE_ROLLBACKS', result['environments']['production']['warnings'])

    def test_unknown_schema_fails_closed(self):
        self.assertEqual(self.deletions(self.run_plan(schemas={})), [])

    def test_wrong_local_revision_fails_closed(self):
        self.images[0]['labels']['org.opencontainers.image.revision'] = 'a' * 40
        self.assertEqual(self.deletions(self.run_plan()), [])

    def test_foreign_projects_and_unidentified_images_are_not_adopted(self):
        foreign = image(5)
        foreign['refs'] = ['ghcr.io/flawden/dutylog-time-overtime@sha256:' + '5' * 64]
        unknown = image(6)
        unknown['refs'] = []
        self.images += [foreign, unknown]
        self.assertEqual(self.deletions(self.run_plan()), [self.images[0]['id']])

    def test_cross_repository_alias_blocks_removal_even_in_single_scope(self):
        self.images[0]['refs'].append(REPOSITORIES['staging'] + '@sha256:' + '1' * 64)
        self.assertEqual(self.deletions(self.run_plan()), [])

    def test_moving_master_reference_retains_old_extra_protection(self):
        self.images[0]['refs'].append(REPOSITORIES['production'] + ':master')
        self.assertEqual(self.deletions(self.run_plan()), [])

    def test_duplicate_local_ids_and_unknown_container_id_are_errors(self):
        with self.assertRaises(UnsafeFacts):
            self.run_plan(images=self.images + [copy.deepcopy(self.images[0])])
        with self.assertRaises(UnsafeFacts):
            self.run_plan(containers=[{'imageId': 'unknown'}])

    def test_unaccepted_and_future_receipts_are_not_history(self):
        for change in ({'accepted': False}, {'acceptedAt': '2099-01-01T00:00:00Z'},
                       {'acceptedAt': '2026-01-01T00:00:00'}, {'registryManifestDigest': 'local-id'},
                       {'repository': 'ghcr.io/flawden/other'}, {'imageConfigDigest': ''}):
            with self.subTest(change=change), self.assertRaises((UnsafeFacts, ValueError)):
                validate_receipt({**receipt(1), **change}, 'production', NOW)

    def test_manifest_digest_is_not_replaced_by_config_digest(self):
        raw = receipt(1)
        self.assertNotEqual(raw['registryManifestDigest'], raw['imageConfigDigest'])
        self.assertEqual(validate_receipt(raw, 'production', NOW)['imageConfigDigest'], 'sha256:' + 'f' * 64)

    def test_disk_estimate_is_unique_layers_not_sum_of_nominal_sizes(self):
        row = next(r for r in self.run_plan()['resources'] if r['action'] == 'DELETE')
        self.assertEqual(row['nominalBytes'], 1000)
        self.assertEqual(row['estimatedUniqueBytes'], 300)
        self.images[0]['sharedBytes'] = -1
        row = next(r for r in self.run_plan()['resources'] if r['action'] == 'DELETE')
        self.assertIsNone(row['estimatedUniqueBytes'])

    def test_plan_is_repeatable_and_does_not_mutate_input(self):
        before = copy.deepcopy((self.images, self.history))
        self.assertEqual(self.run_plan(), self.run_plan())
        self.assertEqual((self.images, self.history), before)


if __name__ == '__main__':
    unittest.main()
