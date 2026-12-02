"""Bounded, read-only Docker inventory and public GitHub deployment evidence.

No registry credentials, secret configuration or container environment is read.
Only image OCI labels and selected container identity/mount fields are retained.
"""
import http.client
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request

from retention_policy import REPOSITORIES, SOURCE, MANAGED, DIGEST, HEX, UnsafeFacts

MAX_RESPONSE = 16 * 1024 * 1024
API_ORIGIN = 'https://api.github.com'
API_REPOSITORY = '/repos/Flawden/comic-diary'


class DockerConnection(http.client.HTTPConnection):
    def __init__(self, path='/var/run/docker.sock'):
        super().__init__('localhost', timeout=60)
        self.socket_path = path

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(self.timeout)
        self.sock.connect(self.socket_path)


def docker_get(path, connection=DockerConnection):
    if not path.startswith('/') or '..' in path or '\n' in path or '\r' in path:
        raise UnsafeFacts('INVALID_DOCKER_PATH')
    client = connection()
    try:
        client.request('GET', path)
        response = client.getresponse()
        body = response.read(MAX_RESPONSE + 1)
        if response.status != 200 or len(body) > MAX_RESPONSE:
            raise UnsafeFacts('DOCKER_INVENTORY_UNAVAILABLE')
        return json.loads(body)
    finally:
        client.close()


def collect(get=docker_get):
    images, containers, current = [], [], {}
    usage = get('/system/df')
    if not isinstance(usage, dict) or not isinstance(usage.get('Images'), list):
        raise UnsafeFacts('UNKNOWN_DOCKER_USAGE')
    for raw in usage['Images']:
        identity = raw.get('Id', '')
        if not DIGEST.fullmatch(identity):
            raise UnsafeFacts('UNKNOWN_DOCKER_IMAGE_ID')
        refs = sorted(set((raw.get('RepoTags') or []) + (raw.get('RepoDigests') or [])))
        details = get('/images/' + identity + '/json')
        if details.get('Id') != identity:
            raise UnsafeFacts('IMAGE_CHANGED_DURING_INVENTORY')
        labels = (details.get('Config') or {}).get('Labels') or {}
        # Never retain Env, history commands or unrelated runtime metadata.
        safe_labels = {key: labels.get(key) for key in (
            'org.opencontainers.image.revision', 'org.opencontainers.image.source',
            'org.opencontainers.image.created', 'org.opencontainers.image.version') if key in labels}
        images.append({'id': identity, 'refs': refs, 'labels': safe_labels,
                       'sizeBytes': raw.get('Size'), 'sharedBytes': raw.get('SharedSize'),
                       'created': details.get('Created'),
                       'platform': '/'.join(filter(None, (details.get('Os'), details.get('Architecture'), details.get('Variant'))))})
    rows = get('/containers/json?all=1')
    if not isinstance(rows, list):
        raise UnsafeFacts('UNKNOWN_CONTAINER_INVENTORY')
    identities = {image['id'] for image in images}
    for raw in rows:
        identity = raw.get('ImageID', '')
        if not DIGEST.fullmatch(identity):
            raise UnsafeFacts('UNKNOWN_CONTAINER_IMAGE')
        labels = raw.get('Labels') or {}
        owner = {'comic-diary': 'production', 'comic-diary-stage': 'staging'}.get(labels.get('com.docker.compose.project'))
        if owner and labels.get('com.docker.compose.service') == 'app':
            if (owner in current or raw.get('State') != 'running' or identity not in identities or
                    not str(raw.get('Status', '')).endswith('(healthy)')):
                raise UnsafeFacts('APP_CONTAINER_AMBIGUOUS_OR_STOPPED')
            current[owner] = identity
        containers.append({'id': raw.get('Id'), 'imageId': identity,
                           'running': raw.get('State') == 'running',
                           'mountSources': sorted({m['Source'] for m in raw.get('Mounts', []) if isinstance(m.get('Source'), str)}),
                           'operation': labels.get('io.dracoteka.operation')})
    return {'images': images, 'containers': containers, 'current': current}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


class PublicGitHub:
    """GitHub repository is PUBLIC; GHCR packages may remain private.

    At most sixteen GETs per audit. Only previously accepted immutable receipts
    may be cached; a failed refresh prevents deletion rather than inventing
    successful history. No token, ambient proxy or arbitrary URL is accepted.
    """
    def __init__(self, opener=None):
        self.opener = opener or urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        self.requests = 0
        self.remaining = None

    def get(self, path):
        allowed = re.fullmatch(re.escape(API_REPOSITORY) +
            r'/(?:deployments\?environment=(?:production|staging)&per_page=5|deployments/[1-9][0-9]*/statuses\?per_page=100)', path)
        if not allowed or self.requests >= 16 or (self.remaining is not None and self.remaining < 5):
            raise UnsafeFacts('GITHUB_REQUEST_BOUNDARY')
        request = urllib.request.Request(API_ORIGIN + path, headers={
            'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'Dracoteka-Retention-Audit/2'})
        self.requests += 1
        try:
            with self.opener.open(request, timeout=20) as response:
                body = response.read(2 * 1024 * 1024 + 1)
                if response.status != 200 or len(body) > 2 * 1024 * 1024:
                    raise UnsafeFacts('GITHUB_EVIDENCE_UNAVAILABLE')
                remaining = response.headers.get('X-RateLimit-Remaining')
                self.remaining = int(remaining) if remaining is not None else None
                return json.loads(body)
        except (urllib.error.URLError, OSError, ValueError):
            # Do not log exception URLs, transport headers or ambient settings.
            raise UnsafeFacts('GITHUB_EVIDENCE_UNAVAILABLE') from None

    def history(self, cached=None):
        cached = cached or {}
        by_deployment = dict(cached)
        result = {scope: [] for scope in REPOSITORIES}
        legacy = []
        for scope in REPOSITORIES:
            query = urllib.parse.urlencode({'environment': scope, 'per_page': 5})
            deployments = self.get(API_REPOSITORY + '/deployments?' + query)
            if not isinstance(deployments, list):
                raise UnsafeFacts('UNKNOWN_DEPLOYMENT_HISTORY')
            for item in deployments:
                identifier = item.get('id')
                if not isinstance(identifier, int) or isinstance(identifier, bool) or identifier <= 0:
                    raise UnsafeFacts('INVALID_DEPLOYMENT_ID')
                payload = item.get('payload')
                if (item.get('environment') != scope or not HEX.fullmatch(item.get('sha', ''))):
                    raise UnsafeFacts('INVALID_DEPLOYMENT_IDENTITY')
                if not isinstance(payload, dict) or payload.get('managedBy') != MANAGED:
                    legacy.append({'id': identifier, 'environment': scope, 'revision': item['sha'],
                                   'reason': 'LEGACY_DEPLOYMENT_WITHOUT_SCHEMA_AND_MANIFEST_RECEIPT'})
                    continue
                if (payload.get('revision') != item['sha'] or payload.get('source') != SOURCE or
                        payload.get('branch') != {'production': 'master', 'staging': 'staging'}[scope]):
                    raise UnsafeFacts('DEPLOYMENT_RECEIPT_MISMATCH')
                key = str(identifier)
                previous = by_deployment.get(key)
                if previous and previous.get('receipt') != payload:
                    raise UnsafeFacts('DEPLOYMENT_PAYLOAD_CHANGED')
                if not previous:
                    statuses = self.get(API_REPOSITORY + '/deployments/' + key + '/statuses?per_page=100')
                    if not isinstance(statuses, list) or not statuses:
                        raise UnsafeFacts('DEPLOYMENT_STATUS_UNCONFIRMED')
                    if statuses[0].get('state') not in ('success', 'inactive'):
                        # A pending, failed or errored deployment is not a
                        # rollback target, even if an older attempt passed.
                        continue
                    successes = [s for s in statuses if s.get('state') == 'success']
                    if not successes:
                        continue
                    by_deployment[key] = {'receipt': payload, 'successStatusId': successes[0].get('id')}
                result[scope].append(payload)
        # A small page contains both GitHub's automatic environment deployment
        # and our evidence record. Retain previously confirmed immutable
        # receipts so pagination cannot evict a protected rollback image.
        for item in by_deployment.values():
            payload = item.get('receipt', {})
            scope = payload.get('environment')
            if scope in result and payload not in result[scope]:
                result[scope].append(payload)
        return {'receipts': result, 'cache': by_deployment, 'legacyUnconfirmed': legacy,
                'apiRequests': self.requests, 'apiRemaining': self.remaining}
