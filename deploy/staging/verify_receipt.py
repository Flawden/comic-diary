#!/usr/bin/env python3
"""A stage receipt must describe the exact installed host configuration too."""
import argparse,hashlib,json,pathlib
FILES=('compose.yml','nginx.conf','seed.cjs','manager.py','ssh_entry.py','install.py')
def validate_receipt(value,sha,digest=None,source=None):
    source=source or pathlib.Path(__file__).parent
    if value.get('status')!='PASS' or value.get('sha')!=sha or (digest and value.get('digest')!=digest): raise ValueError('Stage receipt identity mismatch')
    for flag in ('mailDisabled','historicalHashesMatch','privateIngress','secureLoginAndAuthenticatedPages','basicAuthIngress'):
        if value.get(flag) is not True: raise ValueError('Incomplete staging acceptance')
    expected={name:hashlib.sha256((source/name).read_bytes()).hexdigest() for name in FILES}
    if value.get('hostConfigHashes')!=expected: raise ValueError('Installed stage host files differ from tested sources; operator installation required')
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--file',required=True);p.add_argument('--sha',required=True);p.add_argument('--digest',required=True);args=p.parse_args()
    validate_receipt(json.loads(pathlib.Path(args.file).read_text()),args.sha,args.digest);print('STAGE_RECEIPT=PASS; EXACT_IMAGE_AND_HOST_CONFIG')
