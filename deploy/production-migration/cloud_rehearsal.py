"""Append-only G4 manual escrow + fresh cloud-only restore; never assigns authority."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import time

sys.path.insert(0, '/opt/dracoteka-backup/tools')
from cloud_seed import configuration, run, IDS

ROOT = Path('/opt/dracoteka-production')
BACKUP = 'backup-20261221T001958Z-d7066111'


def command(args, **kw):
    p = subprocess.run(args, capture_output=True, timeout=240, **kw)
    if p.returncode:
        (ROOT/'preserved/cloud-rehearsal-private.stderr').write_bytes(p.stderr)
        raise RuntimeError('G4_CLOSED_COMMAND_FAILED')
    return p.stdout


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def main():
    os.umask(0o077)
    assert os.geteuid() == 0
    assert not Path('/etc/dracoteka-backup/PRODUCTION_AUTHORITY_APPROVED.json').exists()
    for timer in ['dracoteka-backup-producer.timer','dracoteka-backup-cloud.timer']:
        assert subprocess.run(['systemctl','is-enabled',timer],capture_output=True).stdout.strip() == b'disabled'
    proof = ROOT/'preserved/g4-cloud-rehearsal.json'
    assert not proof.exists(), 'preserve completed rehearsal; never duplicate silently'
    token = secrets.token_hex(4)
    started = time.monotonic()
    c, env, common = configuration('production')
    remote = c['repository'].removeprefix('rclone:').split(':',1)[0]+':'
    quota, _ = run([c['rcloneExecutable'],'--log-level','ERROR','about',remote,'--json'],env,'g4-quota')
    q = json.loads(quota)
    image = Path('/opt/dracoteka-recovery/artifacts/exact-images-amd64.tar.gz')
    assert q.get('free',0) > image.stat().st_size*1.1 + 2*1024**3, 'CLOUD_RESERVE_REQUIRED_NO_PRUNE'
    source = ROOT/'escrow'/('g4-'+token)
    source.mkdir(mode=0o700,parents=True)
    shutil.copytree(ROOT/'backups'/BACKUP,source/BACKUP)
    tools = source/'tools';tools.mkdir(mode=0o700)
    for name in ['closed_restore.py','g1_restore.py','runtime_probe.cjs']:
        shutil.copyfile(ROOT/'bin'/name,tools/name)
    shutil.copyfile(ROOT/'compose.closed.yml',tools/'compose.closed.yml')
    # Exact binaries and restore verifier come from the already accepted escrow.
    shutil.copyfile('/opt/dracoteka-recovery/restore-tools/verify_image_archive.py',tools/'verify_image_archive.py')
    os.link(image,source/'exact-images-amd64.tar.gz')
    shutil.copyfile('/opt/dracoteka-recovery/artifacts/image-export.json',source/'image-export.json')
    hashes={p.name:digest(p) for p in (source/BACKUP).iterdir()}
    origin={'kind':'production','sourceMode':'verified-source-backup-closed-rehearsal-only',
            'backupId':BACKUP,'authoritative':False,'allSevenSHA256':hashes,
            'imageSHA256':digest(source/'exact-images-amd64.tar.gz')}
    assert len(hashes)==7
    (source/'SOURCE.json').write_text(json.dumps(origin,indent=2))
    out, uploadsecs = run(common+['backup','--host','dracoteka-g4-closed-preparation',
                           '--tag','production','--tag','g4-closed-not-authoritative',str(source)],env,'g4-upload')
    summary=next(json.loads(line) for line in out.splitlines() if json.loads(line).get('message_type')=='summary')
    snapshot=summary['snapshot_id']
    # No local backup cache, PC or old VPS is used beyond this point.
    download=ROOT/'cloud-readback'/token;download.mkdir(mode=0o700,parents=True)
    _, downloadsecs=run(common+['restore',snapshot,'--target',str(download),'--verify'],env,'g4-download',limit=1800)
    restored=download.joinpath(*source.parts[1:])
    restored_origin=json.loads((restored/'SOURCE.json').read_text())
    assert restored_origin==origin
    for name,h in hashes.items():assert digest(restored/BACKUP/name)==h
    assert digest(restored/'exact-images-amd64.tar.gz')==origin['imageSHA256']
    import importlib.util
    spec=importlib.util.spec_from_file_location('image_check',restored/'tools/verify_image_archive.py')
    verifier=importlib.util.module_from_spec(spec);spec.loader.exec_module(verifier)
    binary=verifier.verify(restored/'exact-images-amd64.tar.gz',IDS)
    # Feed all independently restored binary layers to Docker. Existing image IDs
    # may remain cached in the engine; do not claim a fresh-engine experiment.
    with gzip.open(restored/'exact-images-amd64.tar.gz','rb') as stream:
        p=subprocess.Popen(['docker','image','load'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
        while block:=stream.read(1024*1024):p.stdin.write(block)
        p.stdin.close();p.stdin=None
        out,err=p.communicate(timeout=180)
        if p.returncode:raise RuntimeError('RESTORED_BINARY_LOAD_FAILED')
    for identity in IDS:assert command(['docker','image','inspect',identity,'--format','{{.Id}}']).decode().strip()==identity
    room=Path('/opt/dracoteka-g4-cloud-'+token)
    private=Path('/etc/dracoteka-g4-cloud-'+token)
    project='dracoteka-g4-cloud-'+token
    room.mkdir(mode=0o700);private.mkdir(mode=0o700)
    for sub in ['bin','backups','preserved']:(room/sub).mkdir(mode=0o700)
    shutil.copytree(restored/BACKUP,room/'backups'/BACKUP)
    (room/'PREPARATION_ONLY.json').write_text('{"authoritative":false}')
    for name in ['closed_restore.py','g1_restore.py','runtime_probe.cjs']:
        text=(restored/'tools'/name).read_text().replace('/opt/dracoteka-production',str(room)).replace('/etc/dracoteka-production',str(private)).replace('dracoteka-production',project)
        (room/'bin'/name).write_text(text)
    (room/'compose.closed.yml').write_text((restored/'tools/compose.closed.yml').read_text().replace('/etc/dracoteka-production',str(private)).replace('dracoteka-production',project))
    command(['docker','network','create','--internal','--label','io.dracoteka.scope=production-preparation',project+'_closed'])
    for suffix in ['pgdata','media']:
        command(['docker','volume','create','--label','io.dracoteka.scope=production-preparation',project+'_'+suffix])
    t=time.monotonic()
    restore=json.loads(command(['python3',str(room/'bin/closed_restore.py')]))
    for _ in range(60):
        p=subprocess.run(['docker','exec',project+'-app-1','node','-e',"fetch('http://127.0.0.1:3000/api/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],capture_output=True)
        if p.returncode==0:break
        time.sleep(1)
    else:raise RuntimeError('CLOUD_APP_NOT_READY')
    runtime=json.loads(command(['docker','exec','-i',project+'-app-1','node'],input=(room/'bin/runtime_probe.cjs').read_bytes()))
    result={'status':'PASS_CLOUD_ONLY_PRODUCTION_RESTORE','snapshotId':snapshot,'sourceBackupId':BACKUP,
            'sourceMode':'closed-preparation-not-authoritative','allSevenSHA256Verified':True,
            'cloudBackupSeconds':uploadsecs,'cloudRestoreSeconds':downloadsecs,
            'restoreAndRuntimeProbeSeconds':round(time.monotonic()-t,3),'endToEndSeconds':round(time.monotonic()-started,3),
            'databaseRestore':restore,'runtimeProbe':runtime,'binaryArchive':binary,
            'independentArchiveLoaded':True,'freshDockerEngineClaimed':False,
            'noPCOldVPSOrBackupCacheDuringRestore':True,'productionAuthority':False,'timersActivated':False,
            'quota':q,'warningThresholdPercent':70,'criticalThresholdPercent':85,'forgetPruneOrDeletion':False,
            'room':str(room)}
    proof.write_text(json.dumps(result,indent=2));print(json.dumps(result),flush=True)


if __name__=='__main__':
    try:main()
    except Exception as error:
        print(json.dumps({'status':'STOP','errorType':type(error).__name__}))
        raise SystemExit(1)
