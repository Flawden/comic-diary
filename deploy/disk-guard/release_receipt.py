#!/usr/bin/env python3
"""CI's public, non-secret image/schema evidence; accepted only after real smoke.

Uses the existing transient job token for GitHub deployment metadata. GHCR login
is already performed by publish; no long-lived credential is created on lab.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.request
from retention_policy import MANAGED, REPOSITORIES, SOURCE, HEX, DIGEST, UnsafeFacts, validate_receipt


def schema_fingerprint(root=Path('drizzle')):
    journal = json.loads((root / 'meta/_journal.json').read_text(encoding='utf-8'))
    entries = journal.get('entries')
    if not isinstance(entries, list) or not entries:
        raise UnsafeFacts('INVALID_MIGRATION_HISTORY')
    hashes = []
    for index, entry in enumerate(entries):
        tag = entry.get('tag', '')
        if entry.get('idx') != index or not re.fullmatch(r'[0-9]{4}_[a-z0-9_]+', tag):
            raise UnsafeFacts('INVALID_MIGRATION_IDENTITY')
        path = root / (tag + '.sql')
        if path.is_symlink() or not path.is_file():
            raise UnsafeFacts('MISSING_MIGRATION')
        hashes.append(hashlib.sha256(path.read_bytes()).hexdigest())
    return hashlib.sha256(json.dumps(hashes, separators=(',', ':')).encode()).hexdigest()


def manifest_identity(raw, registry_digest, fetch_child=None):
    if not DIGEST.fullmatch(registry_digest):
        raise UnsafeFacts('INVALID_REGISTRY_MANIFEST_DIGEST')
    if isinstance(raw, (bytes, str)):
        raw = json.loads(raw)
    platform_digest = registry_digest
    if 'manifests' in raw:
        candidates = [m for m in raw['manifests'] if m.get('platform', {}).get('os') == 'linux'
                      and m.get('platform', {}).get('architecture') == 'amd64'
                      and not m.get('platform', {}).get('variant')]
        if len(candidates) != 1 or fetch_child is None or not DIGEST.fullmatch(candidates[0].get('digest', '')):
            raise UnsafeFacts('AMBIGUOUS_IMAGE_PLATFORM')
        platform_digest = candidates[0]['digest']
        raw = json.loads(fetch_child(platform_digest))
    if raw.get('schemaVersion') != 2 or not DIGEST.fullmatch(raw.get('config', {}).get('digest', '')):
        raise UnsafeFacts('INVALID_PLATFORM_MANIFEST')
    if raw.get('mediaType') not in ('application/vnd.oci.image.manifest.v1+json',
                                   'application/vnd.docker.distribution.manifest.v2+json'):
        raise UnsafeFacts('UNSUPPORTED_IMAGE_MANIFEST')
    return {'registryManifestDigest': registry_digest, 'platformManifestDigest': platform_digest,
            'imageConfigDigest': raw['config']['digest'], 'platform': 'linux/amd64'}


def prepare(repository, revision, digest, manifest_reader, schema_root=Path('drizzle')):
    if repository not in REPOSITORIES.values() or not HEX.fullmatch(revision):
        raise UnsafeFacts('INVALID_RELEASE_IDENTITY')
    identity = manifest_identity(manifest_reader(digest), digest, manifest_reader)
    return {'managedBy': MANAGED, 'source': SOURCE, 'revision': revision, 'repository': repository,
            'schemaFingerprint': schema_fingerprint(schema_root), 'accepted': False, **identity}


def accept(prepared, environment, revision, now, schema_root=Path('drizzle')):
    if (environment not in REPOSITORIES or prepared.get('repository') != REPOSITORIES[environment] or
            prepared.get('revision') != revision or prepared.get('accepted') is not False or
            prepared.get('schemaFingerprint') != schema_fingerprint(schema_root)):
        raise UnsafeFacts('PREPARED_RELEASE_CHANGED')
    result = {**prepared, 'environment': environment, 'branch': {'production': 'master', 'staging': 'staging'}[environment],
              'accepted': True, 'acceptedAt': now.isoformat()}
    validate_receipt(result, environment, now)
    return result


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def publish(receipt, token, post=None):
    validate_receipt(receipt, receipt.get('environment'), dt.datetime.now(dt.timezone.utc))
    if not isinstance(token, str) or not token or '\n' in token or '\r' in token:
        raise UnsafeFacts('MISSING_TRANSIENT_CI_TOKEN')
    if post is None:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        def post(path, value):
            request = urllib.request.Request('https://api.github.com/repos/Flawden/comic-diary/' + path,
                data=json.dumps(value).encode(), headers={'Authorization': 'Bearer ' + token,
                    'Accept': 'application/vnd.github+json', 'Content-Type': 'application/json',
                    'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Dracoteka-Retention-CI/2'})
            with opener.open(request, timeout=30) as response:
                body = response.read(1024 * 1024 + 1)
                if response.status != 201 or len(body) > 1024 * 1024:
                    raise UnsafeFacts('RECEIPT_PUBLISH_FAILED')
                return json.loads(body)
    deployment = post('deployments', {'ref': receipt['revision'], 'environment': receipt['environment'],
        'auto_merge': False, 'required_contexts': [], 'payload': receipt,
        'description': 'Verified image and schema retention receipt', 'production_environment': receipt['environment'] == 'production'})
    identifier = deployment.get('id')
    if not isinstance(identifier, int) or isinstance(identifier, bool) or identifier <= 0 or deployment.get('sha') != receipt['revision']:
        raise UnsafeFacts('DEPLOYMENT_IDENTITY_REFUSED')
    post('deployments/' + str(identifier) + '/statuses', {'state': 'success', 'environment': receipt['environment'],
         'auto_inactive': False, 'description': 'Existing deployment and HTTPS acceptance passed'})
    return identifier


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    build = commands.add_parser('prepare')
    build.add_argument('--repository', required=True)
    build.add_argument('--revision', required=True)
    build.add_argument('--digest', required=True)
    build.add_argument('--github-output', required=True)
    accepted = commands.add_parser('accept')
    accepted.add_argument('--environment', choices=REPOSITORIES, required=True)
    accepted.add_argument('--revision', required=True)
    args = parser.parse_args()
    try:
        if args.command == 'prepare':
            def read_manifest(digest):
                if not DIGEST.fullmatch(digest):
                    raise UnsafeFacts('INVALID_MANIFEST_REFERENCE')
                result = subprocess.run(['docker', 'buildx', 'imagetools', 'inspect', args.repository + '@' + digest, '--raw'],
                    capture_output=True, check=False, timeout=60)
                if result.returncode or len(result.stdout) > 2 * 1024 * 1024:
                    raise UnsafeFacts('MANIFEST_READ_FAILED')
                return result.stdout
            receipt = prepare(args.repository, args.revision, args.digest, read_manifest)
            with Path(args.github_output).open('a', encoding='utf-8') as output:
                output.write('retention_receipt=' + json.dumps(receipt, separators=(',', ':')) + '\n')
            print('RETENTION_RECEIPT=PREPARED; MANIFEST_AND_CONFIG_DIGESTS_DISTINCT_FIELDS')
        else:
            receipt = accept(json.loads(os.environ['RETENTION_PREPARED_RECEIPT']), args.environment, args.revision,
                             dt.datetime.now(dt.timezone.utc))
            identifier = publish(receipt, os.environ.get('GH_TOKEN'))
            print('RETENTION_RECEIPT=ACCEPTED; DEPLOYMENT_ID=' + str(identifier))
        return 0
    except Exception:
        # HTTP exceptions may contain credentials. Never print their body/URL.
        print('RETENTION_RECEIPT=FAIL; DETAILS_SUPPRESSED')
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
