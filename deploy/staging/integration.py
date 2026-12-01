"""Real stage nginx: public challenge on every path; private CI stays independent."""
import base64,http.client,json,pathlib,shutil,subprocess,tempfile,time,urllib.request,urllib.error,uuid
ROOT=pathlib.Path(__file__).resolve().parent

def command(*args,input=None):
    result=subprocess.run(args,input=input,text=True,capture_output=True,timeout=120)
    if result.returncode:raise RuntimeError('Fixture command failed: '+result.stderr[:1500])
    return result.stdout.strip()

def main():
    suffix=uuid.uuid4().hex[:10];network='stage-auth-test-'+suffix;backend=network+'-app';proxy=network+'-proxy';started=[]
    openssl=shutil.which('openssl') or 'C:/Program Files/Git/usr/bin/openssl.exe'
    with tempfile.TemporaryDirectory(prefix='stage-auth-') as directory:
        folder=pathlib.Path(directory);(folder/'tls').mkdir();(folder/'access').mkdir()
        command(openssl,'req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-keyout',str(folder/'tls/key.pem'),'-out',str(folder/'tls/cert.pem'))
        hashed=command(openssl,'passwd','-6','synthetic-stage-password')
        (folder/'access/htpasswd').write_bytes(('stage:'+hashed+'\n').encode())
        shutil.copyfile(ROOT/'nginx.conf',folder/'nginx.conf')
        try:
            command('docker','network','create',network)
            code="require('http').createServer((q,r)=>{r.setHeader('Content-Type','application/json');r.end(JSON.stringify({host:q.headers.host,origin:q.headers.origin,authorization:q.headers.authorization,method:q.method}))}).listen(3000,'0.0.0.0')"
            command('docker','run','--rm','-d','--name',backend,'--network',network,'--network-alias','app','--memory','64m','--cpus','.25','node:22-alpine','node','-e',code);started.append(backend)
            command('docker','run','--rm','-d','--name',proxy,'--network',network,'--memory','24m','--cpus','.05','-p','127.0.0.1::8081',
                    '--mount',f'type=bind,source={folder}/nginx.conf,target=/etc/nginx/nginx.conf,readonly',
                    '--mount',f'type=bind,source={folder}/tls,target=/etc/stage-tls,readonly',
                    '--mount',f'type=bind,source={folder}/access,target=/etc/stage-access,readonly','nginx:stable-alpine');started.append(proxy)
            port=json.loads(command('docker','inspect',proxy,'--format','{{json .NetworkSettings.Ports}}'))['8081/tcp'][0]['HostPort']
            opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
            for attempt in range(40):
                try:
                    opener.open(urllib.request.Request('http://127.0.0.1:'+port,headers={'Host':'stage.dracoteka.com','X-Forwarded-Proto':'https'}),timeout=2)
                    raise AssertionError('Anonymous ingress accepted')
                except urllib.error.HTTPError as error:
                    assert error.code==401;break
                except OSError:
                    if attempt==39:raise
                    time.sleep(.25)
            for path in ['/','/login','/api/health/ready','/api/auth/login','/_next/static/a.js','/media/avatar/a']:
                for method in ['GET','POST']:
                    for auth in [None,'Basic aW52YWxpZDppbnZhbGlk']:
                        headers={'Host':'stage.dracoteka.com','X-Forwarded-Proto':'https',**({'Authorization':auth} if auth else {})}
                        try:opener.open(urllib.request.Request('http://127.0.0.1:'+port+path,method=method,headers=headers),timeout=5);raise AssertionError('Auth bypass')
                        except urllib.error.HTTPError as error:
                            assert error.code==401
                            assert error.headers['WWW-Authenticate']=='Basic realm="Comic Diary Stage"'
                            assert error.headers['Cache-Control']=='private, no-store'
            auth='Basic '+base64.b64encode(b'stage:synthetic-stage-password').decode()
            with opener.open(urllib.request.Request('http://127.0.0.1:'+port+'/api/auth/login',data=b'{}',headers={'Host':'stage.dracoteka.com','X-Forwarded-Proto':'https','Origin':'https://stage.dracoteka.com','Authorization':auth}),timeout=10) as response:
                assert json.load(response)=={'host':'stage.dracoteka.com','origin':'https://stage.dracoteka.com','method':'POST'}
            try:opener.open(urllib.request.Request('http://127.0.0.1:'+port,headers={'Host':'dracoteka.com','Authorization':auth}),timeout=5);raise AssertionError('Production hostname accepted')
            except urllib.error.HTTPError as error:assert error.code==421
            for protocol in [None,'http']:
                connection=http.client.HTTPConnection('127.0.0.1',int(port),timeout=5)
                connection.request('GET','/login?test=1',headers={'Host':'stage.dracoteka.com',**({'X-Forwarded-Proto':protocol} if protocol else {})})
                response=connection.getresponse()
                assert response.status==308 and response.getheader('Location')=='https://stage.dracoteka.com/login?test=1'
                assert response.getheader('WWW-Authenticate') is None
                response.read();connection.close()
            print('STAGE_AUTH_HTTP=PASS; 24_DENIALS; CORRECT_PASSWORD_ACCEPTED; AUTH_HEADER_STRIPPED; ORIGIN_PRESERVED; PRODUCTION_HOST_REJECTED')
        except Exception:
            print(subprocess.run(['docker','logs',proxy],capture_output=True,text=True,timeout=10).stderr[-2000:])
            raise
        finally:
            for name in reversed(started):subprocess.run(['docker','stop','-t','2',name],capture_output=True,timeout=20)
            subprocess.run(['docker','network','rm',network],capture_output=True,timeout=20)

if __name__=='__main__':main()
