#!/usr/bin/python3
"""Actual sudo/isolated-root test. ONLY an explicitly marked disposable Docker fixture."""
import base64
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

PROGRAM=Path('/usr/local/lib/comic-diary-backup-pull')
ROOT=Path('/var/lib/comic-diary-keeper/offsite')


def command(args,data=None,check=True,timeout=20,env=None):
    p=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout,env=env)
    if check and p.returncode:raise RuntimeError('ROOT_FIXTURE_COMMAND_FAILED')
    return p


def main():
    if (os.geteuid()!=0 or os.environ.get('COMIC_RECEIPTS_DISPOSABLE')!='1'
            or not Path('/.dockerenv').exists() or Path('/run/comic-receipts-test-fixture').read_text()!='LOCAL_DISPOSABLE_ONLY'):
        raise RuntimeError('DISPOSABLE_CONTAINER_REQUIRED')
    stage=Path('/review/offhost')
    if PROGRAM.exists():raise RuntimeError('FIXTURE_TARGET_ALREADY_EXISTS')
    PROGRAM.mkdir(parents=True,mode=0o755)
    for name in ('ssh_entry.py','exporter.py','receipt_receiver.py','receipt_transport.py','offsite_receipts.py','offsite_model.py','receipt-wrapper'):
        (PROGRAM/name).write_bytes((stage/name).read_text(encoding='utf-8-sig').replace('\r\n','\n').encode())
        (PROGRAM/name).chmod(0o755 if name in ('exporter.py','receipt-wrapper') else 0o644)
    if command(['id','flawden'],check=False).returncode:command(['useradd','--no-create-home','--shell','/usr/sbin/nologin','flawden'])
    (Path('/etc/sudoers.d')/'comic-diary-backup-pull').write_text('flawden ALL=(root) NOPASSWD: '+str(PROGRAM/'exporter.py')+'\n')
    rule=Path('/etc/sudoers.d/comic-diary-offsite-receipts');rule.write_text((stage/'receipt-sudoers').read_text());rule.chmod(0o440)
    command(['/usr/sbin/visudo','-cf',str(rule)])
    config=Path('/etc/comic-diary');config.mkdir(mode=0o700)
    ROOT.mkdir(mode=0o700,parents=True);(ROOT/'.lock').touch(mode=0o600)
    private=Path('/root/fixture-signing-key')
    command(['ssh-keygen','-t','ed25519','-N','','-f',str(private)])
    public=Path(str(private)+'.pub').read_text().split()
    ids={'pc':'pc-'+'2'*16,'cloud':'gdrive-'+'3'*16}
    policy={'schemaVersion':1,'managedBy':'comic-diary-offsite-v1','enabled':False,'storageIds':ids,
            'signerSha256':hashlib.sha256(base64.b64decode(public[1])).hexdigest()}
    policy_path=config/'offsite-public.json'
    def save_policy():policy_path.write_text(json.dumps(policy));policy_path.chmod(0o600)
    save_policy()
    allowed=config/'offsite-allowed-signers';allowed.write_text('comic-diary-backup-pc namespaces="comic-diary-offsite-v1" '+' '.join(public[:2])+'\n');allowed.chmod(0o600)
    backups=Path('/opt/comic-diary/backups/automatic');backups.mkdir(parents=True,mode=0o700)
    now=dt.datetime.now(dt.timezone.utc);backup='backup-'+now.strftime('%Y%m%dT%H%M%SZ')+'-1234abcd';folder=backups/backup;folder.mkdir()
    sys.path.insert(0,str(PROGRAM))
    import exporter,offsite_receipts as sig
    for name in exporter.CORE:(folder/name).write_bytes(b'SYNTHETIC_ONLY_'+name.encode())
    (folder/'SHA256SUMS').write_text(''.join(hashlib.sha256((folder/n).read_bytes()).hexdigest()+'  '+n+'\n' for n in exporter.CORE))
    (folder/'SUCCESS.json').write_text(json.dumps({'managedBy':'comic-diary-backup-v1','completedAt':now.isoformat()}))
    (backups/'last-success.json').write_text(json.dumps({'managedBy':'comic-diary-backup-v1','backup':backup}))
    def call(raw,original='receipt',timeout=15):
        data=json.dumps(raw).encode() if not isinstance(raw,bytes) else raw
        p=command(['runuser','-u','flawden','--','env','SSH_ORIGINAL_COMMAND='+original,
                   '/usr/bin/python3',str(PROGRAM/'ssh_entry.py')],data,check=False,timeout=timeout)
        return json.loads(p.stdout) if original=='receipt' else p
    def reset_rate():
        # Fixture-owned state only. Production code has no reset capability.
        (ROOT/'rate.json').unlink(missing_ok=True)
    def challenge(location='cloud'):
        return call({'schemaVersion':1,'action':'challenge','backupId':backup,'location':location,'storageId':ids[location]})
    assert call(b'not even JSON')['result']=='OFF'
    assert not (ROOT/'rate.json').exists()
    policy['enabled']=True;save_policy()
    issued=challenge()['challenge']
    assert challenge()['challenge']==issued
    value=sig.payload(backup,issued['manifestSha256'],'cloud',ids['cloud'],dt.datetime.now(dt.timezone.utc).isoformat(),issued['nonce'])
    envelope=sig.sign(value,private,'/usr/bin/ssh-keygen')
    request={'schemaVersion':1,'action':'accept','envelope':envelope}
    ack=call(request);assert ack['result']=='ACCEPTED';assert call(request)==ack
    status=call({'schemaVersion':1,'action':'status','backupId':backup})
    assert status['copies']['cloud']['status']=='VERIFIED' and status['copies']['pc']['status']=='UNKNOWN'
    assert challenge()['result']=='BUSY'  # same minute accepted nonce cannot be renewed
    before=(ROOT/'ledger.json').read_bytes()
    bad=json.loads(json.dumps(request));bad['envelope']['payload']['verifiedAt']='2099-01-01T00:00:00+00:00'
    assert call(bad)['result']=='FAILED';assert (ROOT/'ledger.json').read_bytes()==before
    reset_rate()
    from concurrent.futures import ThreadPoolExecutor
    pending=challenge('pc')['challenge']
    pc=sig.sign(sig.payload(backup,pending['manifestSha256'],'pc',ids['pc'],dt.datetime.now(dt.timezone.utc).isoformat(),pending['nonce']),private,'/usr/bin/ssh-keygen')
    pc_request={'schemaVersion':1,'action':'accept','envelope':pc}
    with ThreadPoolExecutor(max_workers=2) as pool: concurrent=list(pool.map(call,[pc_request,pc_request]))
    assert all(r['result'] in ('ACCEPTED','BUSY') for r in concurrent)
    expected_ack=next(r for r in concurrent if r['result']=='ACCEPTED')
    assert call(pc_request)==expected_ack
    # A corrupted persisted signed record cannot be displayed as VERIFIED.
    saved=(ROOT/'ledger.json').read_bytes();tampered=json.loads(saved)
    tampered['channels']['cloud']['accepted']['payload']['verifiedAt']='2099-01-01T00:00:00+00:00'
    (ROOT/'ledger.json').write_text(json.dumps(tampered))
    assert call({'schemaVersion':1,'action':'status','backupId':backup})['copies']['cloud']['status']=='FAILED'
    (ROOT/'ledger.json').write_bytes(saved)
    reset_rate()
    sentinel='SECRET_MUST_NOT_LEAK'
    for raw in (b'x'*16385,b'{}{}',b'{"schemaVersion":1,"schemaVersion":1}',json.dumps({'schemaVersion':1,'action':'id','env':sentinel}).encode()):
        result=call(raw);assert result['result']=='FAILED' and sentinel not in json.dumps(result)
    # No extra sudo arguments, Python executable, command shell, env override or PTY service.
    for args in ([str(PROGRAM/'receipt-wrapper'),'extra'],['/usr/bin/python3',str(PROGRAM/'receipt_transport.py')],['/bin/sh','-c','id']):
        denied=command(['runuser','-u','flawden','--','sudo','-n',*args],check=False)
        assert denied.returncode!=0
    for command_text in ('receipt;id','receipt /etc/passwd','receipt\nlist','receipt $(id)','receipt `id`','receipt --action status','env X=y receipt'):
        assert call(b'',original=command_text).returncode!=0
    # Real unprivileged list/get still work while receipt is available.
    inventory=call(b'',original='list');assert json.loads(inventory.stdout)['latest']==backup
    exported=call(b'',original='get '+backup);assert exported.returncode==0 and len(exported.stdout)>0
    reset_rate()
    # A slow writer holds the single receiver slot. Another receipt returns BUSY,
    # whereas list/get remain independent. Actual 10s production deadline applies.
    slow=subprocess.Popen(['runuser','-u','flawden','--','env','SSH_ORIGINAL_COMMAND=receipt','/usr/bin/python3',str(PROGRAM/'ssh_entry.py')],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    slow.stdin.write(b'{');slow.stdin.flush();time.sleep(0.3)
    started=time.monotonic();assert challenge()['result']=='BUSY';assert time.monotonic()-started<2
    assert call(b'',original='list').returncode==0
    slow.wait(timeout=12);answer=slow.stdout.read();assert json.loads(answer)['result']=='FAILED'
    slow.stdin.close();slow.stdout.close();slow.stderr.close()
    reset_rate()
    for _ in range(20):assert call({'schemaVersion':1,'action':'status','backupId':backup})['result']=='STATUS'
    saved=(ROOT/'rate.json').read_bytes()
    assert call({'schemaVersion':1,'action':'status','backupId':backup})=={'result':'BUSY','reason':'RATE_LIMIT'}
    assert (ROOT/'rate.json').read_bytes()==saved
    # Restart means a new process for EVERY call; ledger/nonce/ACK and limit persist.
    assert len(json.loads((ROOT/'audit.json').read_text())['events'])<=64
    assert sum(p.stat().st_size for p in ROOT.iterdir() if p.is_file())<65536
    assert not list(ROOT.glob('*.pending'))
    # Only loopback exists; package-install networking was disconnected before tests.
    assert set(p.name for p in Path('/sys/class/net').iterdir())=={'lo'}
    result={'status':'PASS','defaultOff':True,'actualSudoNoArgs':True,'ed25519AndLostAck':'PASS',
            'slowInput10sAndBusy':'PASS','listGetPreserved':'PASS','rootEscalationDenied':'PASS',
            'rate20PerMinutePersistent':'PASS','concurrentAcceptanceAndTamper':'PASS','stateBytes':sum(p.stat().st_size for p in ROOT.iterdir() if p.is_file()),
            'networkInterfaces':['lo'],'productionDataUsed':False,'vpsUsed':False}
    Path('/tmp/receipt-host-proof.json').write_text(json.dumps(result,indent=2));print(json.dumps(result))


if __name__=='__main__':main()
