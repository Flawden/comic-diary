"""Bounded rclone crypt adapter: immutable writes, plaintext read-back checks.

No sync, move, deletion, public links or rclone remote-control endpoint.
Credentials are supplied only in the child environment, never command arguments.
"""
import configparser
import ctypes
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import threading

from offsite_model import encrypted_config_header, Refused, HEX, safe_file, private_windows_path


class NetworkFailure(Refused):
    pass


def encrypted_size(size):
    return 32 + size + 16 * math.ceil(size / 65536)


def read_private_directory(reader, path):
    """Read the actual child entry, not rclone's synthetic root --stat entry.

    A directory passed as the remote root to lsjson --stat has no native ID or
    metadata in rclone 1.76.0. List its parent and require one exact child instead.
    Missing permissions are UNKNOWN, never inferred private.
    """
    if not isinstance(path,str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,48}:Dracoteka-Offsite(?:/gdrive-[a-f0-9]{16})?',path):
        raise Refused('PRIVATE_DIRECTORY_OUTSIDE_REPOSITORY')
    remote,relative=path.split(':',1)
    parent,separator,name=relative.rpartition('/')
    if not separator:name=relative
    listing=reader(['lsjson',remote+':'+parent,'--dirs-only','--metadata','--original',
                    '--drive-metadata-permissions','read'],True)
    if not isinstance(listing,list) or len(listing)>10000:
        raise Refused('PRIVATE_DIRECTORY_LISTING_NOT_CONFIRMED')
    matches=[row for row in listing if isinstance(row,dict) and row.get('Name')==name and row.get('Path')==name]
    if len(matches)!=1:
        raise Refused('PRIVATE_DIRECTORY_MISSING_OR_AMBIGUOUS')
    value=matches[0]
    try:
        identifier=value['ID']
        if (value.get('IsDir') is not True or not isinstance(identifier,str)
                or not re.fullmatch(r'[A-Za-z0-9_-]{8,256}',identifier)
                or ('OrigID' in value and value['OrigID']!=identifier)):
            raise ValueError()
        permissions=value['Metadata']['permissions']
        if isinstance(permissions,str):permissions=json.loads(permissions)
        # Some responses include the owner rather than filtering it out. Owner
        # is NOT a shared grant. Every nonowner/unknown/deleted grant is refused.
        if permissions not in ([],{}):
            if (not isinstance(permissions,list) or len(permissions)!=1
                    or not isinstance(permissions[0],dict)
                    or permissions[0].get('role')!='owner' or permissions[0].get('type')!='user'
                    or permissions[0].get('deleted',False) is not False):
                raise ValueError()
    except (ValueError,TypeError,KeyError):
        raise Refused('CLOUD_ROOT_PRIVATE_PERMISSIONS_NOT_CONFIRMED') from None
    return {'id':identifier,'privateRootPermissions':'VERIFIED_NO_NONOWNER_PERMISSIONS'}


def dpapi_secret(path):
    if os.name != 'nt':
        raise Refused('WINDOWS_SECRET_ENVELOPE_REQUIRED')
    data = safe_file(path).read_bytes()
    if not 0 < len(data) < 65536:
        raise Refused('INVALID_SECRET_ENVELOPE')

    class Blob(ctypes.Structure):
        _fields_ = [('size', ctypes.c_ulong), ('data', ctypes.POINTER(ctypes.c_ubyte))]

    memory = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(memory, ctypes.POINTER(ctypes.c_ubyte)))
    output = Blob()
    crypt = ctypes.windll.crypt32
    crypt.CryptUnprotectData.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p,
                                       ctypes.c_void_p, ctypes.c_void_p,
                                       ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(Blob)]
    crypt.CryptUnprotectData.restype = ctypes.c_int
    if not crypt.CryptUnprotectData(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(output)):
        raise Refused('SECRET_ENVELOPE_UNAVAILABLE')
    try:
        return ctypes.string_at(output.data, output.size).decode('utf-8')
    finally:
        ctypes.memset(output.data, 0, output.size)
        free = ctypes.windll.kernel32.LocalFree
        free.argtypes = [ctypes.c_void_p]
        free.restype = ctypes.c_void_p
        free(output.data)


class RcloneCrypt:
    def __init__(self, profile, secret_loader=dpapi_secret):
        if profile.get('enabled') is not True:
            raise Refused('CLOUD_NOT_AUTHORIZED')
        for key in ('rcloneExe', 'encryptedRcloneConfig', 'configPassDpapiFile'):
            private_windows_path(profile[key])
        self.exe = safe_file(profile['rcloneExe'])
        if not HEX.fullmatch(profile.get('rcloneSha256', '')):
            raise Refused('RCLONE_PIN_REQUIRED')
        if hashlib.sha256(self.exe.read_bytes()).hexdigest() != profile['rcloneSha256']:
            raise Refused('RCLONE_BINARY_CHANGED')
        self.config = safe_file(profile['encryptedRcloneConfig'])
        with self.config.open('rb') as stream:
            if not encrypted_config_header(stream.read(4096)):
                raise Refused('RCLONE_CONFIG_MUST_BE_ENCRYPTED')
        self.remote = profile['cryptRemote']
        self.quota_remote = profile['quotaRemote']
        if not all(re.fullmatch(r'[A-Za-z0-9_-]{1,48}:', r) for r in (self.remote, self.quota_remote)):
            raise Refused('INVALID_REMOTE_ALIAS')
        self.storage = profile['storageId']
        if not re.fullmatch(r'gdrive-[a-f0-9]{16}', self.storage):
            raise Refused('INVALID_STORAGE_ID')
        # A minimal environment prevents unrelated rclone remotes/provider keys,
        # shell helpers and inherited proxy overrides from changing the route.
        self.env = {k: v for k, v in os.environ.items()
                    if k.upper() in ('SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'HOME', 'PATH')}
        password = secret_loader(profile['configPassDpapiFile'])
        if not isinstance(password, str) or not 16 <= len(password) <= 4096 or any(c in password for c in '\0\r\n'):
            raise Refused('INVALID_CONFIG_PASSWORD_ENVELOPE')
        self.env['RCLONE_CONFIG_PASS'] = password
        self.env['RCLONE_CONFIG'] = str(self.config)
        raw = self.json_or_text(['config', 'redacted'])
        parser = configparser.ConfigParser(interpolation=None)
        try:
            parser.read_string(raw)
            crypt = parser[self.remote[:-1]]
            drive = parser[self.quota_remote[:-1]]
            expected_root = self.quota_remote + 'Dracoteka-Offsite/' + self.storage
            valid = (crypt.get('type') == 'crypt' and crypt.get('remote') == expected_root
                     and crypt.get('filename_encryption', 'standard') == 'standard'
                     and crypt.get('directory_name_encryption', 'true') == 'true'
                     and drive.get('type') == 'drive' and drive.get('scope') == 'drive.file'
                     and not drive.get('team_drive') and not drive.get('shared_with_me', '') in ('true', '1'))
            if not valid:
                raise ValueError()
        except (ValueError, KeyError, configparser.Error):
            raise Refused('ENCRYPTION_OR_LEAST_PRIVILEGE_PROFILE_MISMATCH') from None
        self.plain_root = expected_root
        self.privacy_check()

    def privacy_check(self):
        read_private_directory(self.json_or_text,self.plain_root)
        return {'privateRootPermissions': 'VERIFIED_NO_NONOWNER_PERMISSIONS'}

    def command(self, args):
        return [str(self.exe), '--config', str(self.config), '--log-level', 'ERROR',
                '--contimeout', '15s', '--timeout', '45s', '--retries', '3',
                '--low-level-retries', '3', '--tpslimit', '2', *args]

    def json_or_text(self, args, json_result=False):
        try:
            result = subprocess.run(self.command(args), env=self.env, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, timeout=180, creationflags=(
                                        subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0))
        except (OSError, subprocess.TimeoutExpired):
            raise NetworkFailure('RCLONE_NETWORK_OR_PROCESS_FAILURE') from None
        if result.returncode or len(result.stdout) > 8 * 1024 * 1024:
            raise NetworkFailure('RCLONE_REQUEST_FAILED')
        try:
            text = result.stdout.decode('utf-8')
            return json.loads(text) if json_result else text
        except (ValueError, UnicodeError):
            raise Refused('INVALID_PROVIDER_METADATA') from None

    def quota(self):
        result = self.json_or_text(['about', self.quota_remote, '--json'], True)
        if not all(type(result.get(k)) is int and result[k] >= 0 for k in ('total', 'used', 'free')):
            raise Refused('CLOUD_QUOTA_UNKNOWN')
        return result

    def objects(self):
        rows = self.json_or_text(['lsjson', self.remote, '--recursive', '--files-only'], True)
        objects = {}
        if not isinstance(rows, list) or len(rows) > 100000:
            raise Refused('CLOUD_INVENTORY_LIMIT')
        for row in rows:
            path = row.get('Path', '')
            if path in objects or type(row.get('Size')) is not int or row['Size'] < 0:
                raise Refused('AMBIGUOUS_CLOUD_OBJECT')
            if not (re.fullmatch(r'objects/[a-f0-9]{64}', path) or re.fullmatch(
                    r'manifests/(?:backup-\d{8}T\d{6}Z-[a-f0-9]{8}|legacy-20261203)/[a-f0-9]{64}\.json', path)):
                raise Refused('UNEXPECTED_CLOUD_REPOSITORY_CONTENTS')
            objects[path] = row['Size']
        return objects

    def upload(self, path, key):
        # The controller validates the key against immutable SHA-addressed names.
        if not (re.fullmatch(r'objects/[a-f0-9]{64}', key) or re.fullmatch(
                r'manifests/(?:backup-\d{8}T\d{6}Z-[a-f0-9]{8}|legacy-20261203)/[a-f0-9]{64}\.json', key)):
            raise Refused('INVALID_DESTINATION_OBJECT')
        try:
            process = subprocess.run(self.command(['copyto', str(safe_file(path)), self.remote + key,
                                                  '--immutable', '--no-traverse',
                                                  '--drive-chunk-size', '8M', '--drive-stop-on-upload-limit']),
                                     env=self.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                     timeout=7200, creationflags=(subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0))
        except (OSError, subprocess.TimeoutExpired):
            raise NetworkFailure('UPLOAD_INTERRUPTED') from None
        if process.returncode:
            raise NetworkFailure('UPLOAD_NOT_COMMITTED')

    def verify_download(self, key, expected_size, expected_hash, destination=None):
        """Decrypt via rclone cat and hash every byte; never trust an upload exit code."""
        if not (re.fullmatch(r'objects/[a-f0-9]{64}', key) or re.fullmatch(
                r'manifests/(?:backup-\d{8}T\d{6}Z-[a-f0-9]{8}|legacy-20261203)/[a-f0-9]{64}\.json', key)):
            raise Refused('INVALID_SOURCE_OBJECT')
        if type(expected_size) is not int or expected_size < 0 or not HEX.fullmatch(expected_hash):
            raise Refused('INVALID_DOWNLOAD_EXPECTATION')
        output = None
        if destination is not None:
            path = Path(destination)
            if path.exists() or path.is_symlink():
                raise Refused('RESTORE_TARGET_EXISTS')
            output = path.open('xb')
        try:
            process = subprocess.Popen(self.command(['cat', self.remote + key]), env=self.env,
                                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                       creationflags=(subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0))
        except OSError:
            if output:
                output.close()
            raise NetworkFailure('DOWNLOAD_START_FAILED') from None
        result = {'size': 0, 'digest': hashlib.sha256(), 'error': None}

        def consume():
            try:
                for block in iter(lambda: process.stdout.read(1024 * 1024), b''):
                    result['size'] += len(block)
                    if result['size'] > expected_size:
                        raise Refused('CLOUD_OBJECT_TOO_LARGE')
                    result['digest'].update(block)
                    if output:
                        output.write(block)
            except Exception:
                result['error'] = 'CLOUD_STREAM_FAILED'
                process.kill()

        thread = threading.Thread(target=consume, daemon=True)
        thread.start()
        try:
            process.wait(timeout=7200)
            thread.join(timeout=30)
            if thread.is_alive() or result['error'] or process.returncode:
                raise NetworkFailure('CLOUD_DOWNLOAD_FAILED')
            if result['size'] != expected_size or result['digest'].hexdigest() != expected_hash:
                raise Refused('CLOUD_PLAINTEXT_CHECKSUM_MISMATCH')
            if output:
                output.flush()
                os.fsync(output.fileno())
        except subprocess.TimeoutExpired:
            process.kill()
            raise NetworkFailure('CLOUD_DOWNLOAD_TIMEOUT') from None
        finally:
            if process.poll() is None:
                process.kill()
            process.wait()
            thread.join(timeout=5)
            process.stdout.close()
            if output:
                output.close()

    def close(self):
        # The OS child environment and process memory are trust boundaries;
        # no claim of guaranteed erasure of immutable Python strings is made.
        self.env.pop('RCLONE_CONFIG_PASS', None)
