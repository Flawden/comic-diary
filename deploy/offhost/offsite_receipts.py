"""Signed public attestation model; no encryption keys or Drive tokens on VPS.

A trusted PC attests a performed verification. This is not a cryptographic proof
against compromise of that PC; freshness is bounded and explicitly reported.
No SSH capability or listener is installed/changed by importing this module.
"""
import datetime as dt
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import tempfile

from offsite_model import BACKUP, HEX, Refused, canonical, digest_bytes, stamp

NAMESPACE = 'comic-diary-offsite-v1'
MAX_AGE = dt.timedelta(hours=36)
MAX_FUTURE = dt.timedelta(minutes=5)
FIELDS = {'schemaVersion', 'backupId', 'manifestSha256', 'result', 'location',
          'storageId', 'verifiedAt', 'verificationId', 'challenge', 'verification'}


def payload(backup_id, manifest_sha, location, storage, verified_at, challenge):
    value = {'schemaVersion': 1, 'backupId': backup_id, 'manifestSha256': manifest_sha,
             'result': 'VERIFIED', 'location': location, 'storageId': storage,
             'verifiedAt': verified_at, 'verificationId': secrets.token_hex(16),
             'challenge': challenge,
             'verification': 'LOCAL_SIZE_SHA256' if location == 'pc' else 'FULL_DECRYPTED_DOWNLOAD_SIZE_AND_SHA256'}
    validate_payload(value)
    return value


def receipt_time(value):
    return value['verifiedAt'] if value['result'] == 'VERIFIED' else value['failedAt']


def failed_payload(backup_id, manifest_sha, location, storage, failed_at, nonce):
    value = payload(backup_id,manifest_sha,location,storage,failed_at,nonce)
    value['result']='FAILED';value['failedAt']=value.pop('verifiedAt')
    value['verification']='FAILED_VERIFICATION_ATTEMPT'
    validate_payload(value)
    return value


def validate_payload(value):
    fields = FIELDS if isinstance(value,dict) and value.get('result') == 'VERIFIED' else (FIELDS-{'verifiedAt'})|{'failedAt'}
    if (not isinstance(value, dict) or set(value) != fields
            or type(value.get('schemaVersion')) is not int or value['schemaVersion'] != 1):
        raise Refused('INVALID_RECEIPT_SCHEMA')
    if any(not isinstance(value[k], str) for k in fields - {'schemaVersion'}):
        raise Refused('INVALID_RECEIPT_SCHEMA')
    if not BACKUP.fullmatch(value.get('backupId', '')) or not HEX.fullmatch(value.get('manifestSha256', '')):
        raise Refused('INVALID_RECEIPT_BACKUP')
    if value.get('result') not in ('VERIFIED','FAILED') or value.get('location') not in ('pc', 'cloud'):
        raise Refused('INVALID_RECEIPT_RESULT')
    expected = 'LOCAL_SIZE_SHA256' if value['location'] == 'pc' else 'FULL_DECRYPTED_DOWNLOAD_SIZE_AND_SHA256'
    if value['result'] == 'FAILED': expected='FAILED_VERIFICATION_ATTEMPT'
    storage_pattern = r'pc-[a-f0-9]{16}' if value['location'] == 'pc' else r'gdrive-[a-f0-9]{16}'
    if value.get('verification') != expected or not re.fullmatch(storage_pattern, value.get('storageId', '')):
        raise Refused('INVALID_RECEIPT_LOCATION')
    if not all(re.fullmatch(r'[a-f0-9]{32}', value.get(k, '')) for k in ('verificationId', 'challenge')):
        raise Refused('INVALID_RECEIPT_NONCE')
    event=receipt_time(value)
    if len(event)>40 or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})',event):
        raise Refused('INVALID_RECEIPT_TIME')
    stamp(event)


def sign(value, key_path, ssh_keygen='ssh-keygen'):
    """Existing dedicated PC signing identity; never read/print key bytes."""
    validate_payload(value)
    try:
        result = subprocess.run([ssh_keygen, '-Y', 'sign', '-n', NAMESPACE, '-f', str(key_path)],
                                input=canonical(value), stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        raise Refused('RECEIPT_SIGNING_UNAVAILABLE') from None
    if result.returncode or not 1 <= len(result.stdout) <= 8192:
        raise Refused('RECEIPT_SIGNING_FAILED')
    # Windows OpenSSH emits CRLF armor; Linux OpenSSH requires LF framing.
    # This changes only the public text wrapper, not signed bytes or the key.
    signature = result.stdout.decode('ascii').replace('\r\n', '\n')
    if not signature.startswith('-----BEGIN SSH SIGNATURE-----'):
        raise Refused('INVALID_SIGNER_OUTPUT')
    return {'payload': value, 'signature': signature}


def verify_signature(envelope, allowed_signers, ssh_keygen='/usr/bin/ssh-keygen'):
    if not isinstance(envelope, dict) or set(envelope) != {'payload', 'signature'}:
        raise Refused('INVALID_SIGNED_ENVELOPE')
    validate_payload(envelope['payload'])
    signature = envelope['signature']
    if not isinstance(signature, str) or not 1 <= len(signature) <= 8192 or not signature.startswith('-----BEGIN SSH SIGNATURE-----'):
        raise Refused('INVALID_SIGNATURE')
    try:
        signature.encode('ascii')
    except UnicodeError:
        raise Refused('INVALID_SIGNATURE') from None
    # Linux receiver uses anonymous memory: a kill/reboot cannot leave signature
    # temporary files on disk. Windows signing tests retain bounded mkstemp.
    if hasattr(os, 'memfd_create'):
        descriptor = os.memfd_create('comic-receipt-signature', os.MFD_CLOEXEC)
        try:
            os.write(descriptor, signature.encode('ascii'))
            os.lseek(descriptor, 0, os.SEEK_SET)
            result = subprocess.run([ssh_keygen, '-Y', 'verify', '-n', NAMESPACE,
                '-I', 'comic-diary-backup-pc', '-f', str(allowed_signers),
                '-s', '/proc/self/fd/'+str(descriptor)], pass_fds=(descriptor,),
                input=canonical(envelope['payload']), stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, timeout=5)
            if result.returncode:
                raise Refused('RECEIPT_SIGNATURE_REJECTED')
            return envelope['payload']
        except (OSError, subprocess.TimeoutExpired):
            raise Refused('RECEIPT_VERIFIER_UNAVAILABLE') from None
        finally:
            os.close(descriptor)
    # Signature is public. mkstemp restricts it; it never contains keys/tokens.
    descriptor, name = tempfile.mkstemp(prefix='comic-offsite-signature-')
    try:
        with os.fdopen(descriptor, 'w', encoding='ascii') as stream:
            stream.write(signature)
        try:
            result = subprocess.run([ssh_keygen, '-Y', 'verify', '-n', NAMESPACE,
                                     '-I', 'comic-diary-backup-pc', '-f', str(allowed_signers),
                                     '-s', name], input=canonical(envelope['payload']),
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        except (OSError, subprocess.TimeoutExpired):
            raise Refused('RECEIPT_VERIFIER_UNAVAILABLE') from None
        if result.returncode:
            raise Refused('RECEIPT_SIGNATURE_REJECTED')
    finally:
        os.unlink(name)
    return envelope['payload']


def challenge(backup_id, manifest_sha, location, storage, clock):
    if not BACKUP.fullmatch(backup_id) or not HEX.fullmatch(manifest_sha) or location not in ('pc', 'cloud'):
        raise Refused('INVALID_CHALLENGE_REQUEST')
    # Values are public one-use freshness nonces, not authentication secrets.
    return {'backupId': backup_id, 'manifestSha256': manifest_sha, 'location': location,
            'storageId': storage, 'nonce': secrets.token_hex(16),
            'issuedAt': clock.isoformat(), 'expiresAt': (clock + dt.timedelta(hours=2)).isoformat()}


def accept(envelope, expected_manifest_sha, pending, previous, clock,
           signature_verifier):
    """Pure acceptance; caller must hold a lock and atomically persist result.

    A byte-identical replay is idempotent and NEVER renews acceptedAt/verifiedAt.
    Lost successful responses can therefore be retried without false freshness.
    """
    value = signature_verifier(envelope)
    validate_payload(value)
    if value['manifestSha256'] != expected_manifest_sha:
        raise Refused('RECEIPT_DOES_NOT_MATCH_SERVER_MANIFEST')
    fingerprint = digest_bytes(canonical(envelope))
    if previous and previous.get('envelopeSha256') == fingerprint:
        return previous
    if not pending or pending.get('nonce') != value['challenge']:
        raise Refused('CHALLENGE_MISSING_USED_OR_WRONG')
    for field in ('backupId', 'manifestSha256', 'location', 'storageId'):
        if value[field] != pending.get(field):
            raise Refused('CHALLENGE_SCOPE_MISMATCH')
    issued, expiry, verified = map(stamp, (pending['issuedAt'], pending['expiresAt'], receipt_time(value)))
    if not issued <= clock <= expiry or verified < issued or verified > clock + MAX_FUTURE:
        raise Refused('CHALLENGE_OR_VERIFICATION_EXPIRED')
    if clock - verified > MAX_AGE:
        raise Refused('STALE_VERIFICATION')
    if previous and verified <= stamp(receipt_time(previous['payload'])):
        raise Refused('OUT_OF_ORDER_RECEIPT')
    return {'schemaVersion': 1, 'envelopeSha256': fingerprint, 'payload': value, 'envelope': envelope,
            'acceptedAt': clock.isoformat(), 'authenticity': 'PINNED_PC_SSH_SIGNATURE',
            'trustBoundary': 'Trusted PC performed verification; server has no cloud secret'}


def status(record, backup_id, manifest_sha, clock, signature_check=None):
    if not record:
        return {'status': 'UNKNOWN', 'reason': 'NO_AUTHENTICATED_COPY_RECEIPT'}
    try:
        value = record['payload']
        validate_payload(value)
        if signature_check is not None:
            signature_check(record)
        if value['backupId'] != backup_id or value['manifestSha256'] != manifest_sha:
            return {'status': 'UNKNOWN', 'reason': 'RECEIPT_FOR_DIFFERENT_BACKUP'}
        age = clock - stamp(receipt_time(value))
        if age < -MAX_FUTURE:
            return {'status': 'FAILED', 'reason': 'FUTURE_VERIFICATION'}
        if value['result'] == 'FAILED':
            return {'status':'STALE' if age > MAX_AGE else 'FAILED',
                    'failedAt':value['failedAt'],'backupId':value['backupId'],
                    'reason':'AUTHENTICATED_VERIFICATION_FAILED'}
        return {'status': 'STALE' if age > MAX_AGE else 'VERIFIED',
                'verifiedAt': value['verifiedAt'], 'backupId':value['backupId'], 'location': value['location'],
                'storageId': value['storageId'], 'manifestSha256': manifest_sha,
                'verification': value['verification']}
    except Exception:
        return {'status': 'FAILED', 'reason': 'INVALID_COPY_RECEIPT'}
