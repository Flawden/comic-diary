#!/usr/bin/env python3
"""Synthetic local rclone crypt + PG17 recovery rehearsal, NEVER Google/VPS.

Requires an already present postgres:17-alpine image and the reviewed rclone
binary. Does not pull/build images, mount real backups or read operational keys.
"""
import argparse
import base64
import datetime as dt
import io
import json
import os
from pathlib import Path, PurePosixPath
import secrets
import subprocess
import tarfile
import time

from offsite import cycle, restore_verified
from offsite_cloud import RcloneCrypt
from offsite_model import CORE, FILES, canonical, digest_bytes, file_hash, verified_production
from test_offsite import Fixtures

LABEL = 'comic-offsite-synthetic-restore'
RCLONE_SHA256 = 'acd80683e23151e93bbe0d6ffa74d26e542ec510332f630beecb9944f8d1a623'


def command(args, data=None, check=True):
    result = subprocess.run(args, input=data, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE if 'pg_restore' in args else subprocess.DEVNULL, timeout=90)
    if check and result.returncode:
        if 'pg_restore' in args:
            # This script creates ONLY fixed synthetic SQL, never production.
            # Preserve useful fixture diagnostics without dumping any key/config.
            print(json.dumps({'syntheticPgRestoreExit': result.returncode,
                              'syntheticPgDiagnostic': result.stderr.decode(errors='replace')[:2000]}))
        raise RuntimeError('SYNTHETIC_COMMAND_FAILED')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rclone-exe', required=True)
    parser.add_argument('--proof', required=True)
    args = parser.parse_args()
    executable = Path(args.rclone_exe).absolute()
    if file_hash(executable) != RCLONE_SHA256:
        raise RuntimeError('UNREVIEWED_QA_RCLONE')
    pg_image = command(['docker', 'image', 'inspect', 'postgres:17-alpine', '--format', '{{.Id}}']).stdout.decode().strip()
    uid = command(['docker', 'run', '--rm', '--network', 'none', '--tmpfs', '/var/lib/postgresql/data',
                   '--entrypoint', 'id', pg_image, '-u', 'postgres']).stdout.decode().strip()
    if not uid.isdigit():
        raise RuntimeError('INVALID_SYNTHETIC_PG_UID')
    fixture = Fixtures(); fixture.setUp()
    root = fixture.root
    containers = []

    def remove(name):
        label = command(['docker', 'inspect', '--format', '{{ index .Config.Labels "io.dracoteka.operation" }}', name]).stdout.decode().strip()
        if label != LABEL:
            raise RuntimeError('FOREIGN_CONTAINER_REFUSED')
        command(['docker', 'rm', '-f', name])
        containers.remove(name)

    def start(role):
        name = 'comic-offsite-pg-' + role + '-' + secrets.token_hex(4)
        command(['docker', 'run', '-d', '--name', name, '--label', 'io.dracoteka.operation='+LABEL,
                 '--network', 'none', '--read-only', '--user', uid+':'+uid,
                 '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
                 '--memory', '512m', '--cpus', '0.5', '--pids-limit', '128',
                 '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,noexec,size=256m,uid='+uid+',gid='+uid,
                 '--tmpfs', '/var/run/postgresql:rw,nosuid,nodev,noexec,size=8m,uid='+uid+',gid='+uid,
                 '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=16m,mode=1777',
                 '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=offsite_synthetic', pg_image])
        containers.append(name)
        for _ in range(60):
            ready = command(['docker', 'exec', name, 'pg_isready', '-U', 'postgres', '-d', 'offsite_synthetic'], check=False)
            # Official PG entrypoint briefly runs a temporary init server.
            # Do not mistake its successful pg_isready for the final process.
            pid_one = command(['docker', 'exec', name, 'cat', '/proc/1/comm'], check=False)
            if ready.returncode == 0 and pid_one.stdout.strip() == b'postgres':
                break
            time.sleep(0.5)
        else:
            raise RuntimeError('SYNTHETIC_PG_NOT_READY')
        mounts = json.loads(command(['docker', 'inspect', '--format', '{{json .Mounts}}', name]).stdout)
        if any(m['Type'] != 'tmpfs' for m in mounts):
            raise RuntimeError('SYNTHETIC_HOST_OR_VOLUME_MOUNT_REFUSED')
        return name

    try:
        source = start('source')
        sql = b"""CREATE TABLE stories(id integer PRIMARY KEY,title text NOT NULL);
CREATE TABLE pages(id integer PRIMARY KEY,story_id integer REFERENCES stories(id),media_path text NOT NULL);
INSERT INTO stories VALUES(1,'synthetic-offsite-only');
INSERT INTO pages VALUES(1,1,'covers/first.png'),(2,1,'covers/second.png');
"""
        command(['docker', 'exec', '-i', source, 'psql', '-U', 'postgres', '-d', 'offsite_synthetic', '-v', 'ON_ERROR_STOP=1'], sql)
        dump = command(['docker', 'exec', source, 'pg_dump', '-U', 'postgres', '-d', 'offsite_synthetic',
                        '--format=custom', '--no-owner', '--no-acl']).stdout
        listing = command(['docker', 'exec', '-i', source, 'pg_restore', '--list'], dump).stdout
        # Two actual tiny PNG payloads, entirely synthetic and never production.
        png = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5N0AAAAASUVORK5CYII=')
        media = {'covers/first.png': png, 'covers/second.png': png}
        backup = fixture.backup
        (backup/'database.dump').write_bytes(dump)
        (backup/'dump-list.txt').write_bytes(listing)
        with tarfile.open(backup/'media.tar.gz', 'w:gz') as archive:
            for name, body in media.items():
                item = tarfile.TarInfo(name); item.size = len(body); item.mode = 0o600
                archive.addfile(item, io.BytesIO(body))
        (backup/'media-manifest.json').write_bytes(canonical({n:digest_bytes(b) for n,b in media.items()}))
        (backup/'backup.json').write_bytes(canonical({'managedBy':'comic-diary-backup-v1',
                                                     'scope':'SYNTHETIC_ONLY','images':{'db':pg_image}}))
        (backup/'SHA256SUMS').write_text(''.join(file_hash(backup/n)+'  '+n+'\n' for n in CORE))
        raw = {'name':backup.name,'completedAt':fixture.clock.isoformat(),
               'files':[{'name':n,'size':(backup/n).stat().st_size,'sha256':file_hash(backup/n)} for n in FILES]}
        (backup/'.verified.json').write_bytes(canonical({'managedBy':'comic-diary-windows-pull-v1','backup':raw}))
        group = verified_production(backup)
        raw_cloud = root/'ciphertext'; raw_cloud.mkdir()
        config = root/'SYNTHETIC_ONLY.conf'
        obscured = command([str(executable),'obscure','-'], (secrets.token_urlsafe(32)+'\n').encode()).stdout.decode().strip()
        config.write_text('[qa-crypt]\ntype = crypt\nremote = '+str(raw_cloud)+'\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = '+obscured+'\n')
        # Only the local QA fixture bypasses Drive profile authorization. It has
        # no Drive backend, tokens or access to any production source directory.
        cloud = RcloneCrypt.__new__(RcloneCrypt)
        cloud.exe=executable; cloud.config=config; cloud.remote='qa-crypt:'
        cloud.quota_remote='LOCAL_QA_NOT_DRIVE:'; cloud.storage='gdrive-'+'1'*16
        cloud.env={k:v for k,v in os.environ.items() if k.upper() in ('SYSTEMROOT','WINDIR','TEMP','TMP','PATH','USERPROFILE')}
        cloud.env['RCLONE_CONFIG']=str(config)
        cloud.quota=lambda:{'total':10**12,'used':0,'free':10**12}
        cloud.privacy_check=lambda:{'scope':'LOCAL_SYNTHETIC_ONLY_NO_GOOGLE_PRIVACY_CLAIM'}
        saved = cycle([group],cloud,root/'state',10**10,1024,clock=lambda:fixture.clock,sleeper=lambda _:None)
        remove(source)
        offline = root/'source-is-offline'
        if not backup.resolve().is_relative_to(root) or not offline.resolve().is_relative_to(root) or offline.exists():
            raise RuntimeError('SYNTHETIC_MOVE_OUTSIDE_FIXTURE')
        backup.rename(offline)
        record = saved['copies'][0]
        manifest_path = root/'recovered-manifest.json'
        cloud.verify_download(record['committedManifest'],len(canonical(group[0])),record['manifestSha256'],manifest_path)
        recovered_manifest = json.loads(manifest_path.read_text())
        destination = root/'recovered-from-ciphertext'
        restore_verified(recovered_manifest,cloud,destination)
        target = start('restored')
        command(['docker','exec','-i',target,'pg_restore','-U','postgres','-d','offsite_synthetic',
                 '--exit-on-error','--no-owner','--no-privileges'],(destination/'database.dump').read_bytes())
        counts = command(['docker','exec',target,'psql','-U','postgres','-d','offsite_synthetic','-At','-c',
                          'SELECT (SELECT count(*) FROM stories),(SELECT count(*) FROM pages),(SELECT count(*) FROM pg_constraint WHERE NOT convalidated)']).stdout.decode().strip()
        if counts != '1|2|0':
            raise RuntimeError('SYNTHETIC_RESTORE_DATABASE_MISMATCH')
        version = int(command(['docker','exec',target,'psql','-U','postgres','-d','offsite_synthetic','-At','-c','SHOW server_version_num']).stdout)
        if not 170000 <= version < 180000:
            raise RuntimeError('PG17_REQUIRED')
        expected_media = json.loads((destination/'media-manifest.json').read_text())
        actual = {}
        with tarfile.open(destination/'media.tar.gz','r:gz') as archive:
            for item in archive:
                name = PurePosixPath(item.name)
                if not item.isfile() or name.is_absolute() or '..' in name.parts or item.name not in expected_media:
                    raise RuntimeError('UNSAFE_RECOVERED_MEDIA')
                actual[item.name] = digest_bytes(archive.extractfile(item).read())
        if actual != expected_media:
            raise RuntimeError('MEDIA_HASH_MISMATCH')
        references = command(['docker','exec',target,'psql','-U','postgres','-d','offsite_synthetic','-At','-c',
                              'SELECT media_path FROM pages ORDER BY id']).stdout.decode().splitlines()
        if set(references) != set(actual):
            raise RuntimeError('DATABASE_MEDIA_REFERENCE_MISMATCH')
        cloud.close()
        proof = {'status':'PASS','provider':'LOCAL synthetic encrypted rclone crypt only',
                 'sourceVpsAccess':False,'realProductionData':False,'realCloudUploads':0,
                 'sourceContainerRemovedBeforeRecovery':True,'pcSourcePathUnavailableDuringRecovery':True,
                 'exactSevenFileDecryptedChecksums':'PASS','postgres17Restore':'PASS',
                 'serverVersionNum':version,'rows':{'stories':1,'pages':2,'unvalidatedConstraints':0},
                 'mediaFiles':len(actual),'databaseMediaReferences':'PASS',
                 'containersNetwork':'none','hostMounts':0,'portsPublished':0,'applicationStarted':False}
    finally:
        for name in list(containers):
            remove(name)
        fixture.tearDown()
    proof['allOwnedSyntheticContainersAndKeysRemoved']=True
    Path(args.proof).write_text(json.dumps(proof,indent=2),encoding='utf-8')
    print(json.dumps(proof))


if __name__ == '__main__':
    main()
