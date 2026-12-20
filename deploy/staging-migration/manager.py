"""G3 staging-only, same-schema deployment gate. No migrations, seeds or pruning.

This is a new host contract; its receipts deliberately do not impersonate V1 CI.
Only a root-approved SHA/digest pair can run. Unknown future versions fail closed.
"""
import argparse
import fcntl
import gzip
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import time

ROOT = Path('/opt/dracoteka-staging')
PROJECT = 'dracoteka-staging'
REPO = 'ghcr.io/flawden/comic-diary-stage'
DB = 'sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73'
NGINX = 'sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3'


def pair(sha, digest):
    if not re.fullmatch('[a-f0-9]{40}', sha or '') or not re.fullmatch('sha256:[a-f0-9]{64}', digest or ''):
        raise ValueError('INVALID_IDENTITY')
    return {'sha': sha, 'digest': digest}


def run(args, **kw):
    p = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=300, **kw)
    if p.returncode:
        raise RuntimeError('STAGING_COMMAND_FAILED')  # no raw runtime/SQL/credential output
    return p.stdout


def compose(args, digest, **kw):
    return run(['docker', 'compose', '--project-name', PROJECT, '--env-file', str(ROOT/'stage.env'),
                '-f', str(ROOT/'compose.yml'), *args], env={**os.environ, 'STAGE_IMAGE': digest}, **kw)


def state():
    if os.geteuid() != 0 or ROOT.is_symlink() or (ROOT/'G3_OWNED').read_text() != 'staging-preparation-v1\n':
        raise ValueError('WRONG_SCOPE')
    for path in [ROOT, ROOT/'bin', ROOT/'approved.json', ROOT/'compose.yml', ROOT/'stage.env']:
        if path.is_symlink() or path.stat().st_uid != 0 or path.stat().st_mode & 0o022:
            raise ValueError('UNTRUSTED_GATE_FILE')
    value = json.loads((ROOT/'approved.json').read_text())
    pair(value['sha'], value['digest'])
    if value.get('schemaMigrationsAllowed') is not False:
        raise ValueError('SCHEMA_CHANGE_NOT_APPROVED')
    return value


def schema_probe(digest, prospective=False):
    source = r"""const assert=require('node:assert/strict'),{Client}=require('pg'),fs=require('fs'),crypto=require('crypto');
    (async()=>{const c=new Client({connectionString:process.env.DATABASE_URL});await c.connect();try{
    assert.equal(process.env.COMIC_DIARY_DEPLOYMENT_ENV,'staging');
    for(const[k,v]of Object.entries(process.env))if(/^(AUTH_|REGISTRATION_|PASSWORD_RESET_)/.test(k)&&/(_ENABLED|_READY|_VERIFIED)$/.test(k))assert.equal(v,'false');
    assert.ok(!process.env.RESEND_API_KEY);await c.query('BEGIN READ ONLY');
    const rows=(await c.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id')).rows;
    const journal=JSON.parse(fs.readFileSync('drizzle/meta/_journal.json')).entries;assert.equal(rows.length,journal.length);
    rows.forEach((r,i)=>assert.equal(r.hash,crypto.createHash('sha256').update(fs.readFileSync('drizzle/'+journal[i].tag+'.sql')).digest('hex')));
    for(const t of ['activation_mail_dispatch_control','password_reset_mail_dispatch_control'])assert.equal((await c.query('SELECT enabled FROM '+t+' WHERE id=1')).rows[0].enabled,false);
    await c.query('ROLLBACK');console.log(JSON.stringify({migrations:rows.length,historicalHashesMatch:true,mailDisabled:true}));
    }finally{await c.end()}})().catch(()=>process.exit(1));"""
    args=['run','--rm','--no-deps','-T','app','node','-e',source] if prospective else ['exec','-T','app','node','-e',source]
    return json.loads(compose(args, digest))


def probe(approved):
    digest = approved['digest']
    info = json.loads(run(['docker', 'inspect', PROJECT+'-app-1']))[0]
    if info['Image'] != digest or info['Config']['Labels']['com.docker.compose.project'] != PROJECT:
        raise ValueError('CONTAINER_IDENTITY_MISMATCH')
    health = json.loads(compose(['exec','-T','app','node','-e',
        "fetch('http://127.0.0.1:3000/api/health/ready').then(r=>r.json()).then(v=>console.log(JSON.stringify(v)))"], digest))
    if health['status'] != 'ready' or health['commit'] != approved['sha']:
        raise ValueError('APPLICATION_NOT_READY')
    files = ['compose.yml','nginx.conf','bin/manager.py','bin/ssh_entry.py','bin/verify_image_archive.py','bin/image_delivery.py']
    ingress_probe()
    return {'contract':'DRACOTEKA_G3_STAGE_V1','status':'PASS',**pair(approved['sha'],digest),
            **schema_probe(digest),'scope':'staging','releaseHold':True,'publicCutoverApproved':False,
            'privateIngress':True,'secureLoginAndAuthenticatedPages':True,'basicAuthIngress':True,
            'legacyCIReceiptCompatible':False,'migrationsExecuted':False,'seedExecuted':False,
            'hostConfigHashes':{p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in files}}


def ingress_probe():
    import base64,http.cookiejar,ssl,urllib.request,urllib.error
    origin='https://stage.dracoteka.com';local='https://127.0.0.1:18084'
    cookies=http.cookiejar.CookieJar()
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),
        urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=str(ROOT/'tls/cert.pem'))),
        urllib.request.HTTPCookieProcessor(cookies))
    def request(path,data=None):
        return urllib.request.Request(local+path,data=data,headers={'Host':'stage.dracoteka.com',
            'Origin':origin,'Content-Type':'application/json'})
    credentials=json.loads((ROOT/'credentials.json').read_text())
    with opener.open(request('/api/auth/login',json.dumps({'email':'reader@stage.invalid','password':credentials['readerPassword']}).encode()),timeout=20) as response:
        if response.status!=200 or not any(c.name=='comic_diary_session' and c.secure for c in cookies):raise ValueError('SECURE_LOGIN_FAILED')
    try:
        for path in ['/account','/library','/comics/stage-demo']:
            with opener.open(request(path),timeout=20) as response:
                if response.status!=200 or response.url!=local+path or b'STAGE' not in response.read():raise ValueError('AUTHENTICATED_PAGE_FAILED')
    finally:
        with opener.open(request('/api/auth/logout',b''),timeout=15):pass
    access=json.loads((ROOT/'access-credentials.json').read_text())
    auth='Basic '+base64.b64encode((access['username']+':'+access['password']).encode()).decode()
    front=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    def front_request(path,authorization=None):
        return urllib.request.Request('http://127.0.0.1:18085'+path,headers={'Host':'stage.dracoteka.com',
            'X-Forwarded-Proto':'https',**({'Authorization':authorization} if authorization else {})})
    for path in ['/','/login','/api/health/ready','/api/auth/login','/media/avatar/example','/_next/static/example.js']:
        for value in [None,'Basic aW52YWxpZDppbnZhbGlk']:
            try:front.open(front_request(path,value),timeout=10);raise ValueError('BASIC_AUTH_BYPASS')
            except urllib.error.HTTPError as error:
                if error.code!=401 or error.headers.get('WWW-Authenticate')!='Basic realm="Comic Diary Stage"':raise ValueError('BASIC_AUTH_CHALLENGE_FAILED')
    with front.open(front_request('/login',auth),timeout=10) as response:
        if response.status!=200 or b'STAGE' not in response.read():raise ValueError('BASIC_AUTH_VALID_LOGIN_FAILED')


def preserve_images(approved):
    """Version-keyed, append-only binary preservation before any app reconciliation.

    Future root-approved versions automatically get a new archive. Off-host receipt
    is separately required for a version change; local presence alone is not DR.
    """
    images = [approved['digest'], DB, NGINX]
    archive_root = ROOT/'image-archives'/approved['sha']
    proof = archive_root/'VERIFIED.json'
    if proof.exists():
        value = json.loads(proof.read_text())
        path = archive_root/'images.tar.gz'
        with path.open('rb') as stream: archive_hash=hashlib.file_digest(stream,'sha256').hexdigest()
        if value.get('imageIds') != images or archive_hash != value['gzipSHA256']:
            raise ValueError('EXISTING_IMAGE_ARCHIVE_CORRUPT')
        return value
    archive_root.mkdir(mode=0o700,parents=True,exist_ok=False)
    path = archive_root/'images.tar.gz'
    p = subprocess.Popen(['docker','image','save',*images],stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    with gzip.open(path,'wb',compresslevel=1) as output:
        while block := p.stdout.read(1024*1024): output.write(block)
    if p.wait(timeout=300): raise RuntimeError('IMAGE_EXPORT_FAILED')
    spec=importlib.util.spec_from_file_location('archive_verify',ROOT/'bin/verify_image_archive.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    value={**module.verify(path,images),'imageIds':images,'offHostVerified':False}
    proof.write_text(json.dumps(value,indent=2));os.chmod(proof,0o600)
    return value


def deploy(approved, sha, digest):
    if pair(sha,digest) != pair(approved['sha'],approved['digest']):
        raise ValueError('VERSION_NOT_ROOT_APPROVED_NO_PULL_NO_MIGRATION')
    available=next(int(line.split()[1])*1024 for line in Path('/proc/meminfo').read_text().splitlines() if line.startswith('MemAvailable:'))
    if available<650*1024**2 or shutil.disk_usage(ROOT).free<22*1024**3:
        raise ValueError('HOST_HEADROOM_REQUIRED_20G_RESERVE_PLUS_2G_WORKSPACE')
    current=json.loads((ROOT/'release.json').read_text())
    image=json.loads(run(['docker','image','inspect',digest]))[0]
    env=dict(x.split('=',1) for x in image['Config']['Env'])
    if image['Id']!=digest or env.get('COMIC_DIARY_BUILD_SHA')!=sha:raise ValueError('APPROVED_IMAGE_PROVENANCE_MISMATCH')
    preserve_images(approved)
    # Delivery is fail-closed: do not reconcile if off-host binary/runtime escrow fails.
    run(['python3',str(ROOT/'bin/image_delivery.py')])
    receipt=ROOT/'image-archives'/sha/'OFFHOST-VERIFIED.json'
    if not receipt.is_file() or json.loads(receipt.read_text()).get('imageIds') != [digest, DB, NGINX]:
        raise ValueError('OFFHOST_BINARY_CONFIRMATION_REQUIRED')
    # Existing version must remain healthy and historical schema must match.
    # Future upgrades need a separately reviewed same-schema approval, never auto migration.
    schema_probe(current['digest'])
    if current['digest']!=digest:schema_probe(digest,prospective=True)
    # Single writer on this isolated target: stop only its own application/proxy
    # before the DB/media checkpoint. Failure leaves it closed for operator review.
    compose(['stop','proxy','app'],current['digest'])
    backup=ROOT/'backups'/time.strftime('before-reconcile-%Y%m%dT%H%M%SZ',time.gmtime())
    backup.mkdir(mode=0o700,exist_ok=False)
    dump=compose(['exec','-T','db','pg_dump','-U','comic_stage','-d','comic_diary_stage','-Fc','--no-owner','--no-acl'],current['digest'])
    (backup/'database.dump').write_bytes(dump)
    compose(['exec','-T','db','pg_restore','--list'],current['digest'],input=dump)
    info=json.loads(run(['docker','volume','inspect',PROJECT+'_stage_media']))[0]
    if info['Labels'].get('com.docker.compose.project') != PROJECT:raise ValueError('WRONG_MEDIA_VOLUME')
    media=Path(info['Mountpoint'])
    with tarfile.open(backup/'media.tar.gz','w:gz') as archive:
        for path in sorted(media.rglob('*')):
            if path.is_symlink():raise ValueError('MEDIA_SYMLINK_REFUSED')
            if path.is_file():archive.add(path,arcname=path.relative_to(media).as_posix(),recursive=False)
    (backup/'SHA256SUMS').write_text(''.join(hashlib.sha256((backup/name).read_bytes()).hexdigest()+'  '+name+'\n' for name in ['database.dump','media.tar.gz']))
    compose(['up','-d','--wait','--no-build','--pull','never','db','app','proxy'],digest)
    result=probe(approved)
    (ROOT/'release.json').write_text(json.dumps(pair(sha,digest)))
    return {**result,'binaryArchiveVerified':True,'snapshotPreserved':backup.name}


def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('action',choices=['probe','deploy']);p.add_argument('sha',nargs='?');p.add_argument('digest',nargs='?');a=p.parse_args()
    approved=state()
    if a.action=='probe' and (a.digest or (a.sha and a.sha!=approved['sha'])):raise ValueError('PROBE_IDENTITY_MISMATCH')
    with (ROOT/'operation.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        print(json.dumps(deploy(approved,a.sha,a.digest) if a.action=='deploy' else probe(approved)))


if __name__=='__main__':
    try:main()
    except Exception as error:
        print('G3_STAGE_STOP_'+type(error).__name__,file=__import__('sys').stderr);raise SystemExit(1)
