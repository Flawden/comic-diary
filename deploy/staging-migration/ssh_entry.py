"""Forced staging-only entry. No shell, paths, environment or Docker passthrough."""
import os
import re
import sys


def parse(command):
    if not re.fullmatch(r'(probe(?: [a-f0-9]{40})?|deploy [a-f0-9]{40} sha256:[a-f0-9]{64})',command):
        raise ValueError('COMMAND_REFUSED')
    return command.split(' ')


if __name__=='__main__':
    try:
        args=parse(os.environ.get('SSH_ORIGINAL_COMMAND',''))
        os.execv('/usr/bin/sudo',['sudo','-n','/usr/bin/python3','/opt/dracoteka-staging/bin/manager.py',*args])
    except Exception:
        print('G3_STAGE_COMMAND_REFUSED',file=sys.stderr);raise SystemExit(1)
