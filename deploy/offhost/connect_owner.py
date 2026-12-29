"""Owner-operated local OAuth setup. Input secrets ONLY over an anonymous pipe.

No backup reads/uploads, no scheduler/host installation. Output is bounded public
metadata. The parent owner GUI supplies decrypted KeePass fields, never the agent.
"""
import argparse
import base64
import configparser
import ctypes
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import unicodedata
import urllib.parse
import urllib.request

from offsite_cloud import RcloneCrypt, read_private_directory
from offsite_model import encrypted_config_header, Refused, atomic_json, private_windows_path, safe_file

RCLONE_SHA = 'acd80683e23151e93bbe0d6ffa74d26e542ec510332f630beecb9944f8d1a623'
SCOPE = 'https://www.googleapis.com/auth/drive.file'
FIELDS = {'clientId', 'clientSecret', 'cryptPassword', 'cryptSalt', 'configPassword', 'storageId'}
RCLONE_STAGES={'OAUTH_AUTHORIZE','SECRET_OBSCURE','CONFIG_DECRYPT','DRIVE_QUOTA','DRIVE_MKDIR','RCLONE_COMMAND'}
RCLONE_REASONS={'FAILED','TIMEOUT','OUTPUT_LIMIT','API_DISABLED','SCOPE_INSUFFICIENT','ACCOUNT_MISMATCH',
                'AUTH_REJECTED','TLS_FAILURE','NETWORK_FAILURE','HTTP_FORBIDDEN','CONFIG_PASSWORD_REJECTED'}
SAFE_FAILURES = {'INVALID_OWNER_INPUT','OWN_DESKTOP_CLIENT_REQUIRED','INVALID_STORAGE_ID',
                 'RECOVERY_SECRETS_REQUIRED','LOCAL_RCLONE_OR_AUTH_TIMEOUT','LOCAL_RCLONE_REQUEST_FAILED',
                 'OAUTH_RESULT_NOT_CONFIRMED','OFFLINE_TOKEN_NOT_CONFIRMED','OAUTH_GRANTED_SCOPE_NOT_CONFIRMED_STOP',
                 'REFRESH_RESULT_NOT_CONFIRMED','REFRESH_TOKEN_MISSING','OAUTH_REFRESH_FAILED_STOP',
                 'DPAPI_PROTECTION_FAILED','PRIVATE_FOLDER_OR_ID_NOT_CONFIRMED_STOP','UNREVIEWED_RCLONE_BINARY',
                 'EXISTING_CONNECTION_NOT_OVERWRITTEN','ENCRYPTED_CONFIG_VERIFICATION_FAILED','QUOTA_UNKNOWN_STOP',
                 'QUOTA_INSUFFICIENT_STOP','OWNER_INPUT_TOO_LARGE','CLOUD_ROOT_PRIVATE_PERMISSIONS_NOT_CONFIRMED',
                 'RCLONE_REQUEST_FAILED','RCLONE_NETWORK_OR_PROCESS_FAILURE','PRIVATE_ACL_REQUIRED'}
SAFE_FAILURES.update({'PRIVATE_DIRECTORY_OUTSIDE_REPOSITORY','PRIVATE_DIRECTORY_LISTING_NOT_CONFIRMED',
                      'PRIVATE_DIRECTORY_MISSING_OR_AMBIGUOUS','EXISTING_CONNECTION_DOES_NOT_MATCH_RECOVERY_KIT',
                      'RECOVERY_CRYPT_KEYS_DO_NOT_MATCH','REFRESH_TOKEN_ROTATED_STOP','NO_EXISTING_CONNECTION_TO_RESUME'})
SAFE_FAILURES.update(stage+'_'+reason for stage in RCLONE_STAGES for reason in RCLONE_REASONS)


def command_stage(args):
    for word,stage in (('authorize','OAUTH_AUTHORIZE'),('obscure','SECRET_OBSCURE'),
                       ('dump','CONFIG_DECRYPT'),('about','DRIVE_QUOTA'),('mkdir','DRIVE_MKDIR')):
        if word in args:return stage
    return 'RCLONE_COMMAND'


def stderr_reason(raw):
    # Inspect privately, emit ONLY a fixed enum. Never return an excerpt, URL,
    # credential, account identifier, filename or arbitrary provider reason.
    text=raw[:65536].decode('utf-8',errors='replace').lower()
    if any(x in text for x in ('accessnotconfigured','service_disabled','has not been used in project','api has not been used','api is disabled')):return 'API_DISABLED'
    if any(x in text for x in ('insufficientpermissions','insufficient authentication scopes','access_token_scope_insufficient')):return 'SCOPE_INSUFFICIENT'
    if 'client_user_mismatch' in text:return 'ACCOUNT_MISMATCH'
    if any(x in text for x in ('invalid_grant','invalid_client','unauthorized_client')):return 'AUTH_REJECTED'
    if any(x in text for x in ('x509:','tls handshake','certificate verify','certificate signed by unknown')):return 'TLS_FAILURE'
    if any(x in text for x in ('no such host','dial tcp','i/o timeout','connection refused','network is unreachable')):return 'NETWORK_FAILURE'
    if any(x in text for x in ('couldn\'t decrypt configuration','failed to decrypt','incorrect password')):return 'CONFIG_PASSWORD_REJECTED'
    if any(x in text for x in ('error 403','status code 403','403 forbidden')):return 'HTTP_FORBIDDEN'
    return 'FAILED'


def failure(error):
    reason=str(error) if isinstance(error,Refused) and str(error) in SAFE_FAILURES else 'OWNER_CONNECTION_PREFLIGHT_FAILED_STOP'
    return {'status':'FAILED','reason':reason,'backupUploads':0}


def material(value):
    if not isinstance(value, dict) or set(value) != FIELDS:
        raise Refused('INVALID_OWNER_INPUT')
    if any(not isinstance(v, str) or not v or len(v) > 4096 or any(c in v for c in '\0\r\n') for v in value.values()):
        raise Refused('INVALID_OWNER_INPUT')
    if not re.fullmatch(r'[A-Za-z0-9-]+\.apps\.googleusercontent\.com', value['clientId']):
        raise Refused('OWN_DESKTOP_CLIENT_REQUIRED')
    if not re.fullmatch(r'gdrive-[a-f0-9]{16}', value['storageId']):
        raise Refused('INVALID_STORAGE_ID')
    if any(len(value[k]) < 32 for k in ('cryptPassword', 'cryptSalt', 'configPassword')):
        raise Refused('RECOVERY_SECRETS_REQUIRED')
    return value


def minimal_env():
    return {k: v for k, v in os.environ.items()
            if k.upper() in ('SYSTEMROOT', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'USERPROFILE')}


def run(exe, args, env, data=None, timeout=180):
    stage=command_stage(args)
    try:
        result = subprocess.run([str(exe), *args], input=data, env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
                                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    except (OSError, subprocess.TimeoutExpired):
        raise Refused(stage+'_TIMEOUT') from None
    if result.returncode:
        raise Refused(stage+'_'+stderr_reason(result.stderr)) from None
    if len(result.stdout) > 2 * 1024**2:
        raise Refused(stage+'_OUTPUT_LIMIT')
    return result.stdout


def authorize(exe, values):
    env = minimal_env()
    env.update(RCLONE_DRIVE_CLIENT_ID=values['clientId'], RCLONE_DRIVE_CLIENT_SECRET=values['clientSecret'],
               RCLONE_DRIVE_SCOPE='drive.file')
    raw = run(exe, ['--config', 'NUL', '--log-level', 'ERROR', 'authorize', 'drive'], env, timeout=600)
    try:
        text = raw.decode('utf-8')
        token = json.loads(text.split('--->', 1)[1].split('<---End paste', 1)[0].strip())
    except (ValueError, IndexError, UnicodeError):
        raise Refused('OAUTH_RESULT_NOT_CONFIRMED') from None
    if not isinstance(token.get('refresh_token'), str) or not 1 <= len(token['refresh_token']) <= 8192:
        raise Refused('OFFLINE_TOKEN_NOT_CONFIRMED')
    return refresh(values, token)


def checked_refresh(values, old, response):
    if not isinstance(response, dict) or set(str(response.get('scope', '')).split()) != {SCOPE}:
        raise Refused('OAUTH_GRANTED_SCOPE_NOT_CONFIRMED_STOP')
    if (not isinstance(response.get('access_token'), str) or not 1 <= len(response['access_token']) <= 8192
            or type(response.get('expires_in')) is not int or not 60 <= response['expires_in'] <= 86400
            or response.get('token_type', '').lower() != 'bearer'):
        raise Refused('REFRESH_RESULT_NOT_CONFIRMED')
    refresh_token = response.get('refresh_token', old.get('refresh_token'))
    if not isinstance(refresh_token, str) or not 1 <= len(refresh_token) <= 8192:
        raise Refused('REFRESH_TOKEN_MISSING')
    expiry = dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=response['expires_in'])
    return {'access_token': response['access_token'], 'refresh_token': refresh_token,
            'token_type': 'Bearer', 'expiry': expiry.isoformat()}


def refresh(values, old):
    # Static HTTPS endpoint; secrets in POST body only, no query/exception logs.
    body = urllib.parse.urlencode({'client_id': values['clientId'], 'client_secret': values['clientSecret'],
                                  'refresh_token': old['refresh_token'], 'grant_type': 'refresh_token'}).encode()
    request = urllib.request.Request('https://oauth2.googleapis.com/token', data=body,
                                     headers={'Content-Type': 'application/x-www-form-urlencoded'}, method='POST')
    try:
        # Ignore inherited proxy overrides; never disable TLS verification.
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=30) as reply:
            raw = reply.read(65537)
        if len(raw) > 65536:
            raise ValueError()
        response = json.loads(raw)
    except Exception:
        raise Refused('OAUTH_REFRESH_FAILED_STOP') from None
    return checked_refresh(values, old, response)


def encrypted_config(exe, values, token):
    # PyNaCl SecretBox is the upstream rclone config XSalsa20-Poly1305 format.
    # No custom cipher and no plaintext temporary configuration.
    from nacl.secret import SecretBox
    env = minimal_env()
    obscure = lambda text: run(exe, ['--config', 'NUL', 'obscure', '-'], env, (text+'\n').encode()).decode().strip()
    config = configparser.ConfigParser(interpolation=None)
    config['dracoteka-drive'] = {'type': 'drive', 'scope': 'drive.file', 'client_id': values['clientId'],
                                 'client_secret': values['clientSecret'], 'token': json.dumps(token, separators=(',', ':'))}
    config['dracoteka-crypt'] = {'type': 'crypt', 'remote': 'dracoteka-drive:Dracoteka-Offsite/'+values['storageId'],
                                 'filename_encryption': 'standard', 'directory_name_encryption': 'true',
                                 'password': obscure(values['cryptPassword']), 'password2': obscure(values['cryptSalt'])}
    stream = io.StringIO(); config.write(stream)
    password = unicodedata.normalize('NFKC', values['configPassword'].strip())
    key = hashlib.sha256(('['+password+'][rclone-config]').encode()).digest()
    cipher = SecretBox(key).encrypt(stream.getvalue().encode())
    return b'RCLONE_ENCRYPT_V0:\n'+base64.b64encode(cipher)+b'\n'


def dpapi_protect(secret):
    class Blob(ctypes.Structure):
        _fields_ = [('size', ctypes.c_ulong), ('data', ctypes.POINTER(ctypes.c_ubyte))]
    raw = secret.encode(); memory = ctypes.create_string_buffer(raw)
    source = Blob(len(raw), ctypes.cast(memory, ctypes.POINTER(ctypes.c_ubyte))); output = Blob()
    function = ctypes.windll.crypt32.CryptProtectData
    function.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                         ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(Blob)]
    function.restype = ctypes.c_int
    if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
        raise Refused('DPAPI_PROTECTION_FAILED')
    try:
        return ctypes.string_at(output.data, output.size)
    finally:
        ctypes.memset(memory, 0, len(raw))
        free = ctypes.windll.kernel32.LocalFree; free.argtypes = [ctypes.c_void_p]; free.restype = ctypes.c_void_p
        free(output.data)


def private_folder(cloud, path):
    return read_private_directory(cloud.json_or_text,path)['id']


def verify_existing(exe,config,values,env):
    # Owner GUI supplies Kit fields through stdin. Decrypted config stays within
    # this trusted child process; only fixed outcomes ever leave it.
    try:
        value=json.loads(run(exe,['--config',str(config),'config','dump'],env))
        drive=value['dracoteka-drive'];crypt=value['dracoteka-crypt']
        if (drive.get('type')!='drive' or drive.get('scope')!='drive.file'
                or drive.get('client_id')!=values['clientId'] or drive.get('client_secret')!=values['clientSecret']
                or drive.get('team_drive') or drive.get('shared_with_me','') in ('true','1')
                or crypt.get('type')!='crypt' or crypt.get('remote')!='dracoteka-drive:Dracoteka-Offsite/'+values['storageId']
                or crypt.get('filename_encryption','standard')!='standard'
                or crypt.get('directory_name_encryption','true')!='true'):
            raise ValueError()
        token=json.loads(drive['token'])
    except (ValueError,TypeError,KeyError):
        raise Refused('EXISTING_CONNECTION_DOES_NOT_MATCH_RECOVERY_KIT') from None
    # Deterministic filename encryption proves password+salt continuity without
    # putting keys on argv, writing a second config or uploading a test object.
    args=['--config',str(config),'cryptdecode','--reverse','dracoteka-crypt:','offsite-key-continuity-check.txt']
    original=run(exe,args,env)
    candidate=dict(env)
    for field,key in (('PASSWORD','cryptPassword'),('PASSWORD2','cryptSalt')):
        candidate['RCLONE_CONFIG_DRACOTEKA-CRYPT_'+field]=run(exe,['--config','NUL','obscure','-'],minimal_env(),(values[key]+'\n').encode()).decode().strip()
    if run(exe,args,candidate)!=original:
        raise Refused('RECOVERY_CRYPT_KEYS_DO_NOT_MATCH')
    return token


def setup(exe, root, values, resume_existing=False, verify_recovery=False):
    if verify_recovery and resume_existing:
        raise Refused('EXISTING_CONNECTION_DOES_NOT_MATCH_RECOVERY_KIT')
    private_windows_path(root)
    private_windows_path(exe)
    if hashlib.sha256(safe_file(exe).read_bytes()).hexdigest() != RCLONE_SHA:
        raise Refused('UNREVIEWED_RCLONE_BINARY')
    config = root/'rclone.conf'; protected = root/'config-pass.dpapi'
    if not resume_existing and (config.exists() or protected.exists()):
        raise Refused('EXISTING_CONNECTION_NOT_OVERWRITTEN')
    def mark(stage):
        atomic_json(root/'connection-progress.json',{'stage':stage,'backupUploads':0})
    env = minimal_env(); env['RCLONE_CONFIG_PASS'] = values['configPassword']
    env['RCLONE_CONFIG'] = str(config)
    if resume_existing:
        if not config.exists() or not protected.exists() or (root/'profile.json').exists():
            raise Refused('NO_EXISTING_CONNECTION_TO_RESUME')
        private_windows_path(config);private_windows_path(protected)
        with config.open('rb') as stream:
            if not encrypted_config_header(stream.read(4096)):
                raise Refused('EXISTING_CONNECTION_DOES_NOT_MATCH_RECOVERY_KIT')
        mark('VERIFY_EXISTING_RECOVERY_BINDING_AND_REFRESH')
        old=verify_existing(exe,config,values,env)
        token=refresh(values,old)
        if token['refresh_token']!=old.get('refresh_token'):
            raise Refused('REFRESH_TOKEN_ROTATED_STOP')
        # Existing encrypted config remains intact. Rclone uses its own token
        # source and refreshes normally if the stored access token expires.
    else:
        mark('OAUTH_AUTHORIZE_AND_REFRESH')
        token = authorize(exe, values)
        mark('ENCRYPT_CONFIG')
        cipher = encrypted_config(exe, values, token)
        with config.open('xb') as stream: stream.write(cipher)
        with protected.open('xb') as stream: stream.write(dpapi_protect(values['configPassword']))
    def command(args): return json.loads(run(exe, ['--config', str(config), '--log-level', 'ERROR', *args], env))
    # Rclone itself confirms successful independent config decryption.
    mark('VERIFY_CONFIG_DECRYPTION')
    dumped = command(['config', 'dump'])
    if (dumped.get('dracoteka-drive', {}).get('client_id') != values['clientId']
            or dumped.get('dracoteka-drive', {}).get('scope') != 'drive.file'):
        raise Refused('ENCRYPTED_CONFIG_VERIFICATION_FAILED')
    mark('DRIVE_QUOTA')
    quota = command(['about', 'dracoteka-drive:', '--json'])
    if not all(type(quota.get(k)) is int and quota[k] >= 0 for k in ('total', 'used', 'free')):
        raise Refused('QUOTA_UNKNOWN_STOP')
    # Conservative initial forecast. Exact frozen-source preflight is required
    # again before ANY backup upload; this setup never opens backup directories.
    if quota['free'] < 4_143_279_175 + 32*65536 + 512*1024**2:
        raise Refused('QUOTA_INSUFFICIENT_STOP')
    parent = 'dracoteka-drive:Dracoteka-Offsite'; repository = parent+'/'+values['storageId']
    # Reuse the production adapter's metadata interface without claiming upload.
    cloud = RcloneCrypt.__new__(RcloneCrypt)
    cloud.exe=exe; cloud.config=config; cloud.env=env; cloud.remote='dracoteka-crypt:'
    cloud.quota_remote='dracoteka-drive:'; cloud.plain_root=repository; cloud.storage=values['storageId']
    mark('CREATE_PARENT_DIRECTORY')
    if not verify_recovery:run(exe, ['--config', str(config), '--log-level', 'ERROR', 'mkdir', parent], env)
    mark('VERIFY_PARENT_PRIVACY')
    parent_id=private_folder(cloud,parent)
    mark('CREATE_REPOSITORY_DIRECTORY')
    if not verify_recovery:run(exe, ['--config', str(config), '--log-level', 'ERROR', 'mkdir', repository], env)
    mark('VERIFY_REPOSITORY_PRIVACY')
    folder_id=private_folder(cloud,repository)
    cloud.privacy_check()
    proof={'schemaVersion':1,'status':'CONNECTED_PREFLIGHT_ONLY','oauthScope':SCOPE,
           'ownClientSha256':hashlib.sha256(values['clientId'].encode()).hexdigest(),
           'refreshGrant':'VERIFIED_NEW_TOKEN_AND_EXACT_SCOPE','quota':quota,
           'parentFolderId':parent_id,'cloudFolderId':folder_id,'storageId':values['storageId'],
           'privateFolders':'VERIFIED_PARENT_AND_REPOSITORY','configEncrypted':True,
           'resumedExistingConnection':resume_existing,
           'configurationSource':'EXISTING_BOUND_CONFIG' if resume_existing else 'OWNER_RECOVERY_KIT_FRESH_CONFIG',
           'originalConfigOrDpapiRead':resume_existing,
           'cleanConfigReauthorization':'VERIFIED_SAME_PC_FROM_OWNER_KIT' if verify_recovery else 'NOT_PERFORMED',
           'cloudDirectoryCreationAllowed':not verify_recovery,
           'kitUpdateAndIndependentCopyRequired':True,'otherComputerReauthorization':'NOT_YET_VERIFIED',
           'backupUploads':0,'cloudRestore':'NOT_PERFORMED','schedulerInstalled':False}
    atomic_json(root/'preflight.json',proof)
    # Keep scheduling/upload OFF. Exact sources and fresh CI must be checked
    # after the owner has saved the UPDATED independent Recovery Kit.
    # Windows Python 3.13 mode 0700 uses OWNER RIGHTS instead of our explicit
    # owner SID ACL. Inherit from the already verified private connection root.
    state=root/'state';state.mkdir(mode=0o777 if os.name == 'nt' else 0o700)
    private_windows_path(state)
    profile={'managedBy':'comic-diary-offsite-v1','enabled':False,
             'pcRoot':str(Path.home()/'Backups/ComicDiary'),
             'legacyRoot':str(Path.home()/'Documents/Dracoteka-Archives/INFRA-LEGACY-01-2026-12-03'),
             'stateRoot':str(state),'pythonExe':sys.executable,'rcloneExe':str(exe),
             'rcloneSha256':RCLONE_SHA,'encryptedRcloneConfig':str(config),
             'configPassDpapiFile':str(protected),'cryptRemote':'dracoteka-crypt:',
             'quotaRemote':'dracoteka-drive:','storageId':values['storageId'],
             'maxRepositoryBytes':12*1024**3,'quotaReserveBytes':512*1024**2,
             'receiptTransportEnabled':False}
    atomic_json(root/'profile.json',profile)
    mark('COMPLETE_PREFLIGHT_ONLY')
    return proof


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rclone-exe',required=True);parser.add_argument('--state-root',required=True)
    parser.add_argument('--resume-existing',action='store_true')
    parser.add_argument('--verify-recovery',action='store_true')
    args=parser.parse_args()
    raw=sys.stdin.buffer.read(32769)
    if len(raw)>32768: raise Refused('OWNER_INPUT_TOO_LARGE')
    values=material(json.loads(raw))
    root=Path(args.state_root).absolute()
    result=setup(Path(args.rclone_exe).absolute(),root,values,args.resume_existing,args.verify_recovery)
    print(json.dumps(result))


if __name__=='__main__':
    try: main()
    except Exception as error:
        # Never reflect token responses, config text, values or exception text.
        print(json.dumps(failure(error)))
        sys.exit(1)
