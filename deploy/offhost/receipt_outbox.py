"""Prepare/retry signed receipts without inventing a delivery acknowledgement.

Transport is an injected, separately approved capability. This module changes
neither SSH configuration nor the existing read-only list/get exporter.
"""
import datetime as dt
from pathlib import Path
import re

from offsite_model import Refused, atomic_json, canonical, digest_bytes, small_json, stamp
from offsite_receipts import payload, validate_payload, receipt_time


def prepare(groups, copy_proofs, challenges, pc_verified_at, directory, signer):
    directory = Path(directory)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    by_id = {m['id']: m for m, _ in groups}
    cloud = {p['backupId']: p for p in copy_proofs}
    result = []
    for pending in challenges:
        backup = pending['backupId']
        location = pending['location']
        if backup not in by_id or location not in ('pc', 'cloud'):
            raise Refused('RECEIPT_SCOPE_NOT_VERIFIED')
        manifest_sha = digest_bytes(canonical(by_id[backup]))
        if pending['manifestSha256'] != manifest_sha:
            raise Refused('CHALLENGE_MANIFEST_DOES_NOT_MATCH_PC')
        if location == 'pc':
            verified_at = pc_verified_at
        else:
            proof = cloud.get(backup)
            if (not proof or proof.get('result') != 'VERIFIED'
                    or proof.get('verification') != 'FULL_DECRYPTED_DOWNLOAD_SIZE_AND_SHA256'
                    or proof.get('manifestSha256') != manifest_sha
                    or proof.get('storageId') != pending['storageId']):
                raise Refused('NO_MATCHING_FULL_CLOUD_VERIFICATION')
            verified_at = proof['verifiedAt']
        if not stamp(pending['issuedAt']) <= stamp(verified_at) <= stamp(pending['expiresAt']):
            # A cached cloud result from before a fresh challenge CANNOT be
            # relabelled as a verification performed after that challenge.
            raise Refused('NEW_CHALLENGE_REQUIRES_NEW_VERIFICATION')
        value = payload(backup, manifest_sha, location, pending['storageId'], verified_at, pending['nonce'])
        envelope = signer(value)
        if envelope.get('payload') != value or not isinstance(envelope.get('signature'), str):
            raise Refused('SIGNER_DID_NOT_BIND_EXPECTED_PAYLOAD')
        # Fixed backup/location name; only bounded public signed metadata.
        name = 'pending.' + location + '.json'
        if not re.fullmatch(r'pending\.(pc|cloud)\.json', name):
            raise Refused('INVALID_OUTBOX_ID')
        path = directory / name
        if path.exists():
            old = small_json(path, 16384)
            if old.get('delivery') == 'PENDING':
                raise Refused('RETRY_PENDING_RECEIPT_BEFORE_REPLACING')
        atomic_json(path, {'schemaVersion': 1, 'delivery': 'PENDING', 'envelope': envelope})
        result.append(path)
    return result


def deliver(path, transport, clock):
    record = small_json(path, 16384)
    if set(record) - {'schemaVersion', 'delivery', 'envelope', 'acknowledgement', 'lastAttemptAt'}:
        raise Refused('UNRECOGNIZED_OUTBOX_RECORD')
    envelope = record['envelope']
    value = envelope['payload']
    validate_payload(value)
    if record.get('delivery') == 'ACCEPTED':
        return record
    age = clock - stamp(receipt_time(value))
    if age < -dt.timedelta(minutes=5) or age > dt.timedelta(hours=36):
        record.update(delivery='STALE', lastAttemptAt=clock.isoformat())
        atomic_json(path, record)
        return record
    try:
        response = transport(envelope)
        if response == {'result': 'REJECTED', 'reason': 'FRESH_VERIFICATION_REQUIRED'}:
            record.update(delivery='REVERIFY_REQUIRED', lastAttemptAt=clock.isoformat())
            atomic_json(path, record)
            return record
        date_field='verifiedAt' if value['result']=='VERIFIED' else 'failedAt'
        if set(response)!={'result','backupId','location',date_field,'acceptedAt'}:
            raise Refused('RECEIPT_ACKNOWLEDGEMENT_MISMATCH')
        if (response.get('result') != 'ACCEPTED' or response.get('backupId') != value['backupId']
                or response.get('location') != value['location']
                or response.get('verifiedAt' if value['result']=='VERIFIED' else 'failedAt') != receipt_time(value)):
            raise Refused('RECEIPT_ACKNOWLEDGEMENT_MISMATCH')
        stamp(response['acceptedAt'])
        record.update(delivery='ACCEPTED', acknowledgement=response)
    except Exception:
        # Network loss may occur AFTER server acceptance. Keep the same signed
        # envelope for idempotent retry; never renew its verification timestamp.
        record['delivery'] = 'PENDING'
    record['lastAttemptAt'] = clock.isoformat()
    atomic_json(path, record)
    return record
