"""One-shot G4 restore into the previously approved, empty production scaffold.

No live source connection, schema migration, mail dispatch, authority or timers.
Errors and credentials stay root-private; stdout contains measurements only.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import time

ROOT = Path('/opt/dracoteka-production')
PRIVATE = Path('/etc/dracoteka-production')
BACKUP = 'backup-20261221T001958Z-d7066111'
COMPOSE = ['docker', 'compose', '-p', 'dracoteka-production', '-f', str(ROOT/'compose.closed.yml')]


def run(args, **kw):
    p = subprocess.run(args, capture_output=True, timeout=180, **kw)
    if p.returncode:
        (ROOT/'preserved/restore-private.stderr').write_bytes(p.stderr)
        raise RuntimeError('CLOSED_RESTORE_COMMAND_FAILED')
    return p.stdout


def main():
    os.umask(0o077)
    assert os.geteuid() == 0
    assert not Path('/etc/dracoteka-backup/PRODUCTION_AUTHORITY_APPROVED.json').exists()
    marker = json.loads((ROOT/'PREPARATION_ONLY.json').read_text())
    assert marker.get('authoritative') is False
    assert not (PRIVATE/'database.closed.env').exists(), 'one-shot; preserve previous attempt'
    b = ROOT/'backups'/BACKUP
    for line in (b/'SHA256SUMS').read_text().splitlines():
        h, name = line.split()
        assert name in {'database.dump','media.tar.gz','backup.json','media-manifest.json','dump-list.txt'}
        with (b/name).open('rb') as f:
            assert hashlib.file_digest(f, 'sha256').hexdigest() == h
    volumes = {}
    for name in ['dracoteka-production_pgdata', 'dracoteka-production_media']:
        v = json.loads(run(['docker','volume','inspect',name]))[0]
        assert v['Labels']['io.dracoteka.scope'] == 'production-preparation'
        path = Path(v['Mountpoint'])
        assert path.resolve().is_relative_to('/var/lib/docker/volumes') and not any(path.iterdir())
        volumes[name] = path
    assert not run(['docker','ps','-aq','--filter','label=com.docker.compose.project=dracoteka-production']).strip()
    ownerpw, runtimepw = secrets.token_hex(32), secrets.token_hex(32)
    (PRIVATE/'database.closed.env').write_text('POSTGRES_DB=production_restore\nPOSTGRES_USER=production_owner\nPOSTGRES_PASSWORD='+ownerpw+'\n')
    (PRIVATE/'app.closed.env').write_text('DATABASE_URL=postgresql://production_runtime:'+runtimepw+'@db:5432/production_restore\nCOMIC_DIARY_PUBLIC_ORIGIN=https://dracoteka.com\nMEDIA_ROOT=/app/data/media\nNEXT_TELEMETRY_DISABLED=1\nCOMIC_DIARY_DEPLOYMENT_ENV=production\nCD07_ISOLATED_RESTORE=true\n')
    started = time.monotonic()
    run(COMPOSE+['up','-d','--no-build','db'])
    db = 'dracoteka-production-db-1'
    for _ in range(60):
        if subprocess.run(['docker','exec',db,'pg_isready','-U','production_owner','-d','production_restore'],capture_output=True).returncode == 0:
            break
        time.sleep(1)
    else:
        raise RuntimeError('CLOSED_DB_NOT_READY')
    def sql(text):
        return run(['docker','exec','-i',db,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','production_owner','-d','production_restore'],input=text.encode())
    assert sql("SELECT count(*) FROM pg_tables WHERE schemaname='public';").strip() == b'0'
    t = time.monotonic()
    with (b/'database.dump').open('rb') as f:
        run(['docker','exec','-i',db,'pg_restore','-U','production_owner','-d','production_restore','--no-owner','--no-acl','--exit-on-error','--single-transaction'],stdin=f)
    dbsecs = time.monotonic()-t
    sql("CREATE ROLE production_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+runtimepw+"';\nREVOKE CREATE ON SCHEMA public FROM PUBLIC;\nGRANT CONNECT ON DATABASE production_restore TO production_runtime;\nGRANT USAGE ON SCHEMA public,drizzle TO production_runtime;\nGRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO production_runtime;\nGRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO production_runtime;\nGRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO production_runtime;\n")
    # Reuse the reviewed archive validator; only ownership differs from G1.
    import importlib.util
    spec = importlib.util.spec_from_file_location('g1_restore', ROOT/'bin/g1_restore.py')
    g1 = importlib.util.module_from_spec(spec); spec.loader.exec_module(g1)
    t = time.monotonic()
    count = g1.extract_media(b, volumes['dracoteka-production_media'])
    media = volumes['dracoteka-production_media']
    for p in [media, *media.rglob('*')]:
        os.chown(p,996,996)
    mediasecs = time.monotonic()-t
    counts = json.loads(sql("SELECT json_build_object('tables',(SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','drizzle')),'migrations',(SELECT count(*) FROM drizzle.__drizzle_migrations),'invalidConstraints',(SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND NOT convalidated),'invalidIndexes',(SELECT count(*) FROM pg_index WHERE NOT indisvalid));").splitlines()[0])
    assert counts == {'tables':39,'migrations':58,'invalidConstraints':0,'invalidIndexes':0}
    run(COMPOSE+['up','-d','--no-build','--no-deps','app'])
    result = {'status':'RESTORED_PENDING_APPLICATION_PROBES','backupId':BACKUP,'databaseRestoreSeconds':round(dbsecs,3),'mediaRestoreSeconds':round(mediasecs,3),'totalRestoreStartSeconds':round(time.monotonic()-started,3),'mediaFiles':count,'mediaHashesMatch':True,**counts,'runtimeSuperuser':False,'migrationsExecuted':False,'authoritative':False,'portsPublished':False,'mailWorkersEnabled':False}
    (ROOT/'preserved/g4-restore.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(json.dumps({'status':'STOP','errorType':type(error).__name__}))
        raise SystemExit(1)
