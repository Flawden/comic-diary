#!/usr/bin/env python3
"""Root-owned, staging-only deployment gate. Never invokes production Compose."""
import argparse, fcntl, hashlib, json, os, pathlib, re, shutil, subprocess, sys, tempfile, time

ROOT=pathlib.Path('/opt/comic-diary-staging')
REPOSITORY='ghcr.io/flawden/comic-diary-stage'
SHA=re.compile(r'^[a-f0-9]{40}$')
DIGEST=re.compile(r'^sha256:[a-f0-9]{64}$')

def identity(sha,digest):
    if not SHA.fullmatch(sha) or not DIGEST.fullmatch(digest): raise ValueError('Invalid release identity')
    return REPOSITORY+'@'+digest

def available_mb():
    for line in pathlib.Path('/proc/meminfo').read_text().splitlines():
        if line.startswith('MemAvailable:'): return int(line.split()[1])/1024
    raise RuntimeError('Missing memory probe')

def command(args, **kwargs):
    kwargs.setdefault('timeout',300)
    kwargs.setdefault('stdout',subprocess.PIPE);kwargs.setdefault('stderr',subprocess.PIPE)
    result=subprocess.run(args,check=True,**kwargs)
    return result.stdout

def compose(args, image, **kwargs):
    env={**os.environ,'STAGE_IMAGE':image}
    return command(['docker','compose','--project-name','comic-diary-stage','--env-file',str(ROOT/'stage.env'),'-f',str(ROOT/'compose.yml'),*args],env=env,**kwargs)

def probe(expected=None):
    source=r"""const assert=require('node:assert/strict');(async()=>{
      assert.equal(process.env.COMIC_DIARY_DEPLOYMENT_ENV,'staging');
      assert.ok(['https://127.0.0.1:18084','https://stage.dracoteka.com'].includes(process.env.COMIC_DIARY_PUBLIC_ORIGIN));
      assert.match(process.env.DATABASE_URL,/^postgresql:\/\/comic_stage:[^@]+@db:5432\/comic_diary_stage$/);
      for(const [k,v] of Object.entries(process.env))if((k.endsWith('_ENABLED')||k.endsWith('_MAIL_READY')||k.endsWith('_SENDER_VERIFIED')||k.endsWith('_CONFIG_READY'))&&(k.startsWith('AUTH_')||k.startsWith('PASSWORD_RESET_')||k.startsWith('REGISTRATION_')))assert.equal(v,'false');
      assert.ok(!process.env.RESEND_API_KEY);assert.ok(!process.env.AUTH_ACTIVATION_OUTBOX_KEY_BASE64);assert.ok(!process.env.PASSWORD_RESET_OUTBOX_KEY_BASE64);
      const {Client}=require('pg'),fs=require('node:fs'),crypto=require('node:crypto');const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();let migrations;
      try{await db.query('BEGIN READ ONLY');const rows=(await db.query('SELECT hash FROM drizzle.__drizzle_migrations ORDER BY id')).rows;const journal=JSON.parse(fs.readFileSync('drizzle/meta/_journal.json')).entries;assert.equal(rows.length,journal.length);rows.forEach((r,i)=>assert.equal(r.hash,crypto.createHash('sha256').update(fs.readFileSync('drizzle/'+journal[i].tag+'.sql')).digest('hex')));migrations=rows.length;for(const table of ['activation_mail_dispatch_control','password_reset_mail_dispatch_control'])assert.equal((await db.query('SELECT enabled FROM '+table+' WHERE id=1')).rows[0].enabled,false);await db.query('ROLLBACK');}finally{await db.end();}
      const ready=await(await fetch('http://127.0.0.1:3000/api/health/ready')).json();assert.equal(ready.status,'ready');assert.equal(ready.commit,process.env.COMIC_DIARY_BUILD_SHA);
      const html=await(await fetch('http://127.0.0.1:3000/login')).text();assert.ok(html.includes('STAGE'));console.log(JSON.stringify({sha:ready.commit,migrations,historicalHashesMatch:true,mailDisabled:true,syntheticDatabase:true,publicOrigin:process.env.COMIC_DIARY_PUBLIC_ORIGIN}));
    })().catch(()=>process.exit(1));"""
    state=json.loads((ROOT/'release.json').read_text())
    result=json.loads(compose(['exec','-T','app','node','-e',source],identity(state['sha'],state['digest'])))
    if expected and result['sha']!=expected: raise RuntimeError('Stage SHA differs')
    # Test the actual private ingress, trusted IP normalization, and no-index header.
    import urllib.request,ssl,http.cookiejar
    context=ssl.create_default_context(cafile=str(ROOT/'tls/cert.pem'))
    cookies=http.cookiejar.CookieJar()
    opener=urllib.request.build_opener(urllib.request.HTTPSHandler(context=context),urllib.request.HTTPCookieProcessor(cookies))
    origin='https://127.0.0.1:18084'
    public_origin=result['publicOrigin']
    from urllib.parse import urlsplit
    host=urlsplit(public_origin).netloc
    def private_request(path,data=None,headers=None):
        return urllib.request.Request(origin+path,data=data,headers={'Host':host,**(headers or {})})
    with opener.open(private_request('/login'),timeout=15) as response:
        if response.status!=200 or response.headers.get('X-Robots-Tag')!='noindex, nofollow, noarchive': raise RuntimeError('Private stage ingress failed')
    credentials=json.loads((ROOT/'credentials.json').read_text())
    request=private_request('/api/auth/login',data=json.dumps({'email':'reader@stage.invalid','password':credentials['readerPassword']}).encode(),headers={'Content-Type':'application/json','Origin':public_origin})
    with opener.open(request,timeout=20) as response:
        if response.status!=200 or not any(c.name=='comic_diary_session' and c.secure for c in cookies): raise RuntimeError('Stage secure login failed')
    try:
        for path in ['/account','/comics/stage-demo','/library']:
            with opener.open(private_request(path),timeout=20) as response:
                if response.status!=200 or response.url!=origin+path or b'STAGE' not in response.read(): raise RuntimeError('Authenticated stage page failed')
    finally:
        with opener.open(private_request('/api/auth/logout',data=b'',headers={'Origin':public_origin}),timeout=15): pass
    # Exercise the separate tunnel ingress without ever sending its password to
    # production or printing it. All paths must challenge, including health/assets.
    verify_front_door()
    files={name:hashlib.sha256((ROOT/'bin'/name if name in ('manager.py','ssh_entry.py') else ROOT/name).read_bytes()).hexdigest() for name in ('compose.yml','nginx.conf','seed.cjs','manager.py','ssh_entry.py','install.py')}
    return {**result,'digest':state['digest'],'status':'PASS','privateIngress':True,'secureLoginAndAuthenticatedPages':True,'basicAuthIngress':True,'hostConfigHashes':files}

def verify_front_door():
    import base64,urllib.request,urllib.error
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    credentials=json.loads((ROOT/'access-credentials.json').read_text())
    auth='Basic '+base64.b64encode((credentials['username']+':'+credentials['password']).encode()).decode()
    for path in ['/','/login','/api/health/ready','/api/auth/login','/media/avatar/example','/_next/static/example.js']:
        for value in [None,'Basic aW52YWxpZDppbnZhbGlk']:
            request=urllib.request.Request('http://127.0.0.1:18085'+path,headers={'Host':'stage.dracoteka.com','X-Forwarded-Proto':'https',**({'Authorization':value} if value else {})})
            try: opener.open(request,timeout=15);raise RuntimeError('Stage front door bypass')
            except urllib.error.HTTPError as error:
                if error.code!=401 or error.headers.get('WWW-Authenticate')!='Basic realm="Comic Diary Stage"':raise RuntimeError('Stage front door challenge missing')
    request=urllib.request.Request('http://127.0.0.1:18085/login',headers={'Host':'stage.dracoteka.com','X-Forwarded-Proto':'https','Authorization':auth})
    with opener.open(request,timeout=15) as response:
        if response.status!=200 or b'STAGE' not in response.read():raise RuntimeError('Stage front door login failed')

def deploy(sha,digest):
    image=identity(sha,digest)
    if available_mb()<550 or shutil.disk_usage(ROOT).free<4*1024**3: raise RuntimeError('Insufficient safe host headroom')
    token=sys.stdin.buffer.read(8193).strip()
    if not token or len(token)>8192 or not re.fullmatch(rb'[A-Za-z0-9_.-]+',token): raise ValueError('Invalid registry credential')
    with tempfile.TemporaryDirectory(prefix='comic-stage-registry-',dir='/run') as cfg:
        print('STAGE_PHASE=REGISTRY_PULL',file=sys.stderr)
        env={**os.environ,'DOCKER_CONFIG':cfg}
        command(['docker','login','ghcr.io','--username','flawden','--password-stdin'],input=token,env=env)
        command(['docker','pull',image],env=env)
    # Verify provenance inside the published image before starting anything.
    print('STAGE_PHASE=IMAGE_PROVENANCE',file=sys.stderr)
    actual=command(['docker','run','--rm','--network','none','--memory','64m',image,'node','-e','process.stdout.write(process.env.COMIC_DIARY_BUILD_SHA)']).decode()
    if actual!=sha: raise RuntimeError('Image SHA mismatch')
    # Stage downtime is intentional: do not overlap old app and migrator memory.
    compose(['stop','proxy','app'],image)
    print('STAGE_PHASE=DATABASE_SQL_READINESS',file=sys.stderr)
    compose(['up','-d','--wait','db'],image)
    if available_mb()<650: raise RuntimeError('Host headroom changed; stage app remains stopped')
    backup=ROOT/'backups'/('stage-'+time.strftime('%Y%m%dT%H%M%SZ',time.gmtime())+'-'+sha+'.dump')
    print('STAGE_PHASE=BACKUP',file=sys.stderr)
    with backup.open('xb') as stream:
        os.chmod(backup,0o600)
        compose(['exec','-T','db','pg_dump','-U','comic_stage','-d','comic_diary_stage','-Fc'],image,stdout=stream)
    with backup.open('rb') as stream: compose(['exec','-T','db','pg_restore','--list'],image,stdin=stream)
    checksum=hashlib.sha256()
    with backup.open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''): checksum.update(chunk)
    print('STAGE_PHASE=MIGRATIONS',file=sys.stderr)
    compose(['run','--rm','--no-deps','media-init'],image)
    compose(['run','--rm','--no-deps','app','node','scripts/migrate-production.mjs'],image)
    print('STAGE_PHASE=APPLICATION_START',file=sys.stderr)
    compose(['up','-d','--wait','app','proxy'],image)
    print('STAGE_PHASE=SYNTHETIC_SEED',file=sys.stderr)
    compose(['exec','-T','app','node','-e',(ROOT/'seed.cjs').read_text()],image,input=(ROOT/'credentials.json').read_bytes())
    state={'sha':sha,'digest':digest,'backup':str(backup),'backupSha256':checksum.hexdigest()}
    temporary=ROOT/'release.next.json';temporary.write_text(json.dumps(state));os.chmod(temporary,0o600);temporary.replace(ROOT/'release.json')
    print('STAGE_PHASE=PRIVATE_TLS_AND_AUTHENTICATED_ACCEPTANCE',file=sys.stderr)
    result=probe(sha)
    # Only our managed staging dump names, never production backups or volumes.
    backups=sorted((ROOT/'backups').glob('stage-*.dump'),key=lambda p:p.stat().st_mtime,reverse=True)
    for old in backups[3:]:
        if not old.is_symlink() and old.parent.resolve()==(ROOT/'backups').resolve(): old.unlink()
    return {**result,'backup':str(backup),'backupSha256':state['backupSha256']}

def main():
    p=argparse.ArgumentParser();p.add_argument('action',choices=['deploy','probe','watch']);p.add_argument('sha',nargs='?');p.add_argument('digest',nargs='?');args=p.parse_args()
    if os.geteuid()!=0 or ROOT.is_symlink() or (ROOT/'MANAGED_STAGE').read_text()!='comic-diary-stage-v1\n': raise RuntimeError('Unmanaged stage root')
    if args.sha and not SHA.fullmatch(args.sha): raise ValueError('Invalid SHA')
    if args.action=='deploy' and (not args.sha or not args.digest): raise ValueError('Missing release')
    if args.action!='deploy' and args.digest: raise ValueError('Unexpected digest')
    with (ROOT/'operation.lock').open('a') as lock:
        try: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            if args.action=='watch': return
            raise
        if args.action=='watch':
            if available_mb()<250 or shutil.disk_usage(ROOT).free<2*1024**3:
                state=json.loads((ROOT/'release.json').read_text()) if (ROOT/'release.json').exists() else {'sha':'0'*40,'digest':'sha256:'+'0'*64}
                compose(['stop','proxy','app','db'],identity(state['sha'],state['digest']));print('STAGE_PAUSED_HOST_PRESSURE; PRODUCTION_UNTOUCHED')
            return
        print(json.dumps(deploy(args.sha,args.digest) if args.action=='deploy' else probe(args.sha)))
    if args.action=='deploy':
        # Locks are released first. This hook cannot trigger a deployment,
        # rollback or cleanup without Disk Guard's separate approval gate.
        guard=pathlib.Path('/usr/local/lib/comic-diary/disk-guard/guard.py')
        if guard.is_file() and not guard.is_symlink():
            try:
                result=subprocess.run(['python3',str(guard),'--run','--scope','staging'],
                    stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=240,check=False)
                print('STAGE_RETENTION_CHECK='+('PASS' if result.returncode==0 else 'DEFERRED'),file=sys.stderr)
            except Exception:
                print('STAGE_RETENTION_CHECK=DEFERRED',file=sys.stderr)

if __name__=='__main__':
    try: main()
    except Exception as error:
        print('STAGE_STOP='+type(error).__name__+'; DETAILS_SUPPRESSED; NO_RETRY_OR_ROLLBACK',file=sys.stderr);sys.exit(1)
