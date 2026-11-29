"""Disposable real nginx: trusted peer restoration vs untrusted direct requests.
Loopback is trusted ONLY in this fixture to model a Cloudflare TCP connection.
Production ranges never contain loopback/private networks (separate unit test).
"""
import importlib.util,json,pathlib,subprocess,tempfile,time,urllib.error,urllib.request,uuid
ROOT=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('hardening',ROOT/'harden_dracoteka.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
def command(*args):
    r=subprocess.run(args,text=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    if r.returncode:raise RuntimeError('Fixture command failed: '+r.stdout[:2000])
    return r.stdout.strip()
def main():
    suffix=uuid.uuid4().hex[:10];nginx='comic-nginx-test-'+suffix;backend='comic-backend-test-'+suffix;started=[]
    with tempfile.TemporaryDirectory(prefix='comic-nginx-') as temp:
        folder=pathlib.Path(temp)
        ranges=m.networks(ROOT/'cloudflare-ranges.json')
        # The only fixture-specific change: local traffic simulates trusted CDN.
        (folder/'realip.conf').write_text(m.render_realip(ranges+['127.0.0.1/32']))
        (folder/'peers.conf').write_text(m.render_peers(ranges+['127.0.0.1/32']))
        raw='''server { listen 8082; server_name dracoteka.com www.dracoteka.com;
location ^~ /.well-known/acme-challenge/ { root /var/www/dracoteka-acme; return 404; }
location / { return 301 https://dracoteka.com$request_uri; } }
server { listen 8080;
    server_name www.dracoteka.com;
return 301 https://dracoteka.com$request_uri; }
server { listen 8080;
    server_name dracoteka.com;
location / { proxy_pass http://127.0.0.1:18082;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $remote_addr;
} }
'''
        value=m.render_vhost(raw).replace(str(m.REALIP),'/fixture/realip.conf')
        (folder/'nginx.conf').write_text('events {}\nhttp { include /fixture/peers.conf;\n'+value+'\n}')
        try:
            command('docker','run','--rm','-d','--name',nginx,'-p','127.0.0.1::8080','--mount',f'type=bind,source={folder},target=/fixture,readonly','nginx:stable-alpine','nginx','-c','/fixture/nginx.conf','-g','daemon off;');started.append(nginx)
            port=json.loads(command('docker','inspect',nginx,'--format','{{json .NetworkSettings.Ports}}'))['8080/tcp'][0]['HostPort']
            code="require('http').createServer((q,r)=>{r.setHeader('Content-Type','application/json');r.end(JSON.stringify({real:q.headers['x-real-ip'],forwarded:q.headers['x-forwarded-for']}))}).listen(18082,'127.0.0.1')"
            command('docker','run','--rm','-d','--name',backend,'--network','container:'+nginx,'node:22-alpine','node','-e',code);started.append(backend)
            for _ in range(30):
                try:
                    # External TCP peer is not trusted, even with spoofed headers.
                    req=urllib.request.Request('http://127.0.0.1:'+port,headers={'Host':'dracoteka.com','CF-Connecting-IP':'198.51.100.9','X-Forwarded-For':'1.1.1.1'})
                    with urllib.request.urlopen(req,timeout=2) as response:raise AssertionError('Direct origin request permitted: '+str(response.status))
                except urllib.error.HTTPError as e:
                    assert e.code==403;assert e.headers.get('Strict-Transport-Security')=='max-age=86400';break
                except (OSError,urllib.error.URLError):time.sleep(.2)
            else:raise AssertionError('nginx fixture unavailable')
            outputs=[]
            for address in ['198.51.100.10','203.0.113.11']:
                script="require('http').get({hostname:'127.0.0.1',port:8080,path:'/',headers:{Host:'dracoteka.com','CF-Connecting-IP':"+json.dumps(address)+",'X-Forwarded-For':'1.1.1.1'}},r=>{let b='';r.on('data',x=>b+=x);r.on('end',()=>{console.log(r.statusCode===200?b:JSON.stringify({status:r.statusCode,body:b}));if(r.statusCode!==200)process.exitCode=2;})})"
                observed=json.loads(command('docker','exec',backend,'node','-e',script));assert observed=={'real':address,'forwarded':address};outputs.append(observed)
            assert outputs[0]!=outputs[1]
            print('NGINX_REAL_HTTP=PASS; SEPARATE_VISITOR_IPS; SPOOFED_DIRECT_PEER_DENIED; XFF_OVERWRITTEN; HSTS_PRESENT')
        finally:
            for name in reversed(started):subprocess.run(['docker','stop','-t','2',name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
if __name__=='__main__':main()
