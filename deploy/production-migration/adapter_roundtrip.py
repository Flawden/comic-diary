"""Manual closed adapter generation: encrypted upload/readback + actual clean DB restore."""
import hashlib,json,os,subprocess,sys,tarfile,time
from pathlib import Path
sys.path.insert(0,'/opt/dracoteka-backup/tools')
from cloud_seed import configuration,run
ROOT=Path('/opt/dracoteka-production')


def command(args,**kw):
    p=subprocess.run(args,capture_output=True,timeout=180,**kw)
    if p.returncode:
        (ROOT/'preserved/adapter-roundtrip-private.stderr').write_bytes(p.stderr)
        raise RuntimeError('ADAPTER_ROUNDTRIP_FAILED')
    return p.stdout


def main():
    os.umask(0o077)
    assert not Path('/etc/dracoteka-backup/PRODUCTION_AUTHORITY_APPROVED.json').exists()
    root=Path('/opt/dracoteka-backup/pc-validation/production')
    name=json.loads((root/'last-success.json').read_text())['backup']
    source=root/name
    assert json.loads((source/'backup.json').read_text())['sourceMode']=='closed-validation'
    proof=ROOT/'preserved'/('adapter-roundtrip-'+name+'.json');assert not proof.exists()
    c,env,common=configuration('production')
    hashes={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in source.iterdir()}
    assert len(hashes)==7
    out,seconds=run(common+['backup','--host','dracoteka-g4-adapter-validation','--tag','production','--tag','closed-validation-not-authoritative',str(source)],env,'g4-adapter-upload')
    snapshot=next(json.loads(l)['snapshot_id'] for l in out.splitlines() if json.loads(l).get('message_type')=='summary')
    target=ROOT/'adapter-cloud-readback'/name;target.mkdir(mode=0o700,parents=True)
    started=time.monotonic()
    for n,h in hashes.items():
        raw,_=run(common+['dump',snapshot,str(source/n)],env,'g4-adapter-dump-'+n)
        assert hashlib.sha256(raw).hexdigest()==h
        (target/n).write_bytes(raw)
    manifest=json.loads((target/'media-manifest.json').read_text());seen=set()
    with tarfile.open(target/'media.tar.gz','r:gz') as archive:
        for item in archive:
            assert item.isfile() and item.name in manifest and item.name not in seen
            assert hashlib.file_digest(archive.extractfile(item),'sha256').hexdigest()==manifest[item.name]
            seen.add(item.name)
    assert seen==set(manifest)
    room=Path(json.loads((ROOT/'preserved/g4-cloud-rehearsal.json').read_text())['room'])
    db=room.name+'-db-1';database='g4_adapter_roundtrip'
    command(['docker','exec',db,'createdb','-U','production_owner',database])
    with (target/'database.dump').open('rb') as f:
        command(['docker','exec','-i',db,'pg_restore','-U','production_owner','-d',database,'--no-owner','--no-acl','--single-transaction','--exit-on-error'],stdin=f)
    def sql(container,database,s):return command(['docker','exec','-i',container,'psql','-XAt','-v','ON_ERROR_STOP=1','-U','production_owner','-d',database],input=s.encode()).decode().strip()
    tables=[x.split('|') for x in sql(db,database,"SELECT schemaname,tablename FROM pg_tables WHERE schemaname IN ('public','drizzle') ORDER BY schemaname,tablename").splitlines()]
    assert len(tables)==39
    for schema,table in tables:
        assert schema.replace('_','').isalnum() and table.replace('_','').isalnum()
        s='SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),\'[]\'::jsonb)::text,\'UTF8\')),\'hex\') FROM "'+schema+'"."'+table+'" t'
        assert sql(db,database,s)==sql('dracoteka-production-db-1','production_restore',s)
    result={'status':'PASS','kind':'production','sourceMode':'closed-validation-not-authoritative','backupId':name,'snapshotId':snapshot,'allSevenCloudHashesMatch':True,'mediaFiles':len(seen),'actualDatabaseRestore':True,'all39TableFingerprintsMatchAdapterSource':True,'cloudBackupSeconds':seconds,'readbackAndActualRestoreSeconds':round(time.monotonic()-started,3),'authorityActivated':False,'forgetPrune':False}
    proof.write_text(json.dumps(result,indent=2));print(json.dumps(result))


if __name__=='__main__':
    try:main()
    except Exception as error:print(json.dumps({'status':'STOP','errorType':type(error).__name__}));raise SystemExit(1)
