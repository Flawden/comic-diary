#!/usr/bin/env python3
"""Attach provenance to NEW image exports; never delete or adopt old archives.

Run after docker image save under the producer's shared artifacts lease. An
accepted CI receipt and archive config bytes must agree. Metadata is KEEP by
default; expiry is a review date, never permission to delete the archive.
"""
import argparse
import datetime as dt
import hashlib
import json
from pathlib import Path, PurePosixPath
import tarfile

from retention_artifacts import file_hash, unlinked
from retention_policy import validate_receipt, DIGEST, UnsafeFacts


def metadata(archive, receipt, engine_id, reason, expires, now):
    validate_receipt(receipt, receipt.get('environment'), now)
    if not DIGEST.fullmatch(engine_id) or not reason.strip() or len(reason) > 500 or expires <= now:
        raise UnsafeFacts('INVALID_EXPORT_METADATA')
    archive = unlinked(archive)
    with tarfile.open(archive, 'r:*') as saved:
        members = saved.getmembers()
        names = {}
        for member in members:
            path = PurePosixPath(member.name)
            if path.is_absolute() or '..' in path.parts or member.name in names or not (member.isfile() or member.isdir()):
                raise UnsafeFacts('UNSAFE_IMAGE_EXPORT')
            names[member.name] = member
        manifest = names.get('manifest.json')
        if manifest is None or manifest.size > 1024 * 1024:
            raise UnsafeFacts('EXPORT_MANIFEST_UNAVAILABLE')
        manifest = json.load(saved.extractfile(manifest))
        if not isinstance(manifest, list) or len(manifest) != 1:
            raise UnsafeFacts('AMBIGUOUS_IMAGE_EXPORT')
        descriptor = names.get(manifest[0].get('Config'))
        if descriptor is None or descriptor.size > 16 * 1024 * 1024:
            raise UnsafeFacts('EXPORT_CONFIG_UNAVAILABLE')
        config_bytes = saved.extractfile(descriptor).read()
        digest = 'sha256:' + hashlib.sha256(config_bytes).hexdigest()
        if digest != receipt['imageConfigDigest']:
            raise UnsafeFacts('EXPORTED_CONFIG_DIGEST_MISMATCH')
        config = json.loads(config_bytes)
        labels = config.get('config', {}).get('Labels', {})
        if (labels.get('org.opencontainers.image.revision') != receipt['revision'] or
                labels.get('org.opencontainers.image.source') != receipt['source'] or
                config.get('os') != 'linux' or config.get('architecture') != 'amd64'):
            raise UnsafeFacts('EXPORTED_IMAGE_PROVENANCE_MISMATCH')
    return {key: receipt[key] for key in ('revision', 'repository', 'registryManifestDigest',
            'platformManifestDigest', 'imageConfigDigest', 'platform', 'source')} | {
        'localEngineImageId': engine_id, 'tag': receipt['repository'] + ':' + receipt['revision'],
        'archiveSha256': file_hash(archive), 'archiveBytes': archive.stat().st_size,
        'createdAt': now.isoformat(), 'reason': reason, 'expiresAt': expires.isoformat(),
        'keep': True, 'cleanupMethod': 'manual-review-only; historical exports never auto-deleted'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', type=Path, required=True)
    parser.add_argument('--receipt', type=Path, required=True)
    parser.add_argument('--local-engine-id', required=True)
    parser.add_argument('--reason', required=True)
    parser.add_argument('--review-days', type=int, default=30)
    args = parser.parse_args()
    if not 1 <= args.review_days <= 365:
        raise UnsafeFacts('INVALID_EXPORT_REVIEW_TTL')
    now = dt.datetime.now(dt.timezone.utc)
    value = metadata(args.archive, json.loads(args.receipt.read_text()), args.local_engine_id,
                     args.reason, now + dt.timedelta(days=args.review_days), now)
    # Exclusive creation prevents silently replacing metadata for an old export.
    output = Path(str(args.archive) + '.metadata.json')
    with output.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, indent=2)
    print('EXPORT_METADATA=PASS; KEEP=true; ARCHIVE_NOT_MODIFIED')


if __name__ == '__main__':
    try:
        main()
    except Exception:
        raise SystemExit('EXPORT_METADATA=FAIL; no archive removed')
