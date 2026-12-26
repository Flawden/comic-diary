#!/usr/bin/python3
"""Controlled OFF-only host installation. Default is read-only --plan.

This tool is never a sudoers/SSH target. Run only from root-owned reviewed staging,
with an independently checked bundle SHA. No deploy/systemctl/SSH-key changes.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid

PROGRAM=Path('/usr/local/lib/comic-diary-backup-pull')
STATE=Path('/var/lib/comic-diary-keeper/offsite')
ROLLBACK=Path('/var/lib/comic-diary-keeper')
TARGETS={name:str(PurePosixPath('/usr/local/lib/comic-diary-backup-pull')/name) for name in ('ssh_entry.py','receipt_receiver.py','receipt_transport.py','offsite_receipts.py','offsite_model.py','receipt-wrapper')}
TARGETS.update({'keeper.py':'/usr/local/lib/comic-diary/keeper/keeper.py',
 'receipt-sudoers':'/etc/sudoers.d/comic-diary-offsite-receipts',
 'offsite-public.json':'/etc/comic-diary/offsite-public.json',
 'offsite-allowed-signers':'/etc/comic-diary/offsite-allowed-signers'})

UNCHANGED={'/usr/local/lib/comic-diary-backup-pull/exporter.py','/etc/sudoers.d/comic-diary-backup-pull','/home/flawden/.ssh/authorized_keys'}


def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def trusted(path, directory=False):
    info=path.lstat()
    if (info.st_uid!=0 or info.st_mode & 0o022 or (not directory and (not stat.S_ISREG(info.st_mode) or info.st_nlink!=1))
            or (directory and not stat.S_ISDIR(info.st_mode))):raise ValueError('UNTRUSTED_PATH')
    for parent in path.parents:
        i=parent.lstat()
        if not stat.S_ISDIR(i.st_mode) or i.st_uid!=0 or i.st_mode & 0o022:raise ValueError('UNTRUSTED_PARENT')


def atomic(path,raw,mode):
    trusted(path.parent,True)
    descriptor,temporary=tempfile.mkstemp(prefix='.receipt-install-',dir=path.parent)
    try:
        with os.fdopen(descriptor,'wb') as stream:
            stream.write(raw);stream.flush();os.fchmod(stream.fileno(),mode);os.fsync(stream.fileno())
        os.replace(temporary,path)
        d=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
        try:os.fsync(d)
        finally:os.close(d)
    finally:
        if os.path.exists(temporary):os.unlink(temporary)


def read_bundle(bundle,expected_sha=None):
    path=bundle/'bundle.json';trusted(path);trusted(bundle,True)
    if expected_sha and digest(path)!=expected_sha:raise ValueError('REVIEWED_PLAN_SHA_MISMATCH')
    if path.stat().st_size>32768:raise ValueError('BUNDLE_TOO_LARGE')
    value=json.loads(path.read_text())
    if set(value)!={'schemaVersion','managedBy','files','exporterSha256','stateExpectedAbsent','unchanged'} or type(value['schemaVersion']) is not int or value['schemaVersion']!=1 or value['managedBy']!='comic-diary-offsite-receipts-v1':raise ValueError('UNKNOWN_BUNDLE')
    if set(value['unchanged'])!=UNCHANGED:raise ValueError('UNCHANGED_SCOPE_MISMATCH')
    if {r['source'] for r in value['files']}!=set(TARGETS) or len(value['files'])!=len(TARGETS):raise ValueError('TARGET_SET_MISMATCH')
    for row in value['files']:
        if (set(row)!={'source','target','sha256','mode','beforeSha256','beforeMode'} or TARGETS[row['source']]!=row['target']
                or row['mode'] not in (0o600,0o644,0o755,0o440)):raise ValueError('TARGET_POLICY_MISMATCH')
        source=bundle/row['source'];trusted(source)
        if digest(source)!=row['sha256']:raise ValueError('PAYLOAD_HASH_MISMATCH')
        if source.suffix=='.py':compile(source.read_text(),row['source'],'exec')
    sys.path.insert(0,str(bundle))
    from receipt_receiver import validate_policy
    subprocess.run(['/bin/sh','-n',str(bundle/'receipt-wrapper')],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    policy=json.loads((bundle/'offsite-public.json').read_text())
    validate_policy(policy,(bundle/'offsite-allowed-signers').read_text(encoding='ascii'))
    if policy.get('enabled') is not False:raise ValueError('INSTALL_MUST_BE_OFF')
    subprocess.run(['/usr/sbin/visudo','-cf',str(bundle/'receipt-sudoers')],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    return value


def ssh_environment():
    result=subprocess.run(['/usr/sbin/sshd','-T'],check=True,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    selected=[line for line in result.stdout.decode().splitlines() if line.startswith(('acceptenv ','permituserenvironment '))]
    if ('permituserenvironment no' not in selected or
            any(line not in {'permituserenvironment no','acceptenv LANG','acceptenv LC_*'} for line in selected)):
        raise ValueError('SSH_ENVIRONMENT_CHANGED_STOP')


def preflight(value):
    trusted(PROGRAM,True);trusted(ROLLBACK,True)
    for name in UNCHANGED:
        path=Path(name)
        if path.is_symlink() or digest(path)!=value['unchanged'][name]:raise ValueError('EXISTING_CHANNEL_CHANGED')
    trusted(PROGRAM/'.managed-v1')
    if (PROGRAM/'.managed-v1').read_text().strip()!='comic-diary-windows-pull-v1':raise ValueError('UNMANAGED_EXPORTER')
    if digest(PROGRAM/'exporter.py')!=value['exporterSha256']:raise ValueError('EXPORTER_BASELINE_CHANGED')
    if value['stateExpectedAbsent'] is not True or STATE.exists():raise ValueError('STATE_ALREADY_EXISTS_REVIEW_REQUIRED')
    for row in value['files']:
        target=Path(row['target']);trusted(target.parent,True)
        if row['beforeSha256'] is None:
            if target.exists() or target.is_symlink():raise ValueError('UNEXPECTED_EXISTING_TARGET')
        else:
            trusted(target)
            if digest(target)!=row['beforeSha256'] or stat.S_IMODE(target.stat().st_mode)!=row['beforeMode']:raise ValueError('HOST_BASELINE_CHANGED')
    ssh_environment()


def restore(record_path):
    import fcntl
    trusted(record_path);trusted(record_path.parent,True)
    if record_path.parent.parent!=ROLLBACK or not record_path.parent.name.startswith('receipt-install-'):raise ValueError('UNKNOWN_ROLLBACK_RECORD')
    record=json.loads(record_path.read_text())
    if set(record)!={'managedBy','files'} or record['managedBy']!='comic-diary-offsite-receipts-v1':raise ValueError('UNKNOWN_ROLLBACK_RECORD')
    if len(record['files'])!=len(TARGETS) or {r['target'] for r in record['files']}!=set(TARGETS.values()):raise ValueError('ROLLBACK_SCOPE_MISMATCH')
    for row in record['files']:
        target=Path(row['target']);trusted(target)
        if digest(target)!=row['installedSha256']:raise ValueError('ROLLBACK_TARGET_DRIFT_STOP')
    reverse={v:k for k,v in TARGETS.items()}
    for row in record['files']:
        if set(row)!={'target','installedSha256','oldSource','oldSha256','oldMode'}:raise ValueError('ROLLBACK_SCHEMA_MISMATCH')
        if row['oldSource'] is not None:
            if row['oldSource']!=reverse[row['target']]+'.before':raise ValueError('ROLLBACK_SNAPSHOT_PATH_REJECTED')
            saved=record_path.parent/row['oldSource'];trusted(saved)
            if digest(saved)!=row['oldSha256'] or row['oldMode'] not in (0o600,0o644,0o755,0o440):raise ValueError('ROLLBACK_SNAPSHOT_CHANGED')
    # The reviewed OFF policy must be restored before rollback after activation.
    if json.loads(Path(TARGETS['offsite-public.json']).read_text()).get('enabled') is not False:raise ValueError('DISABLE_RECEIPTS_FIRST')
    with (STATE/'.lock').open('rb') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        # Remove entry capability FIRST, keep all nonce/audit evidence on disk.
        rows=sorted(record['files'],key=lambda r:0 if r['target']==TARGETS['ssh_entry.py'] else 1)
        for row in rows:
            target=Path(row['target'])
            if row['oldSource'] is None:target.unlink() # exact installed/hash-checked own code/config only
            else:
                saved=record_path.parent/row['oldSource'];trusted(saved)
                if digest(saved)!=row['oldSha256']:raise ValueError('ROLLBACK_SNAPSHOT_CHANGED')
                atomic(target,saved.read_bytes(),row['oldMode'])
    print(json.dumps({'status':'ROLLED_BACK','statePreserved':True,'backupsTouched':False}))


def apply(bundle,value):
    preflight(value)
    rollback=ROLLBACK/('receipt-install-'+uuid.uuid4().hex);rollback.mkdir(mode=0o700)
    record={'managedBy':'comic-diary-offsite-receipts-v1','files':[]}
    for row in value['files']:
        target=Path(row['target']);old=None
        if target.exists():
            old=row['source']+'.before';atomic(rollback/old,target.read_bytes(),0o600)
        record['files'].append({'target':str(target),'installedSha256':row['sha256'],'oldSource':old,'oldSha256':row['beforeSha256'],'oldMode':row['beforeMode']})
    atomic(rollback/'rollback.json',json.dumps(record,sort_keys=True).encode(),0o600)
    STATE.mkdir(mode=0o700);(STATE/'.lock').touch(mode=0o600)
    # Policy OFF + all dependencies first; SSH dispatch and Keeper last.
    ordered=sorted(value['files'],key=lambda r:1 if r['source'] in ('ssh_entry.py','keeper.py') else 0)
    written=[]
    try:
        for row in ordered:
            atomic(Path(row['target']),(bundle/row['source']).read_bytes(),row['mode']);written.append(row)
        subprocess.run(['/usr/sbin/visudo','-cf',TARGETS['receipt-sudoers']],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        for row in ordered:
            if digest(Path(row['target']))!=row['sha256']:raise ValueError('INSTALLED_HASH_MISMATCH')
    except Exception:
        # Restore only files installed by this transaction; no state/backups deletion.
        # An fsync failure can happen AFTER rename. Inspect every scoped target,
        # not just calls that returned; preflight all rollback decisions first.
        decisions=[]
        for row in value['files']:
            target=Path(row['target'])
            current=digest(target) if target.exists() else None
            if current==row['beforeSha256']:continue
            if current!=row['sha256']:raise ValueError('FAILED_INSTALL_TARGET_DRIFT_STOP')
            saved=next(r for r in record['files'] if r['target']==row['target'])
            decisions.append((target,saved))
        for target,saved in reversed(decisions):
            if saved['oldSource'] is None:target.unlink()
            else:atomic(target,(rollback/saved['oldSource']).read_bytes(),saved['oldMode'])
        raise
    print(json.dumps({'status':'INSTALLED_OFF','rollbackRecord':str(rollback/'rollback.json'),'statePersistentAcrossReboot':True,'serviceOrSshRestartPerformed':False}))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--bundle',type=Path);parser.add_argument('--expect-plan-sha')
    parser.add_argument('--apply-owner-approved',action='store_true');parser.add_argument('--rollback',type=Path)
    args=parser.parse_args()
    if os.geteuid()!=0:raise ValueError('ROOT_OPERATOR_REQUIRED')
    if args.rollback:
        if args.bundle or args.apply_owner_approved:raise ValueError('CONFLICTING_MODE')
        restore(args.rollback);return
    if not args.bundle:raise ValueError('BUNDLE_REQUIRED')
    value=read_bundle(args.bundle,args.expect_plan_sha);preflight(value)
    if not args.apply_owner_approved:
        print(json.dumps({'status':'PLAN_ONLY','targets':list(TARGETS.values()),'initialMode':'OFF','writes':0}));return
    if not args.expect_plan_sha:raise ValueError('EXPLICIT_REVIEWED_PLAN_HASH_REQUIRED')
    apply(args.bundle,value)


if __name__=='__main__':
    os.umask(0o077)
    try:main()
    except Exception:
        print(json.dumps({'status':'REFUSED','reason':'INSTALL_OR_ROLLBACK_PRECONDITION_FAILED'}));sys.exit(1)
