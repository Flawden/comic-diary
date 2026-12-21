"""Production-only adaptation of accepted G3/V1 producer; no deletion or authority writes."""
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.parse import urlsplit

ROOT = Path('/opt/dracoteka-production')
MARKER = Path('/etc/dracoteka-backup/PRODUCTION_AUTHORITY_APPROVED.json')
APP = 'sha256:59eecc8955a6a38422eb093e50e8ba9e2edcbe98f0861104f42edc1983fd3a5c'
PG = 'sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73'


def inspect_source(service, compose):
    if service not in ('db','app') or compose not in (ROOT/'compose.closed.yml', ROOT/'compose.yml'):
        raise ValueError('FIXED_PRODUCTION_SOURCE_REQUIRED')
    p = subprocess.run(['docker','compose','-p','dracoteka-production','-f',str(compose),'ps','-q',service],capture_output=True,timeout=30)
    cid = p.stdout.decode().strip()
    if p.returncode or not re.fullmatch('[a-f0-9]{12,64}',cid):
        raise ValueError('ONE_PRODUCTION_CONTAINER_REQUIRED')
    info = json.loads(subprocess.check_output(['docker','inspect',cid]))[0]
    labels = info['Config']['Labels']
    env = dict(x.split('=',1) for x in info['Config']['Env'])
    if (not info['State']['Running'] or labels.get('com.docker.compose.project')!='dracoteka-production'
            or labels.get('com.docker.compose.service')!=service or info['Image']!=(PG if service=='db' else APP)):
        raise ValueError('WRONG_PRODUCTION_SOURCE_IDENTITY')
    if service=='db':
        if env.get('POSTGRES_DB')!='production_restore' or env.get('POSTGRES_USER')!='production_owner':
            raise ValueError('WRONG_PRODUCTION_DATABASE')
    else:
        u=urlsplit(env.get('DATABASE_URL',''))
        if (u.hostname!='db' or u.username!='production_runtime' or u.path!='/production_restore'
                or env.get('MEDIA_ROOT')!='/app/data/media' or env.get('COMIC_DIARY_DEPLOYMENT_ENV')!='production'):
            raise ValueError('WRONG_PRODUCTION_APPLICATION')
        mounts=[m for m in info['Mounts'] if m['Destination']=='/app/data/media']
        if len(mounts)!=1 or mounts[0].get('Name')!='dracoteka-production_media':
            raise ValueError('WRONG_PRODUCTION_MEDIA')
    return cid,info,env


def authority(closed):
    if os.geteuid()!=0:raise ValueError('ROOT_REQUIRED')
    if closed:
        if MARKER.exists():raise ValueError('CLOSED_VALIDATION_ONLY_BEFORE_AUTHORITY')
        compose=ROOT/'compose.closed.yml'
        for service in ('db','app'):
            _,info,env=inspect_source(service,compose)
            if info['HostConfig']['PortBindings']:raise ValueError('CLOSED_NO_PORTS_REQUIRED')
            if service=='app':
                if env.get('CD07_ISOLATED_RESTORE')!='true' or env.get('RESEND_API_KEY'):
                    raise ValueError('ISOLATED_NO_MAIL_REQUIRED')
                for k,v in env.items():
                    if k.startswith(('AUTH_','REGISTRATION_','PASSWORD_RESET_')) and k.endswith(('_ENABLED','_READY','_VERIFIED')) and v!='false':
                        raise ValueError('WORKERS_MUST_BE_DISABLED')
        return compose,Path('/opt/dracoteka-backup/pc-validation/production')
    if MARKER.is_symlink() or not MARKER.is_file() or MARKER.stat().st_uid!=0 or MARKER.stat().st_mode & 0o077:
        raise ValueError('PRODUCTION_AUTHORITY_NOT_APPROVED')
    m=json.loads(MARKER.read_text())
    if (m.get('approved') is not True or m.get('kind')!='production'
            or m.get('hostMachineId')!=Path('/etc/machine-id').read_text().strip()
            or m.get('project')!='dracoteka-production' or m.get('image')!=APP):
        raise ValueError('PRODUCTION_AUTHORITY_BINDING_MISMATCH')
    return ROOT/'compose.yml',Path('/opt/dracoteka-backup/production')


def main(closed=False):
    compose,root=authority(closed)
    spec=importlib.util.spec_from_file_location('accepted_backup_v1','/opt/dracoteka-backup/tools/v1_backup.py')
    v1=importlib.util.module_from_spec(spec);spec.loader.exec_module(v1)
    original=v1.write_json
    def metadata(path,data):
        if path.name in ('backup.json','SUCCESS.json','last-success.json'):
            data={**data,'kind':'production','sourceMode':'closed-validation' if closed else 'authoritative'}
        original(path,data)
    v1.write_json=metadata
    class PreserveAll(v1.Backup):
        def prune(self):return None
        def docker_id(self,service):return inspect_source(service,compose)[0]
    folder=PreserveAll(root=root,compose=compose).run()
    print(json.dumps({'status':'PASS','kind':'production','sourceMode':'closed-validation' if closed else 'authoritative',
                      'backupId':folder.name,'authorityActivated':False,'forgetPrune':False}))


if __name__=='__main__':
    try:
        if sys.argv[1:] not in ([],['--closed-validation']):raise ValueError('EXPLICIT_MODE_REQUIRED')
        main(bool(sys.argv[1:]))
    except Exception as error:
        print('PRODUCTION_BACKUP_STOP_'+type(error).__name__,file=sys.stderr);raise SystemExit(1)
