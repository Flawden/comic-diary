#!/usr/bin/env python3
"""Build the exact OFF-only host review bundle offline. Never contacts a VPS."""
import argparse
import difflib
import hashlib
import json
from pathlib import Path
import shutil
from install_receipts import TARGETS
from receipt_receiver import validate_policy


def sha(raw):return hashlib.sha256(raw).hexdigest()


def build(baseline,review,output):
    if output.exists():raise ValueError('NEW_REVIEW_DIRECTORY_REQUIRED')
    before=json.loads((baseline/'baseline.json').read_text(encoding='utf-8-sig'))
    absent=json.loads((baseline/'expected-absent.json').read_text(encoding='utf-8-sig'))
    unchanged=json.loads((review/'unchanged-channel.json').read_text(encoding='utf-8-sig'))
    if any(absent.values()):raise ValueError('UNEXPECTED_EXISTING_RESOURCE')
    policy=json.loads((review/'offsite-public.json').read_text(encoding='utf-8-sig'))
    line=(review/'offsite-allowed-signers').read_text(encoding='ascii')
    validate_policy(policy,line)
    if policy['signerSha256']!=unchanged['signerSha256'] or unchanged['restrictAndForcedCommandVerified'] is not True:raise ValueError('EXISTING_IDENTITY_PIN_MISMATCH')
    if policy['enabled'] is not False:raise ValueError('OFF_REQUIRED')
    output.mkdir(parents=True);files=[];diff=[]
    source=Path(__file__).absolute().parent
    for name,target in sorted(TARGETS.items()):
        if name in ('offsite-public.json','offsite-allowed-signers'):path=review/name
        elif name=='keeper.py':path=source.parent/'keeper'/name
        else:path=source/name
        raw=path.read_text(encoding='utf-8-sig').replace('\r\n','\n').encode()
        (output/name).write_bytes(raw)
        old=before.get(target)
        original=b'' if old is None else (baseline/'baseline'/target.strip('/').replace('/','__')).read_bytes()
        if old is not None and sha(original)!=old['sha256']:raise ValueError('BASELINE_BODY_CHANGED')
        mode=int(old['mode'],8) if old else (0o755 if name=='receipt-wrapper' else 0o440 if name=='receipt-sudoers' else 0o600 if name in ('offsite-public.json','offsite-allowed-signers') else 0o644)
        files.append({'source':name,'target':target,'sha256':sha(raw),'mode':mode,'beforeSha256':None if old is None else old['sha256'],'beforeMode':None if old is None else int(old['mode'],8)})
        diff+=list(difflib.unified_diff(original.decode().splitlines(True),raw.decode().splitlines(True),fromfile='before'+target,tofile='proposed'+target))
    value={'schemaVersion':1,'managedBy':'comic-diary-offsite-receipts-v1','files':files,
           'exporterSha256':before['/usr/local/lib/comic-diary-backup-pull/exporter.py']['sha256'],
           'stateExpectedAbsent':True,'unchanged':unchanged['unchanged']}
    encoded=(json.dumps(value,sort_keys=True,indent=2)+'\n').encode();(output/'bundle.json').write_bytes(encoded)
    (output/'HOST_DIFF.patch').write_text(''.join(diff),encoding='utf-8')
    (output/'install_receipts.py').write_bytes((source/'install_receipts.py').read_text(encoding='utf-8-sig').replace('\r\n','\n').encode())
    sums=''.join(sha(p.read_bytes())+'  '+p.name+'\n' for p in sorted(output.iterdir()) if p.is_file())
    (output/'SHA256SUMS.txt').write_text(sums,encoding='ascii')
    return {'status':'PREPARED_NOT_INSTALLED','targets':len(files),'bundlePlanSha256':sha(encoded),'directory':str(output)}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--baseline',required=True,type=Path);p.add_argument('--review-config',required=True,type=Path);p.add_argument('--output',required=True,type=Path);a=p.parse_args()
    print(json.dumps(build(a.baseline,a.review_config,a.output)))


if __name__=='__main__':main()
