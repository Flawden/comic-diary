import copy
import json
import unittest
from retention_inventory import collect, PublicGitHub, API_REPOSITORY
from retention_policy import UnsafeFacts, MANAGED, SOURCE

ID = 'sha256:' + 'a' * 64


class InventoryTests(unittest.TestCase):
    def facts(self):
        return {'/system/df': {'Images': [{'Id': ID, 'RepoDigests': ['ghcr.io/flawden/comic-diary@' + ID], 'Size': 100, 'SharedSize': 60}]},
                '/images/' + ID + '/json': {'Id': ID, 'Config': {'Env': ['SECRET=synthetic-secret'], 'Labels': {'org.opencontainers.image.source': SOURCE}}, 'Os': 'linux', 'Architecture': 'amd64'},
                '/containers/json?all=1': [{'Id': 'c', 'ImageID': ID, 'State': 'running', 'Status': 'Up 2 hours (healthy)',
                  'Command': 'never expose synthetic-secret', 'Labels': {'com.docker.compose.project': 'comic-diary', 'com.docker.compose.service': 'app'},
                  'Mounts': [{'Source': '/var/lib/docker/volumes/opaque/_data'}]}]}

    def test_inventory_preserves_mounts_and_stopped_references_without_secrets(self):
        facts = self.facts()
        facts['/containers/json?all=1'].append({'Id': 'stopped', 'ImageID': ID, 'State': 'exited', 'Mounts': []})
        observed = collect(lambda path: facts[path])
        self.assertEqual(observed['current'], {'production': ID})
        self.assertEqual(len(observed['containers']), 2)
        self.assertEqual(observed['images'][0]['sharedBytes'], 60)
        self.assertNotIn('synthetic-secret', json.dumps(observed))

    def test_unhealthy_or_duplicate_current_is_fail_closed(self):
        for status in ('Up (unhealthy)', 'Up (health: starting)', 'Up 2 hours'):
            facts = self.facts()
            facts['/containers/json?all=1'][0]['Status'] = status
            with self.subTest(status=status), self.assertRaises(UnsafeFacts):
                collect(lambda path: facts[path])
        facts = self.facts()
        facts['/containers/json?all=1'] *= 2
        with self.assertRaises(UnsafeFacts):
            collect(lambda path: facts[path])

    def test_image_changes_between_list_and_inspect_are_not_ignored(self):
        facts = self.facts()
        facts['/images/' + ID + '/json']['Id'] = 'sha256:' + 'b' * 64
        with self.assertRaises(UnsafeFacts):
            collect(lambda path: facts[path])

    def test_docker_failure_is_propagated_without_partial_inventory(self):
        def broken(path):
            raise UnsafeFacts('DOCKER_INVENTORY_UNAVAILABLE')
        with self.assertRaises(UnsafeFacts):
            collect(broken)

    def test_public_api_has_fixed_origin_endpoints_budget_and_no_token(self):
        class Reply:
            status = 200
            headers = {'X-RateLimit-Remaining': '40'}
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, maximum): return b'[]'
        class Opener:
            def open(self, request, timeout):
                self.request = request
                return Reply()
        opener = Opener()
        client = PublicGitHub(opener)
        client.get(API_REPOSITORY + '/deployments?environment=staging&per_page=5')
        self.assertEqual(opener.request.host, 'api.github.com')
        self.assertIsNone(opener.request.get_header('Authorization'))
        for path in ('https://evil.invalid/', '/repos/other/project/deployments', API_REPOSITORY + '/contents/.env',
                     API_REPOSITORY + '/deployments/../1/statuses?per_page=100'):
            with self.assertRaises(UnsafeFacts): client.get(path)
        client.requests = 16
        with self.assertRaises(UnsafeFacts): client.get(API_REPOSITORY + '/deployments?environment=staging&per_page=5')

    def test_history_requires_success_and_preserves_cached_old_receipts(self):
        payload = {'managedBy': MANAGED, 'environment': 'staging', 'source': SOURCE, 'branch': 'staging', 'revision': 'a' * 40}
        item = {'id': 42, 'environment': 'staging', 'sha': 'a' * 40, 'payload': payload}
        class GitHub(PublicGitHub):
            def get(self, path):
                if 'environment=production' in path: return []
                if '/statuses?' in path: return [{'id': 2, 'state': 'inactive'}, {'id': 1, 'state': 'success'}]
                return [item]
        old = {**payload, 'revision': 'b' * 40}
        data = GitHub().history({'10': {'receipt': old, 'successStatusId': 9}})
        self.assertEqual(data['receipts']['staging'], [payload, old])
        self.assertIn('42', data['cache'])

    def test_failed_current_attempt_does_not_become_a_success(self):
        payload = {'managedBy': MANAGED, 'environment': 'staging', 'source': SOURCE, 'branch': 'staging', 'revision': 'a' * 40}
        class GitHub(PublicGitHub):
            def get(self, path):
                if 'environment=production' in path: return []
                if '/statuses?' in path: return [{'state': 'failure'}, {'state': 'success'}]
                return [{'id': 42, 'environment': 'staging', 'sha': 'a' * 40, 'payload': payload}]
        self.assertEqual(GitHub().history()['receipts']['staging'], [])

    def test_changed_cached_payload_is_an_error(self):
        payload = {'managedBy': MANAGED, 'environment': 'staging', 'source': SOURCE, 'branch': 'staging', 'revision': 'a' * 40}
        class GitHub(PublicGitHub):
            def get(self, path):
                if 'environment=production' in path: return []
                return [{'id': 42, 'environment': 'staging', 'sha': 'a' * 40, 'payload': payload}]
        before = copy.deepcopy(payload)
        before['revision'] = 'b' * 40
        with self.assertRaises(UnsafeFacts): GitHub().history({'42': {'receipt': before}})


if __name__ == '__main__':
    unittest.main()
