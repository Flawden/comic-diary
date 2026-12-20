"""Explicit G3 receipt contract; never accept V1 or fabricated installed hashes."""
import argparse,hashlib,json,re
from pathlib import Path


def validate(value,sha,digest,source=None):
    source=source or Path(__file__).parent
    if not re.fullmatch('[a-f0-9]{40}',sha or '') or not re.fullmatch('sha256:[a-f0-9]{64}',digest or ''):
        raise ValueError('INVALID_RELEASE_IDENTITY')
    if (value.get('contract')!='DRACOTEKA_G3_STAGE_V1' or value.get('status')!='PASS'
            or value.get('scope')!='staging' or value.get('sha')!=sha or value.get('digest')!=digest):
        raise ValueError('STAGE_IDENTITY_OR_CONTRACT_MISMATCH')
    for flag in ['mailDisabled','historicalHashesMatch','privateIngress','secureLoginAndAuthenticatedPages','basicAuthIngress','releaseHold']:
        if value.get(flag) is not True:raise ValueError('INCOMPLETE_STAGE_ACCEPTANCE')
    if any(value.get(flag) is not False for flag in ['migrationsExecuted','seedExecuted','publicCutoverApproved','legacyCIReceiptCompatible']):
        raise ValueError('MIGRATION_SCOPE_MISMATCH')
    paths={'compose.yml':source/'compose.yml','nginx.conf':source/'nginx.conf',
           'bin/manager.py':source/'manager.py','bin/ssh_entry.py':source/'ssh_entry.py',
           'bin/verify_image_archive.py':source.parent/'independent-recovery/verify_image_archive.py',
           'bin/image_delivery.py':source/'image_delivery.py'}
    # Installed host bytes MUST be LF. Windows source checkouts may use CRLF;
    # compute the canonical Git/Linux source expectation, never normalize receipt hashes.
    if value.get('hostConfigHashes')!={n:hashlib.sha256(p.read_bytes().replace(b'\r\n',b'\n')).hexdigest() for n,p in paths.items()}:
        raise ValueError('INSTALLED_STAGE_HOST_CONTRACT_MISMATCH')


def validate_receipt(value,sha,digest=None,source=None):
    # Promotion historically supplies only the SHA; the trusted host separately
    # verifies its approved digest and baked SHA. Deploy supplies BOTH identities.
    validate(value,sha,digest or value.get('digest'),source)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--file',required=True);p.add_argument('--sha',required=True);p.add_argument('--digest',required=True);a=p.parse_args()
    validate(json.loads(Path(a.file).read_text()),a.sha,a.digest);print('G3_STAGE_RECEIPT_PASS')
