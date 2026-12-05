"""Prepared V1 backup rotation. OFF without an explicit protected baseline.

No service, network client or key: the existing receipt endpoint supplies
individually reverified V1 attestations. Never consumes latest-only status.
"""
import contextlib
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat

MANAGED = 'comic-diary-backup-rotation-v1'
POLICY = Path('/etc/comic-diary/backup-rotation.json')
ROOT = Path('/opt/comic-diary/backups/automatic')
LOCKS = (ROOT/'.lock', Path('/opt/comic-diary-staging/operation.lock'),
         Path('/run/lock/comic-diary-deploy.lock'), Path('/run/lock/comic-diary-artifacts.lock'))
NAME = re.compile(r'backup-\d{8}T\d{6}Z-[a-f0-9]{8}\Z')
FILES = {'database.dump','media.tar.gz','backup.json','media-manifest.json','dump-list.txt','SHA256SUMS','SUCCESS.json'}
APPROVAL = 'INFRA-SPACE-FINAL-BACKUP-ROTATION-APPROVED'


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def timestamp(value):
    parsed = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None: raise ValueError('INVALID_TIME')
    return parsed


def strict_json(path, limit=65536):
    def pairs(items):
        value = {}
        for key, item in items:
            if key in value: raise ValueError('DUPLICATE_JSON_KEY')
            value[key] = item
        return value
    raw = Path(path).read_bytes()
    if len(raw) > limit: raise ValueError('JSON_LIMIT')
    return json.loads(raw, object_pairs_hook=pairs, parse_constant=lambda _: (_ for _ in ()).throw(ValueError('JSON_CONSTANT')))


def trusted_file(path, root_owned=True, runtime_lock=False):
    path = Path(path)
    for parent in (path, *path.parents):
        if parent.is_symlink(): raise ValueError('LINKED_RESOURCE')
        info=parent.stat()
        if root_owned:
            sticky_runtime=(runtime_lock and path in LOCKS[2:] and parent==Path('/run/lock')
                            and info.st_uid==0 and stat.S_ISDIR(info.st_mode)
                            and stat.S_IMODE(info.st_mode)==0o1777)
            if info.st_uid!=0 or (info.st_mode & 0o022 and not sticky_runtime):
                raise ValueError('UNTRUSTED_PARENT')
    info = path.stat()
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_mode & 0o022
            or (root_owned and info.st_uid != 0)):
        raise ValueError('UNTRUSTED_RESOURCE')
    return info


def policy(path=POLICY, root_owned=True):
    if not Path(path).exists(): return None
    trusted_file(path, root_owned)
    value = strict_json(path, 8192)
    fields = {'managedBy','schemaVersion','enabled','destructiveApproval','keepDaily',
              'proofMaxAgeSeconds','protectedBaselineConfirmed','protected','pinned','preDeploy','restoreRequired'}
    if (set(value) != fields or value['managedBy'] != MANAGED or type(value['schemaVersion']) is not int
            or value['schemaVersion'] != 1 or type(value['enabled']) is not bool
            or type(value['protectedBaselineConfirmed']) is not bool or type(value['keepDaily']) is not int
            or value['keepDaily'] != 7 or type(value['proofMaxAgeSeconds']) is not int
            or not 60 <= value['proofMaxAgeSeconds'] <= 900
            or value['destructiveApproval'] not in (None, APPROVAL)):
        raise ValueError('INVALID_ROTATION_POLICY')
    for kind in ('protected','pinned','preDeploy','restoreRequired'):
        if (not isinstance(value[kind], list) or len(value[kind]) > 128
                or len(set(value[kind])) != len(value[kind])
                or any(not isinstance(n, str) or not NAME.fullmatch(n) for n in value[kind])):
            raise ValueError('INCOMPLETE_PROTECTED_BASELINE')
    return value


def enabled(value):
    return bool(value and value['enabled'] and value['protectedBaselineConfirmed'])


def plan(rows, latest, config):
    if len(rows) > 32 or len({r['id'] for r in rows}) != len(rows): raise ValueError('INVENTORY_LIMIT_OR_DUPLICATE')
    ordered = sorted(rows, key=lambda r: (timestamp(r['completedAt']), r['id']), reverse=True)
    if latest not in {r['id'] for r in rows}: raise ValueError('LATEST_UNKNOWN')
    for row in rows:
        if not NAME.fullmatch(row['id']): raise ValueError('UNKNOWN_BACKUP_ID')
    keep = {r['id'] for r in ordered[:7]} | {latest}
    # Keep both the last seven successful generations and seven daily representatives.
    days = set()
    for row in ordered:
        day = timestamp(row['completedAt']).astimezone(dt.timezone(dt.timedelta(hours=3))).date()
        if day not in days and len(days) < 7: keep.add(row['id']); days.add(day)
    if config:
        for kind in ('protected','pinned','preDeploy','restoreRequired'): keep.update(config[kind])
    return {'protected': sorted(keep), 'candidates': [r for r in reversed(ordered) if r['id'] not in keep]}


@contextlib.contextmanager
def leases(paths=LOCKS, already_held=(), root_owned=True):
    descriptors = []
    try:
        for path in sorted(map(Path, paths)):
            if path in already_held: continue
            expected=trusted_file(path, root_owned, runtime_lock=True)
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW); descriptors.append(fd)
            actual=os.fstat(fd)
            if (actual.st_dev,actual.st_ino,actual.st_uid,actual.st_mode,actual.st_nlink)!=(
                    expected.st_dev,expected.st_ino,expected.st_uid,expected.st_mode,expected.st_nlink):
                raise ValueError('LOCK_FILE_DRIFT')
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield
    finally:
        for fd in descriptors: os.close(fd)


class Rotation:
    def __init__(self, root, inventory, proof_reader, verify, writer, clock=None,
                 policy_path=POLICY, lock_paths=LOCKS, root_owned=True):
        self.root=Path(root); self.inventory=inventory; self.proof_reader=proof_reader
        self.verify=verify; self.writer=writer; self.clock=clock or (lambda:dt.datetime.now(dt.timezone.utc))
        self.policy_path=Path(policy_path); self.lock_paths=lock_paths; self.root_owned=root_owned

    def snapshot(self):
        if self.root.is_symlink() or os.path.ismount(self.root): raise ValueError('LINKED_OR_MOUNTED_BACKUP_ROOT')
        for parent in (self.root,*self.root.parents):
            if parent.is_symlink() or (self.root_owned and (parent.stat().st_uid!=0 or parent.stat().st_mode&0o022)):
                raise ValueError('UNTRUSTED_BACKUP_ROOT')
        state=self.root/'retention-status.json'
        if state.exists() or state.is_symlink():
            try:
                trusted_file(state,self.root_owned);saved=strict_json(state,16384)
            except Exception:
                self._can_write_status=False
                raise ValueError('PARTIAL_REVIEW_REQUIRED') from None
            if saved.get('managedBy')!=MANAGED or saved.get('status') not in {
                    'OFF','HOLD','PARTIAL_HOLD','APPLYING','REMOVED','DRY_RUN','NO_CANDIDATES'}:
                self._can_write_status=False
                raise ValueError('PARTIAL_REVIEW_REQUIRED')
            if saved.get('requiresOwnerReview') is True or saved['status'] in ('APPLYING','PARTIAL_HOLD'):
                self._can_write_status=False
                raise ValueError('PARTIAL_REVIEW_REQUIRED')
        self.audit_history()
        config=policy(self.policy_path, self.root_owned)
        rows,latest=self.inventory()
        result=plan(rows,latest,config)
        return config,rows,latest,result

    def audit_history(self):
        path=self.root/'retention-history.json'
        if not path.exists() and not path.is_symlink():return {'managedBy':MANAGED,'events':[]}
        try:
            trusted_file(path,self.root_owned);value=strict_json(path,32768)
            if set(value)!={'managedBy','events'} or value['managedBy']!=MANAGED or not isinstance(value['events'],list) or len(value['events'])>32:
                raise ValueError('INVALID_AUDIT')
            for event in value['events']:
                if (set(event)!={'backupId','manifestSha256','at','freeDeltaBytes','removedAllocatedBytes'}
                        or not NAME.fullmatch(event['backupId']) or not re.fullmatch('[a-f0-9]{64}',event['manifestSha256'])
                        or type(event['freeDeltaBytes']) is not int or type(event['removedAllocatedBytes']) is not int):
                    raise ValueError('INVALID_AUDIT')
                timestamp(event['at'])
            return value
        except Exception:raise ValueError('PARTIAL_REVIEW_REQUIRED') from None

    def candidate(self):
        config,rows,latest,result=self.snapshot()
        if not enabled(config): return {'result':'OFF'}
        return {'result':'ROTATION_CANDIDATE','candidate':result['candidates'][0] if result['candidates'] else None}

    def run(self, dry_run=True, only_id=None, already_held=()):
        self._can_write_status=True
        report={'managedBy':MANAGED,'at':self.clock().isoformat(),'status':'HOLD','candidates':0,
                'removed':[],'freedBytes':0,'reason':'UNVERIFIED','dryRun':bool(dry_run)}
        def hold(error):
            # Never include arbitrary exception text/provider output in Keeper.
            safe={'PLAN_CHANGED','PLAN_DRIFT','FILE_DRIFT','DIRECTORY_DRIFT','APPLY_DEADLINE','PARTIAL_REVIEW_REQUIRED',
                  'INDIVIDUAL_EXTERNAL_PROOF_MISSING_STALE_OR_FAILED','UNEXPECTED_BACKUP_CONTENTS','OPEN_DEPENDENCY','MOUNT_DEPENDENCY','DEPENDENCY_SCAN_UNAVAILABLE'}
            reason=error.args[0] if error.args else ''
            partial=report.get('mutationStarted') or reason=='PARTIAL_REVIEW_REQUIRED'
            report.update(status='PARTIAL_HOLD' if partial else 'HOLD',reason=reason if reason in safe else 'SAFETY_CHECK_FAILED')
            if partial:report['requiresOwnerReview']=True
        try:
            with leases(self.lock_paths, already_held, self.root_owned):
                try:
                    config,rows,latest,p=self.snapshot(); report['candidates']=len(p['candidates']);report['protected']=p['protected']
                    if not enabled(config): report.update(status='OFF',reason='OWNER_APPROVAL_OR_PROTECTED_BASELINE_MISSING')
                    elif not dry_run and config['destructiveApproval']!=APPROVAL:
                        report.update(status='OFF',reason='DESTRUCTIVE_APPROVAL_MISSING')
                    elif not p['candidates']: report.update(status='NO_CANDIDATES',reason='NONE')
                    else:
                        candidate=p['candidates'][0]
                        if only_id is not None and candidate['id'] != only_id: raise ValueError('PLAN_CHANGED')
                        now=self.clock();proofs=self.proof_reader(candidate['id'],candidate['manifestSha256'],now)
                        for location in ('pc','cloud'):
                            proof=proofs.get(location,{})
                            if (proof.get('status')!='VERIFIED' or proof.get('backupId')!=candidate['id']
                                    or proof.get('manifestSha256')!=candidate['manifestSha256']
                                    or not dt.timedelta(0)<=now-timestamp(proof['verifiedAt'])<=dt.timedelta(seconds=config['proofMaxAgeSeconds'])):
                                raise ValueError('INDIVIDUAL_EXTERNAL_PROOF_MISSING_STALE_OR_FAILED')
                        # Check all retained generations before allowing removal of even one.
                        for row in rows:
                            if row['id'] in p['protected']: self.verify(self.root/row['id'])
                        folder=self.root/candidate['id']
                        if folder.is_symlink() or os.path.ismount(folder) or set(os.listdir(folder))!=FILES:
                            raise ValueError('UNEXPECTED_BACKUP_CONTENTS')
                        ds=folder.stat();files={};allocated=ds.st_blocks*512
                        for name in sorted(FILES):
                            path=folder/name;info=trusted_file(path,self.root_owned)
                            if info.st_dev!=ds.st_dev: raise ValueError('MOUNTED_BACKUP_FILE')
                            files[name]=(info.st_ino,info.st_size,info.st_mtime_ns,info.st_uid,info.st_gid,info.st_mode)
                            allocated+=info.st_blocks*512
                        # The inode/size/mtime baseline precedes the full hash read,
                        # so a change during/after that read cannot become the baseline.
                        self.verify(folder)
                        fresh,_,fresh_latest,fresh_plan=self.snapshot()
                        if canonical(config)!=canonical(fresh) or latest!=fresh_latest or p!=fresh_plan: raise ValueError('PLAN_DRIFT')
                        self.dependencies(folder)
                        if dry_run: report.update(status='DRY_RUN',reason='NONE',eligibleId=candidate['id'])
                        else:
                            before=os.statvfs(self.root).f_bavail*os.statvfs(self.root).f_frsize
                            fd=os.open(folder,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
                            try:
                                if os.fstat(fd).st_ino!=ds.st_ino: raise ValueError('DIRECTORY_DRIFT')
                                for name,expected in files.items():
                                    info=os.stat(name,dir_fd=fd,follow_symlinks=False)
                                    if (info.st_ino,info.st_size,info.st_mtime_ns,info.st_uid,info.st_gid,info.st_mode)!=expected or info.st_nlink!=1: raise ValueError('FILE_DRIFT')
                                # Recheck freshness at the mutation boundary, no cached/latest substitute.
                                boundary=self.clock()
                                if boundary-now>dt.timedelta(seconds=30) or any(boundary-timestamp(proofs[k]['verifiedAt'])>dt.timedelta(seconds=config['proofMaxAgeSeconds']) for k in ('pc','cloud')):
                                    raise ValueError('APPLY_DEADLINE')
                                report['mutationStarted']=True;report['unlinkedFileCount']=0
                                report.update(manifestSha256=candidate['manifestSha256'],removedAllocatedBytes=allocated,freeBefore=before)
                                self.writer(self.root/'retention-status.json',dict(report,status='APPLYING',eligibleId=candidate['id']))
                                for name in files:
                                    os.unlink(name,dir_fd=fd);report['unlinkedFileCount']+=1
                                os.rmdir(folder)
                            finally: os.close(fd)
                            after=os.statvfs(self.root).f_bavail*os.statvfs(self.root).f_frsize
                            report.update(status='REMOVED',reason='NONE',removed=[candidate['id']],freedBytes=after-before,
                                          freeBefore=before,freeAfter=after,removedAllocatedBytes=allocated,
                                          manifestSha256=candidate['manifestSha256'])
                            history=self.audit_history()
                            event={'backupId':candidate['id'],'manifestSha256':candidate['manifestSha256'],
                                   'at':self.clock().isoformat(),'freeDeltaBytes':after-before,'removedAllocatedBytes':allocated}
                            history['events']=(history['events']+[event])[-32:]
                            self.writer(self.root/'retention-history.json',history)
                except Exception as error:
                    hold(error)
                # Final state is committed before releasing the mutation leases.
                # A contender that cannot acquire them must never touch this slot.
                if self._can_write_status:
                    try:self.writer(self.root/'retention-status.json',report)
                    except Exception as error:hold(error)
        except Exception as error:
            hold(error)
        return report

    @staticmethod
    def dependencies(folder):
        if not Path('/proc').is_dir(): raise ValueError('DEPENDENCY_SCAN_UNAVAILABLE')
        prefix=str(folder)
        Rotation.mount_dependencies(Path('/proc/self/mountinfo'),folder)
        for process in Path('/proc').iterdir():
            if not process.name.isdigit() or int(process.name)==os.getpid(): continue
            try:
                Rotation.mount_dependencies(process/'mountinfo',folder)
                entries=list((process/'fd').iterdir())+[process/'cwd',process/'root']
            except (FileNotFoundError,ProcessLookupError): continue
            for entry in entries:
                try: target=os.readlink(entry)
                except (FileNotFoundError,ProcessLookupError): continue
                if target==prefix or target.startswith(prefix+'/'): raise ValueError('OPEN_DEPENDENCY')


    @staticmethod
    def mount_dependencies(path, folder):
        # Mount root also catches a bind of the candidate to a different target,
        # including a container's other namespace. st_dev alone misses it.
        with Path(path).open('r',encoding='utf-8',errors='strict') as stream:
            raw=stream.read(2*1024*1024+1)
        if not raw.strip() or len(raw)>2*1024*1024:raise ValueError('DEPENDENCY_SCAN_UNAVAILABLE')
        prefix=str(folder)
        for line in raw.splitlines():
            fields=line.split()
            if len(fields)<10 or '-' not in fields or fields.index('-')<6 or len(fields)<fields.index('-')+4:
                raise ValueError('DEPENDENCY_SCAN_UNAVAILABLE')
            separator=fields.index('-')
            for index in (3,4):
                field=fields[index]
                decoded=re.sub(r'\\([0-7]{3})',lambda m:chr(int(m[1],8)),field)
                # nsfs roots identify kernel namespaces, not filesystem paths.
                # Their mount target still needs the ordinary path check.
                namespace_root=(index==3 and fields[separator+1]=='nsfs'
                                and re.fullmatch(r'(net|mnt|uts|ipc|pid|user|cgroup|time):\[\d+\]',decoded))
                if namespace_root:continue
                if not decoded.startswith('/') or '\0' in decoded:raise ValueError('DEPENDENCY_SCAN_UNAVAILABLE')
                if decoded==prefix or decoded.startswith(prefix+'/'):raise ValueError('MOUNT_DEPENDENCY')
