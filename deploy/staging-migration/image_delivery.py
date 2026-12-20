"""Append-only staging binary/runtime escrow to the existing encrypted stage repo.

Called before every root-approved reconciliation. Unknown versions never reach it.
No production repository, producer authority, timer, forget or prune operations.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid
import manager

sys.path.insert(0,'/opt/dracoteka-backup/tools')
from restic_worker import private_file,cloud_gate


def deliver():
    os.umask(0o077);approved=manager.state();sha=approved['sha'];root=manager.ROOT
    c=json.loads(private_file('/etc/dracoteka-backup/cloud-staging.json').read_text())
    if c.get('kind')!='staging':raise ValueError('STAGING_BACKEND_REQUIRED')
    cloud_gate(c)
    archive=root/'image-archives'/sha;proof=json.loads((archive/'VERIFIED.json').read_text())
    runtime=[root/name for name in ['stage.env','credentials.json','access-credentials.json','access/htpasswd','tls/cert.pem','tls/key.pem','approved.json','release.json']]
    for path in runtime:
        if path.is_symlink() or not path.is_file() or path.stat().st_uid!=0:raise ValueError('UNTRUSTED_RUNTIME_FILE')
    runtime_hashes={str(p.relative_to(root)):hashlib.sha256(p.read_bytes()).hexdigest() for p in runtime}
    receipt=archive/'OFFHOST-VERIFIED.json'
    previous=None
    if receipt.exists():
        value=json.loads(receipt.read_text())
        if value.get('imageIds')!=proof['imageIds'] or value.get('gzipSHA256')!=proof['gzipSHA256']:
            raise ValueError('OFFHOST_RECEIPT_IDENTITY_MISMATCH')
        if value.get('repository')==c['repository']:
            if value.get('runtimeHashes')==runtime_hashes:return value
            previous=value
    for k in ['restic','rclone']:
        if hashlib.sha256(Path(c[k+'Executable']).read_bytes()).hexdigest()!=c[k+'ExecutableSHA256']:
            raise ValueError('BINARY_PIN_MISMATCH')
    env={'PATH':'/usr/bin:/bin','HOME':'/nonexistent','GOMAXPROCS':'2','GOMEMLIMIT':'384MiB',
         'RCLONE_CONFIG':str(private_file(c['rcloneConfig'])),
         'RCLONE_CONFIG_PASS':private_file(c['rcloneConfigPasswordFile']).read_text().strip()}
    common=[c['resticExecutable'],'--repo',c['repository'],'--password-file',str(private_file(c['passwordFile'])),
            '--no-cache','--json','-o','rclone.program='+c['rcloneExecutable'],
            '-o','rclone.args=serve restic --stdio --log-level ERROR --tpslimit 2 --timeout 120s']
    def run(args):
        p=subprocess.run(common+args,env=env,capture_output=True,timeout=900)
        if p.returncode:raise RuntimeError('ENCRYPTED_IMAGE_ESCROW_FAILED_NO_CREDENTIAL_OUTPUT')
        return p.stdout
    # Upgrade an already verified first G3 receipt by re-reading its runtime
    # files. Its binary readback hash is already established; do not re-upload
    # or download the same large archive just to add missing metadata.
    if previous and previous.get('status')=='PASS_ENCRYPTED_STAGE_BINARY_AND_RUNTIME_READBACK':
        same=all(hashlib.sha256(run(['dump',previous['snapshotId'],str(p)])).hexdigest()==runtime_hashes[str(p.relative_to(root))] for p in runtime)
        if same:
            previous['runtimeHashes']=runtime_hashes
            receipt.write_text(json.dumps(previous,indent=2));return previous
    # Account-neutral quota read; keep an explicit 2 GiB cloud reserve before
    # exporting another full archive. Never delete older snapshots to make room.
    remote=c['repository'].removeprefix('rclone:').split(':',1)[0]+':'
    quota=subprocess.run([c['rcloneExecutable'],'--log-level','ERROR','about',remote,'--json'],env=env,capture_output=True,timeout=120)
    if quota.returncode or json.loads(quota.stdout).get('free',0)<(archive/'images.tar.gz').stat().st_size*1.1+2*1024**3:
        raise ValueError('INSUFFICIENT_CLOUD_RESERVE_NO_PRUNE')
    output=run(['backup','--host','dracoteka-staging-image-escrow','--tag','g3-binary-runtime-escrow','--tag',sha,
                str(archive/'images.tar.gz'),str(archive/'VERIFIED.json'),*[str(p) for p in runtime]])
    summary=next(json.loads(line) for line in output.splitlines() if json.loads(line).get('message_type')=='summary')
    snapshot=summary['snapshot_id']
    target=root/'image-readback'/uuid.uuid4().hex;target.mkdir(mode=0o700,parents=True)
    path=target/'images.tar.gz'
    with path.open('xb') as f:
        p=subprocess.run(common+['dump',snapshot,str(archive/'images.tar.gz')],env=env,stdout=f,stderr=subprocess.PIPE,timeout=900)
    if p.returncode:raise RuntimeError('IMAGE_CLOUD_READBACK_FAILED')
    with path.open('rb') as f:actual=hashlib.file_digest(f,'sha256').hexdigest()
    if actual!=proof['gzipSHA256']:raise ValueError('CLOUD_IMAGE_HASH_MISMATCH')
    for source in runtime:
        if hashlib.sha256(run(['dump',snapshot,str(source)])).digest()!=hashlib.sha256(source.read_bytes()).digest():
            raise ValueError('RUNTIME_CLOUD_READBACK_MISMATCH')
    value={'status':'PASS_ENCRYPTED_STAGE_BINARY_AND_RUNTIME_READBACK','kind':'staging',
           'snapshotId':snapshot,'imageIds':proof['imageIds'],'gzipSHA256':actual,
           'runtimeFilesReadbackVerified':len(runtime),'repository':c['repository'],
           'runtimeHashes':runtime_hashes,
           'offHostVerified':True,'fullApplicationRestoreClaimed':False,'forgetOrPrune':False}
    receipt.write_text(json.dumps(value,indent=2));receipt.chmod(0o600);return value


if __name__=='__main__':
    try:print(json.dumps(deliver()))
    except Exception as error:
        print('STAGE_IMAGE_DELIVERY_STOP_'+type(error).__name__,file=sys.stderr);raise SystemExit(1)
