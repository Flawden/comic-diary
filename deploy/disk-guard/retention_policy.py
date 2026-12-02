"""Pure retention policy: facts in, explicit fail-closed decisions out.

Docker engine IDs, registry manifest digests and OCI config digests are different
identities. Only engine IDs deduplicate local resources; receipts bind releases
to their manifest digest and verified schema fingerprint.
"""
import datetime as dt
import re

REPOSITORIES = {
    'production': 'ghcr.io/flawden/comic-diary',
    'staging': 'ghcr.io/flawden/comic-diary-stage',
}
PREVIOUS = {'production': 2, 'staging': 1}
SOURCE = 'https://github.com/Flawden/comic-diary'
MANAGED = 'comic-diary-retention-v2'
HEX = re.compile(r'[a-f0-9]{40}\Z')
DIGEST = re.compile(r'sha256:[a-f0-9]{64}\Z')
FINGERPRINT = re.compile(r'[a-f0-9]{64}\Z')


class UnsafeFacts(ValueError):
    """The caller must not substitute a broader or less conservative cleanup."""


def timestamp(value):
    if not isinstance(value, str):
        raise UnsafeFacts('INVALID_TIMESTAMP')
    parsed = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None:
        raise UnsafeFacts('TIMESTAMP_WITHOUT_TIMEZONE')
    return parsed


def repository(ref):
    if not isinstance(ref, str):
        raise UnsafeFacts('INVALID_REFERENCE')
    return ref.split('@', 1)[0].rsplit(':', 1)[0] if '@' not in ref else ref.split('@', 1)[0]


def validate_receipt(raw, environment, now):
    """Receipts are published only after CI's existing acceptance has succeeded."""
    if not isinstance(raw, dict) or raw.get('managedBy') != MANAGED:
        raise UnsafeFacts('UNKNOWN_RECEIPT')
    if environment not in REPOSITORIES or raw.get('environment') != environment:
        raise UnsafeFacts('WRONG_ENVIRONMENT')
    if raw.get('repository') != REPOSITORIES[environment] or raw.get('source') != SOURCE:
        raise UnsafeFacts('WRONG_REPOSITORY')
    if not HEX.fullmatch(raw.get('revision', '')):
        raise UnsafeFacts('INVALID_REVISION')
    for field in ('registryManifestDigest', 'platformManifestDigest', 'imageConfigDigest'):
        if not DIGEST.fullmatch(raw.get(field, '')):
            raise UnsafeFacts('INVALID_' + field.upper())
    if not FINGERPRINT.fullmatch(raw.get('schemaFingerprint', '')):
        raise UnsafeFacts('UNKNOWN_SCHEMA')
    if raw.get('platform') != 'linux/amd64' or raw.get('accepted') is not True:
        raise UnsafeFacts('UNACCEPTED_RELEASE')
    accepted = timestamp(raw.get('acceptedAt'))
    if accepted > now:
        raise UnsafeFacts('FUTURE_RECEIPT')
    return {**raw, '_acceptedAt': accepted}


def plan(images, containers, current, schemas, receipts, pins, now, scopes=None):
    """Protect all aliases and container references; select only proven history.

    Missing provenance, schema compatibility or rollback history blocks the
    entire environment. No timestamp-only fallback, no foreign-repository rmi.
    SharedSize is an estimate from Docker, not a promise of freed disk space.
    """
    scopes = tuple(scopes or REPOSITORIES)
    if any(scope not in REPOSITORIES for scope in scopes):
        raise UnsafeFacts('INVALID_SCOPE')
    by_id = {}
    for image in images:
        identity = image.get('id', '')
        if not DIGEST.fullmatch(identity) or identity in by_id:
            raise UnsafeFacts('AMBIGUOUS_IMAGE_IDENTITY')
        refs = sorted(set(image.get('refs', [])))
        if not refs or any(not isinstance(ref, str) or not ref for ref in refs):
            # Untagged, unidentified objects are never automatically adopted.
            refs = []
        by_id[identity] = {**image, 'refs': refs}
    used = set()
    for container in containers:
        identity = container.get('imageId', '')
        if not DIGEST.fullmatch(identity):
            raise UnsafeFacts('UNKNOWN_CONTAINER_IMAGE')
        used.add(identity)  # Includes stopped and initializing containers.
    if not isinstance(pins, list) or any(not isinstance(pin, str) for pin in pins):
        raise UnsafeFacts('INVALID_PINS')
    protected = {identity: set() for identity in by_id}
    for identity, image in by_id.items():
        if identity in used:
            protected[identity].add('CONTAINER_REFERENCE')
        if identity in pins or set(image['refs']).intersection(pins):
            protected[identity].add('EXPLICIT_PIN')
        refs = image['refs']
        if not refs or any(repository(ref) not in REPOSITORIES.values() for ref in refs):
            protected[identity].add('FOREIGN_OR_UNKNOWN_OWNERSHIP')
        if len({repository(ref) for ref in refs}) > 1:
            protected[identity].add('CROSS_REPOSITORY_ALIAS')
        if any(repository(ref) in REPOSITORIES.values() for ref in refs):
            labels = image.get('labels', {}) or {}
            if (labels.get('org.opencontainers.image.source') != SOURCE or
                    not HEX.fullmatch(labels.get('org.opencontainers.image.revision', ''))):
                protected[identity].add('LEGACY_IMAGE_REQUIRES_VERIFIED_ADOPTION')
        if any(ref.endswith(':master') or ref.endswith(':staging') for ref in refs):
            protected[identity].add('MOVING_BRANCH_PIN')
    result = {'schemaVersion': 2, 'environments': {}, 'resources': [], 'blocked': []}
    for scope in scopes:
        repo = REPOSITORIES[scope]
        owned = {identity for identity, image in by_id.items()
                 if any(repository(ref) == repo for ref in image['refs'])}
        warnings, matched = [], []
        active = current.get(scope)
        schema = schemas.get(scope)
        if active not in by_id:
            warnings.append('CURRENT_IMAGE_NOT_IDENTIFIED')
        else:
            protected[active].add('CURRENT_' + scope.upper())
        if not isinstance(schema, str) or not FINGERPRINT.fullmatch(schema):
            warnings.append('CURRENT_SCHEMA_UNCONFIRMED')
        for raw in receipts.get(scope, []):
            try:
                receipt = validate_receipt(raw, scope, now)
            except (UnsafeFacts, ValueError, TypeError):
                warnings.append('UNVERIFIED_HISTORY_ENTRY')
                continue
            manifest_ref = repo + '@' + receipt['registryManifestDigest']
            matches = [identity for identity in owned if manifest_ref in by_id[identity]['refs']]
            if len(matches) != 1:
                # Remote successes no longer present locally do not provide a
                # local rollback target. Their absence is not a deletion plan.
                continue
            identity = matches[0]
            labels = by_id[identity].get('labels', {}) or {}
            if (labels.get('org.opencontainers.image.revision') != receipt['revision'] or
                    labels.get('org.opencontainers.image.source') != SOURCE):
                warnings.append('LOCAL_PROVENANCE_MISMATCH')
                continue
            matched.append((identity, receipt))
        current_successes = [entry for entry in matched if entry[0] == active and
                             entry[1]['schemaFingerprint'] == schema]
        if not current_successes:
            warnings.append('CURRENT_SUCCESS_NOT_CONFIRMED')
        previous = []
        if current_successes:
            cutoff = max(entry[1]['_acceptedAt'] for entry in current_successes)
            for identity, receipt in sorted(matched, key=lambda x: x[1]['_acceptedAt'], reverse=True):
                if (identity == active or identity in previous or receipt['_acceptedAt'] >= cutoff or
                        receipt['schemaFingerprint'] != schema):
                    continue
                previous.append(identity)
                protected[identity].add('VERIFIED_ROLLBACK_' + scope.upper())
                if len(previous) == PREVIOUS[scope]:
                    break
        if len(previous) < PREVIOUS[scope]:
            warnings.append('INSUFFICIENT_SCHEMA_COMPATIBLE_ROLLBACKS')
        # Preserve the old extra guarantee: branch tags remain pinned; all
        # uncertain history is retained, never silently replaced by creation age.
        if warnings:
            for identity in owned:
                protected[identity].add('ENVIRONMENT_FAIL_CLOSED')
            result['blocked'].append(scope)
        result['environments'][scope] = {
            'repository': repo, 'currentImageId': active,
            'rollbackImageIds': previous, 'requiredPrevious': PREVIOUS[scope],
            'ownedUniqueImages': len(owned), 'warnings': sorted(set(warnings)),
        }
    for identity, image in sorted(by_id.items()):
        owners = [scope for scope in scopes if any(repository(ref) == REPOSITORIES[scope] for ref in image['refs'])]
        reasons = sorted(protected[identity])
        eligible = bool(owners) and not reasons
        nominal = image.get('sizeBytes')
        shared = image.get('sharedBytes')
        unique = max(0, nominal - shared) if (isinstance(nominal, int) and not isinstance(nominal, bool)
                 and isinstance(shared, int) and 0 <= shared <= nominal) else None
        result['resources'].append({
            'kind': 'docker-image', 'id': identity, 'owners': owners,
            'references': image['refs'], 'action': 'DELETE' if eligible else 'KEEP',
            'reasons': reasons or (['OUTSIDE_SELECTED_SCOPE'] if not owners else ['EXCESS_VERIFIED_ENVIRONMENT_HISTORY']),
            'nominalBytes': nominal, 'estimatedUniqueBytes': unique,
            'estimateNote': 'Shared layers and concurrent daemon activity can change actual freed space.',
        })
    result['candidateUniqueImages'] = sum(row['action'] == 'DELETE' for row in result['resources'])
    result['protectedUniqueImages'] = sum(row['action'] == 'KEEP' for row in result['resources'])
    return result
