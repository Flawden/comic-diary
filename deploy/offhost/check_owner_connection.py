"""Synthetic Windows setup checks. NEVER opens owner Kit or contacts Google."""
import argparse
import http.client
import json
import os
from pathlib import Path
import queue
import re
import secrets
import subprocess
import tempfile
import threading
import time
import urllib.parse

import connect_owner as owner
from offsite_cloud import dpapi_secret


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rclone-exe',required=True);parser.add_argument('--proof',required=True)
    args=parser.parse_args();exe=Path(args.rclone_exe).absolute()
    import hashlib
    if hashlib.sha256(exe.read_bytes()).hexdigest()!=owner.RCLONE_SHA: raise RuntimeError('UNREVIEWED_QA_BINARY')
    fixture=tempfile.TemporaryDirectory(prefix='comic-owner-connection-test-')
    root=Path(fixture.name).resolve();base=Path(tempfile.gettempdir()).resolve()
    try:
        values=owner.material({'clientId':'synthetic-client.apps.googleusercontent.com',
                              'clientSecret':secrets.token_urlsafe(32),'cryptPassword':secrets.token_urlsafe(32),
                              'cryptSalt':secrets.token_urlsafe(32),'configPassword':secrets.token_urlsafe(32),
                              'storageId':'gdrive-'+'1'*16})
        cipher=owner.encrypted_config(exe,values,{'access_token':'SYNTHETIC_ONLY','refresh_token':'SYNTHETIC_ONLY',
                                                'token_type':'Bearer','expiry':'2030-01-01T00:00:00Z'})
        config=root/'encrypted.conf';config.write_bytes(cipher)
        env=owner.minimal_env();env['RCLONE_CONFIG_PASS']=values['configPassword']
        decoded=json.loads(owner.run(exe,['--config',str(config),'config','dump'],env,timeout=15))
        assert decoded['dracoteka-drive']['client_id']==values['clientId']
        assert decoded['dracoteka-drive']['scope']=='drive.file'
        assert all(v.encode() not in cipher for v in values.values())
        # Resume is local-only until the refresh/preflight: match client and
        # deterministic crypt password+salt continuity without a Google call.
        recovered=owner.verify_existing(exe,config,values,env)
        assert recovered['refresh_token']=='SYNTHETIC_ONLY'
        changed=dict(values,cryptSalt=secrets.token_urlsafe(32))
        try:owner.verify_existing(exe,config,changed,env)
        except owner.Refused as error:assert str(error)=='RECOVERY_CRYPT_KEYS_DO_NOT_MATCH'
        else:raise RuntimeError('CHANGED_CRYPT_SALT_ACCEPTED')
        changed=dict(values,clientId='other-client.apps.googleusercontent.com')
        try:owner.verify_existing(exe,config,changed,env)
        except owner.Refused as error:assert str(error)=='EXISTING_CONNECTION_DOES_NOT_MATCH_RECOVERY_KIT'
        else:raise RuntimeError('DIFFERENT_OAUTH_CLIENT_ACCEPTED')
        env['RCLONE_CONFIG_PASS']=secrets.token_urlsafe(32)
        try: owner.run(exe,['--config',str(config),'--ask-password=false','config','dump'],env,timeout=15)
        except owner.Refused: pass
        else: raise RuntimeError('WRONG_PASSWORD_ACCEPTED')
        protected=root/'synthetic.dpapi';protected.write_bytes(owner.dpapi_protect(values['configPassword']))
        assert dpapi_secret(protected)==values['configPassword']
        # Inspect the synthetic loopback redirect WITHOUT following it to Google.
        env=owner.minimal_env();env.update(RCLONE_DRIVE_CLIENT_ID=values['clientId'],
                                         RCLONE_DRIVE_CLIENT_SECRET=values['clientSecret'],RCLONE_DRIVE_SCOPE='drive.file')
        process=subprocess.Popen([str(exe),'--config','NUL','authorize','drive','--auth-no-open-browser'],
                                 stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env)
        lines=queue.Queue()
        def capture(stream):
            for line in iter(stream.readline,b''): lines.put(line.decode(errors='replace'))
        for stream in (process.stdout,process.stderr): threading.Thread(target=capture,args=(stream,),daemon=True).start()
        try:
            local=None;deadline=time.monotonic()+15
            while time.monotonic()<deadline:
                try:line=lines.get(timeout=1)
                except queue.Empty:continue
                match=re.search(r'http://127\.0\.0\.1:53682/auth\?[^\s]+',line)
                if match:local=match.group(0);break
            assert local is not None
            parsed=urllib.parse.urlsplit(local)
            connection=http.client.HTTPConnection('127.0.0.1',53682,timeout=5)
            try:
                connection.request('GET',parsed.path+'?'+parsed.query)
                response=connection.getresponse();destination=response.getheader('Location');response.read()
            finally:connection.close()
            parameters=urllib.parse.parse_qs(urllib.parse.urlsplit(destination).query)
            assert parameters['client_id']==[values['clientId']]
            assert parameters['scope']==[owner.SCOPE]
            assert values['clientSecret'] not in destination
        finally:
            process.kill();process.wait(timeout=5)
    finally:
        if root.resolve()!=root or root.parent!=base or not root.name.startswith('comic-owner-connection-test-'):
            raise RuntimeError('UNSAFE_SYNTHETIC_CLEANUP')
        fixture.cleanup()
    proof={'status':'PASS','syntheticOnly':True,'googleContacted':False,'realBackupUploads':0,
           'rcloneEncryptedConfigInterop':'PASS','wrongPasswordRejected':True,'dpapiRoundtrip':'PASS',
           'syntheticLoopbackOwnClientAndDriveFileOnly':'PASS','privateSecretNeverInProcessArguments':True,
           'operationalKitRead':False,'allSyntheticFilesRemoved':True}
    proof['resumeClientAndCryptContinuity']='PASS; mismatched client/salt refused'
    Path(args.proof).write_text(json.dumps(proof,indent=2),encoding='utf-8');print(json.dumps(proof))


if __name__=='__main__':main()
