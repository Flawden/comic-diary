#!/usr/bin/env python3
"""Forced-command user shim. No shell, arbitrary paths, or production operation."""
import os,re,sys
value=os.environ.get('SSH_ORIGINAL_COMMAND','')
if not re.fullmatch(r'(probe(?: [a-f0-9]{40})?|deploy [a-f0-9]{40} sha256:[a-f0-9]{64})',value):
    print('STAGING_COMMAND_REFUSED',file=sys.stderr);sys.exit(1)
os.execv('/usr/bin/sudo',['sudo','-n','/usr/bin/python3','/opt/comic-diary-staging/bin/manager.py',*value.split(' ')])
