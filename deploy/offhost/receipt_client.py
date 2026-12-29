"""Owner-PC receipt delivery, default OFF; no live installation on import.

Uses the existing backup SSH identity and literal receipt operation. Each new
nonce requires actual fresh verification, never a new timestamp on a cache hit.
"""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading

from offsite_model import Refused, canonical, digest_bytes, file_hash, small_json, safe_file, private_windows_path, production_manifest, verified_production, stamp
from offsite_receipts import payload, failed_payload, sign
from receipt_outbox import deliver


TIMEOUT = 45


class Transport:
    def __init__(self, pull):
        self.key=Path(pull['keyPath']);self.exe=pull['sshExe'];self.empty=pull['emptyConfig']
        self.env={k:v for k,v in os.environ.items() if k.upper() in ('SYSTEMROOT','WINDIR','PATH','TEMP','TMP','USERPROFILE','HOME','PROGRAMDATA')}

    def call(self, operation, value=None):
        if operation not in ('list','receipt'):raise Refused('UNSUPPORTED_RECEIPT_OPERATION')
        body=b'' if operation=='list' else canonical(value)
        if len(body)>16384:raise Refused('RECEIPT_REQUEST_TOO_LARGE')
        limit=2*1024**2 if operation=='list' else 16384
        args=[self.exe,'-T','-F',self.empty,'-i',str(self.key),'-o','BatchMode=yes','-o','IdentitiesOnly=yes',
              '-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15','-o','ClearAllForwardings=yes',
              '-o','PermitLocalCommand=no','-o','ProxyCommand=none','-o','ProxyJump=none',
              '-p','22','flawden@2.26.67.21',operation]
        process=subprocess.Popen(args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
            env=self.env,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
        result={'data':bytearray(),'bad':False}
        def read():
            try:
                for block in iter(lambda:process.stdout.read(4096),b''):
                    result['data'].extend(block)
                    if len(result['data'])>limit:
                        result['bad']=True;process.kill();break
            except Exception:result['bad']=True
        def write():
            try:process.stdin.write(body);process.stdin.close()
            except Exception:pass
        reader=threading.Thread(target=read,daemon=True);writer=threading.Thread(target=write,daemon=True)
        reader.start();writer.start()
        try:
            process.wait(timeout=TIMEOUT);reader.join(timeout=2);writer.join(timeout=2)
            if result['bad'] or reader.is_alive() or writer.is_alive() or process.returncode not in (0,1):
                raise Refused('RECEIPT_TRANSPORT_FAILED')
            from offsite_model import strict_json_bytes
            return strict_json_bytes(bytes(result['data']),limit)
        except (OSError,ValueError,subprocess.TimeoutExpired):
            raise Refused('RECEIPT_TRANSPORT_FAILED') from None
        finally:
            if process.poll() is None:process.kill()
            process.wait();reader.join(timeout=2);writer.join(timeout=2)
            process.stdout.close()
            if not process.stdin.closed:process.stdin.close()

    def accept(self,envelope):return self.call('receipt',{'schemaVersion':1,'action':'accept','envelope':envelope})


def checked_challenge(response, manifest, location, storage, clock):
    fields={'backupId','manifestSha256','location','storageId','nonce','issuedAt','expiresAt'}
    if not isinstance(response,dict) or set(response)!={'result','challenge'} or response['result']!='CHALLENGE':
        raise Refused('CHALLENGE_UNAVAILABLE')
    c=response['challenge']
    if (not isinstance(c,dict) or set(c)!=fields or c['backupId']!=manifest['id']
            or c['manifestSha256']!=digest_bytes(canonical(manifest))
            or c['location']!=location or c['storageId']!=storage or not isinstance(c['nonce'],str)
            or not re.fullmatch('[a-f0-9]{32}',c['nonce'])
            or stamp(c['expiresAt'])-stamp(c['issuedAt'])!=dt.timedelta(hours=2)
            or stamp(c['issuedAt'])>clock+dt.timedelta(minutes=5) or stamp(c['expiresAt'])<clock):
        raise Refused('CHALLENGE_BINDING_REJECTED')
    return c


def attest(manifest, locations, ids, directory, transport, verifier, signer, clock):
    """Two bounded slots. Retry an identical pending envelope BEFORE any recheck."""
    from offsite_model import atomic_json
    directory=Path(directory);directory.mkdir(mode=0o777 if os.name=='nt' else 0o700,parents=True,exist_ok=True)
    results={}
    for location in locations:
        path=directory/('pending.'+location+'.json')
        if path.exists():
            old=small_json(path,16384)
            if old.get('delivery')=='PENDING':
                retried=deliver(path,transport.accept,clock())
                if retried['delivery']=='PENDING':
                    results[location]='PENDING';continue
                if retried['delivery']=='ACCEPTED' and old['envelope']['payload']['backupId']==manifest['id']:
                    results[location]='ACCEPTED';continue
        response=transport.call('receipt',{'schemaVersion':1,'action':'challenge','backupId':manifest['id'],
                                         'location':location,'storageId':ids[location]})
        try:pending=checked_challenge(response,manifest,location,ids[location],clock())
        except Refused:
            results[location]='UNAVAILABLE';continue
        try:
            verifier(location,manifest)
            event=payload(manifest['id'],pending['manifestSha256'],location,ids[location],clock().isoformat(),pending['nonce'])
        except Exception:
            # This attests a failed attempt, NOT a renewed successful date.
            event=failed_payload(manifest['id'],pending['manifestSha256'],location,ids[location],clock().isoformat(),pending['nonce'])
        if stamp(event.get('verifiedAt',event.get('failedAt')))<stamp(pending['issuedAt']):
            raise Refused('VERIFICATION_PREDATES_CHALLENGE')
        envelope=signer(event)
        if envelope.get('payload')!=event:raise Refused('SIGNER_PAYLOAD_MISMATCH')
        atomic_json(path,{'schemaVersion':1,'delivery':'PENDING','envelope':envelope})
        result=deliver(path,transport.accept,clock())
        results[location]=result['delivery'] if event['result']=='VERIFIED' else 'FAILED'
    return results


def validate_config(config):
    if (not isinstance(config,dict) or set(config)!={'schemaVersion','managedBy','enabled','locations','storageIds','outboxRoot'}
            or type(config['schemaVersion']) is not int or config['schemaVersion']!=1
            or config['managedBy']!='comic-diary-offsite-receipts-v1' or type(config['enabled']) is not bool
            or not isinstance(config['locations'],list) or not config['locations']
            or any(not isinstance(v,str) for v in config['locations'])
            or len(config['locations'])>2 or len(set(config['locations']))!=len(config['locations'])
            or set(config['locations'])-{'pc','cloud'} or set(config['storageIds'])!={'pc','cloud'}):
        raise Refused('INVALID_RECEIPT_CLIENT_POLICY')
    for location,pattern in (('pc',r'pc-[a-f0-9]{16}'),('cloud',r'gdrive-[a-f0-9]{16}')):
        if not isinstance(config['storageIds'][location],str) or not re.fullmatch(pattern,config['storageIds'][location]):
            raise Refused('INVALID_RECEIPT_CLIENT_POLICY')


def validate_pull_ssh_config(pull):
    # Install-WindowsPull pins the existing host key in this fixed config.
    # Accept that exact template, never arbitrary SSH directives/includes.
    known=pull.get('knownHosts')
    if not isinstance(known,str) or any(c in known for c in ('"','\r','\n','\0')):
        raise Refused('MANAGED_SSH_CONFIG_REQUIRED')
    path=Path(pull['emptyConfig']);safe_file(path)
    if path.stat().st_size>4096:raise Refused('MANAGED_SSH_CONFIG_REQUIRED')
    expected=('Host *\n    UserKnownHostsFile "'+known.replace('\\','/')+'"\n').encode('utf-8')
    if path.read_bytes() not in (b'',expected):raise Refused('MANAGED_SSH_CONFIG_REQUIRED')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config',required=True);parser.add_argument('--pull-config',required=True);parser.add_argument('--offsite-profile',required=True)
    args=parser.parse_args();config=small_json(args.config,4096);validate_config(config)
    if config['enabled'] is not True:print(json.dumps({'status':'OFF'}));return
    if os.name!='nt':raise Refused('OWNER_PC_WINDOWS_REQUIRED')
    from offsite import exclusive, validate_profile
    from offsite_cloud import RcloneCrypt
    profile=small_json(args.offsite_profile);validate_profile(profile)
    if profile['storageId']!=config['storageIds']['cloud']:raise Refused('ACTIVE_CLOUD_BINDING_REQUIRED')
    pull=small_json(args.pull_config)
    for path in (args.config,args.pull_config,pull['keyPath'],pull['emptyConfig'],pull['knownHosts']):private_windows_path(path)
    if not isinstance(config['outboxRoot'],str) or not re.match(r'^[A-Za-z]:[\\/]',config['outboxRoot']):raise Refused('LOCAL_OUTBOX_REQUIRED')
    validate_pull_ssh_config(pull)
    outbox=Path(config['outboxRoot']).resolve()
    if outbox.is_relative_to(Path(profile['pcRoot'])) or outbox.is_relative_to(Path(profile['legacyRoot'])):raise Refused('OUTBOX_INSIDE_BACKUP_REFUSED')
    private_windows_path(outbox.parent)
    outbox.mkdir(exist_ok=True);private_windows_path(outbox)
    transport=Transport(pull)
    inventory=transport.call('list')
    candidates=[b for b in inventory['backups'] if b['name']==inventory['latest']]
    if len(candidates)!=1:raise Refused('LATEST_SERVER_BACKUP_AMBIGUOUS')
    manifest=production_manifest(candidates[0])
    with exclusive(Path(profile['stateRoot'])/'.offsite.lock'),exclusive(Path(profile['pcRoot'])/'.pull.lock'):
        cloud=None
        try:
            def verify(location,expected):
                nonlocal cloud
                if location=='pc':
                    actual,_=verified_production(Path(profile['pcRoot'])/expected['id'])
                    if canonical(actual)!=canonical(expected):raise Refused('PC_MANIFEST_MISMATCH')
                else:
                    if profile['enabled'] is not True:raise Refused('CLOUD_NOT_ACTIVE')
                    if cloud is None:cloud=RcloneCrypt(profile)
                    for row in expected['files']:cloud.verify_download('objects/'+row['sha256'],row['size'],row['sha256'])
                    raw=canonical(expected);sha=digest_bytes(raw)
                    cloud.verify_download('manifests/'+expected['id']+'/'+sha+'.json',len(raw),sha)
            result=attest(manifest,config['locations'],config['storageIds'],outbox,transport,verify,
                          lambda v:sign(v,pull['keyPath'],str(Path(pull['sshExe']).with_name('ssh-keygen.exe'))),lambda:dt.datetime.now(dt.timezone.utc))
            print(json.dumps({'status':'PASS' if all(v=='ACCEPTED' for v in result.values()) else 'INCOMPLETE','receipts':result}))
            if any(v!='ACCEPTED' for v in result.values()):sys.exit(1)
        finally:
            if cloud is not None:cloud.close()


if __name__=='__main__':
    try:main()
    except Exception:
        print(json.dumps({'status':'FAILED','reason':'RECEIPT_CLIENT_CHECK_FAILED'}));sys.exit(1)
