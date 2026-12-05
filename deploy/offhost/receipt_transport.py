#!/usr/bin/python3
"""Fixed stdin JSON receipt endpoint. No arguments, listener, shell or paths."""
import datetime as dt
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys
import time

PROGRAM = Path('/usr/local/lib/comic-diary-backup-pull')
MAX_INPUT = 16384
DEADLINE = 10
REQUESTS_PER_MINUTE = 20


class ProtocolError(ValueError):
    pass


def trusted_program():
    if os.geteuid() != 0 or len(sys.argv) != 1 or Path(__file__).absolute().parent != PROGRAM:
        raise ProtocolError('FIXED_ROOT_ENTRY_REQUIRED')
    for path in (PROGRAM, *PROGRAM.parents):
        info = path.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ProtocolError('UNTRUSTED_PROGRAM')
    for name in ('receipt_transport.py','receipt_receiver.py','offsite_receipts.py','offsite_model.py','exporter.py'):
        info = (PROGRAM/name).lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_nlink != 1 or info.st_mode & 0o022:
            raise ProtocolError('UNTRUSTED_PROGRAM')
    sys.path.insert(0, str(PROGRAM))


def request(raw):
    from receipt_receiver import read_signed
    import io
    value = read_signed(io.BytesIO(raw))
    if (not isinstance(value, dict) or type(value.get('schemaVersion')) is not int
            or value['schemaVersion'] != 1 or value.get('action') not in ('challenge','accept','status',
                'rotation-candidate','history-challenge','history-accept','rotation-apply','rotation-dry-run')):
        raise ProtocolError('INVALID_REQUEST')
    action = value['action']
    fields = {'schemaVersion','action','envelope'} if action in ('accept','history-accept') else {'schemaVersion','action','backupId'}
    if action=='rotation-candidate': fields={'schemaVersion','action'}
    if action in ('challenge','history-challenge'): fields |= {'location','storageId'}
    if set(value) != fields: raise ProtocolError('INVALID_REQUEST')
    if action not in ('accept','history-accept','rotation-candidate'):
        if not isinstance(value['backupId'], str) or not re.fullmatch(r'backup-\d{8}T\d{6}Z-[a-f0-9]{8}', value['backupId']):
            raise ProtocolError('INVALID_REQUEST')
    if action in ('challenge','history-challenge'):
        location = value['location']; storage = value['storageId']
        if location not in ('pc','cloud') or not isinstance(storage, str): raise ProtocolError('INVALID_REQUEST')
        pattern = r'pc-[a-f0-9]{16}' if location == 'pc' else r'gdrive-[a-f0-9]{16}'
        if not re.fullmatch(pattern, storage): raise ProtocolError('INVALID_REQUEST')
    return value


def admit(root, clock):
    """One fixed global window, persisted across process restarts; no IP labels."""
    from receipt_receiver import private_root_file, atomic_state
    from offsite_model import small_json
    path = root/'rate.json'; current = int(clock.timestamp()); window = current//60
    state = None
    if path.exists():
        private_root_file(path)
        state = small_json(path,4096)
        if (set(state) != {'window','count','lastAt'} or
                any(type(state[k]) is not int for k in state) or state['count'] < 0 or state['count'] > REQUESTS_PER_MINUTE):
            raise ProtocolError('INVALID_RATE_STATE')
        if current < state['lastAt']: return False
        if state['window'] == window and state['count'] >= REQUESTS_PER_MINUTE: return False
    count = state['count']+1 if state and state['window'] == window else 1
    atomic_state(path, {'window':window,'count':count,'lastAt':current})
    return True


def audit(root, code, clock):
    from receipt_receiver import private_root_file, atomic_state
    from offsite_model import small_json
    allowed = {'OK','DENIED','FAILED'}
    if code not in allowed: raise ProtocolError('INVALID_AUDIT_ENUM')
    path=root/'audit.json'; events=[]
    if path.exists():
        private_root_file(path)
        existing=small_json(path,16384)
        if set(existing) != {'events'} or not isinstance(existing['events'],list) or len(existing['events'])>64:
            raise ProtocolError('INVALID_AUDIT_STATE')
        events=existing['events']
        if any(set(e)!={'at','result'} or type(e['at']) is not int or e['result'] not in allowed for e in events):
            raise ProtocolError('INVALID_AUDIT_STATE')
    events=(events+[{'at':int(clock.timestamp()),'result':code}])[-64:]
    atomic_state(path,{'events':events})


def dispatch(value, receiver, clock):
    action=value['action']
    if action=='rotation-candidate': return receiver.rotation().candidate()
    if action=='history-challenge':
        history=receiver.historical(value['backupId'])
        return {'result':'CHALLENGE','challenge':history.issue(value['backupId'],value['location'],value['storageId'],clock)}
    if action=='history-accept':
        signed=receiver.verifier(value['envelope'])
        return receiver.historical(signed['backupId']).receive(value['envelope'],clock)
    if action in ('rotation-apply','rotation-dry-run'):
        engine=receiver.rotation()
        if engine.candidate().get('result')=='OFF': return {'result':'OFF'}
        # Only the new, policy-gated operation receives a bounded hashing budget.
        # Existing latest receipt actions retain their original CPU/deadline.
        import resource
        resource.setrlimit(resource.RLIMIT_CPU,(12,16))
        signal.alarm(30)
        result=engine.run(dry_run=action=='rotation-dry-run',only_id=value['backupId'])
        return {'result':{'REMOVED':'ROTATION_REMOVED','DRY_RUN':'ROTATION_DRY_RUN'}.get(result['status'],'ROTATION_HOLD'),'rotation':result}
    if action == 'challenge':
        return {'result':'CHALLENGE','challenge':receiver.issue(value['backupId'],value['location'],value['storageId'],clock)}
    if action == 'accept': return receiver.receive(value['envelope'],clock)
    return {'result':'STATUS','backupId':value['backupId'],'copies':receiver.copies(value['backupId'],clock)}


def failure(error):
    # Never echo exception text, user-supplied values, paths or signature data.
    code=error.args[0] if error.args and isinstance(error.args[0],str) else None
    if isinstance(error, BlockingIOError):return {'result':'BUSY','reason':'RECEIVER_BUSY'}
    if code == 'RECEIPTS_NOT_ACTIVATED':return {'result':'OFF','reason':'RECEIPTS_NOT_ACTIVATED'}
    if code == 'RECEIPT_CHALLENGE_COOLDOWN':return {'result':'BUSY','reason':'CHALLENGE_COOLDOWN'}
    if code in {'CHALLENGE_MISSING_USED_OR_WRONG','CHALLENGE_OR_VERIFICATION_EXPIRED','STALE_VERIFICATION',
                'OUT_OF_ORDER_RECEIPT','RECEIPT_MUST_MATCH_CURRENT_SERVER_BACKUP','SERVER_BACKUP_NOT_FRESH'}:
        return {'result':'REJECTED','reason':'FRESH_VERIFICATION_REQUIRED'}
    return {'result':'FAILED','reason':'RECEIPT_REQUEST_REFUSED'}


def serve(stream, context, clock=lambda:dt.datetime.now(dt.timezone.utc)):
    # Context holds one nonblocking process lock BEFORE reading untrusted stdin.
    # Busy attempts do not touch any state or create log entries.
    try:
        with context() as receiver:
            now=clock()
            if not admit(receiver.root,now): return {'result':'BUSY','reason':'RATE_LIMIT'}
            try:
                value=request(stream.read(MAX_INPUT+1))
                result=dispatch(value,receiver,clock())
                audit(receiver.root,'OK',clock())
                return result
            except Exception:
                audit(receiver.root,'DENIED',clock())
                raise
    except Exception as error:
        return failure(error)


def main():
    trusted_program()
    import resource
    resource.setrlimit(resource.RLIMIT_FSIZE,(131072,131072))
    resource.setrlimit(resource.RLIMIT_NOFILE,(64,64))
    resource.setrlimit(resource.RLIMIT_CPU,(4,4))
    resource.setrlimit(resource.RLIMIT_AS,(128*1024**2,128*1024**2))
    from receipt_receiver import server_receiver
    def expired(*_): raise TimeoutError('RECEIPT_DEADLINE')
    signal.signal(signal.SIGALRM,expired);signal.alarm(DEADLINE)
    try: result=serve(sys.stdin.buffer,server_receiver)
    finally:signal.alarm(0)
    print(json.dumps(result,separators=(',',':')),flush=True)
    return 0 if result['result'] in ('CHALLENGE','ACCEPTED','STATUS','OFF','ROTATION_CANDIDATE','ROTATION_REMOVED','ROTATION_DRY_RUN','ROTATION_HOLD') else 1


if __name__ == '__main__':
    os.umask(0o077)
    try: sys.exit(main())
    except Exception as error:
        print(json.dumps(failure(error),separators=(',',':')),flush=True);sys.exit(1)
