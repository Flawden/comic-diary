"""Prepare private G4 ingress and an inactive live Compose template; never publishes ports."""
import ipaddress,json,os,pathlib,subprocess
ROOT=pathlib.Path('/opt/dracoteka-production')
PRIVATE=pathlib.Path('/etc/dracoteka-production')


def main():
    os.umask(0o077)
    assert not pathlib.Path('/etc/dracoteka-backup/PRODUCTION_AUTHORITY_APPROVED.json').exists()
    compose=ROOT/'compose.closed.yml';text=compose.read_text()
    assert '\n  proxy:\n' not in text
    (ROOT/'preserved/compose.before-private-ingress.yml').write_text(text)
    network=json.loads(subprocess.check_output(['docker','network','inspect','dracoteka-production_closed']))[0]
    gateway=network['IPAM']['Config'][0]['Gateway'];assert ipaddress.ip_address(gateway).version==4
    config=(ROOT/'bin/nginx.template.conf').read_text().replace('GATEWAY_PLACEHOLDER',gateway)
    (ROOT/'nginx.closed.conf').write_text(config);(ROOT/'nginx.closed.conf').chmod(0o644)
    subprocess.run(['openssl','req','-x509','-newkey','rsa:3072','-nodes','-days','30','-keyout',str(PRIVATE/'closed-proxy-key.pem'),'-out',str(PRIVATE/'closed-proxy-cert.pem'),'-subj','/CN=dracoteka.com','-addext','subjectAltName=DNS:dracoteka.com'],check=True,capture_output=True)
    os.chown(PRIVATE/'closed-proxy-key.pem',996,996);(PRIVATE/'closed-proxy-key.pem').chmod(0o400)
    (PRIVATE/'closed-proxy-cert.pem').chmod(0o444)
    proxy="""  proxy:
    image: sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
    pull_policy: never
    restart: 'no'
    user: '996:996'
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    entrypoint: [nginx]
    command: [-g, 'daemon off;']
    mem_limit: 32m
    cpus: 0.25
    pids_limit: 32
    tmpfs: ['/tmp:rw,noexec,nosuid,nodev,size=8m,uid=996,gid=996']
    volumes:
      - /opt/dracoteka-production/nginx.closed.conf:/etc/nginx/nginx.conf:ro
      - /etc/dracoteka-production/closed-proxy-cert.pem:/etc/nginx/g4-cert.pem:ro
      - /etc/dracoteka-production/closed-proxy-key.pem:/etc/nginx/g4-key.pem:ro
    networks: [closed]
    logging: {driver: json-file, options: {max-size: 10m, max-file: '3'}}
"""
    text=text.replace('\nnetworks:\n','\n'+proxy+'networks:\n',1)
    compose.write_text(text)
    # Pending template is never referenced by running services. Activation is a
    # separate live-window action after source fence and final data restore.
    live=text.replace("restart: 'no'",'restart: unless-stopped')
    a=live.index('    environment:\n',live.index('\n  app:\n'));b=live.index('    mem_limit:',a)
    live=live[:a]+"    environment:\n      READER_MVP_ENABLED: 'false'\n      READER_STORAGE: disabled\n      CD07_ISOLATED_RESTORE: 'false'\n      AUTH_ACTIVATION_WORKER_ENABLED: 'false'\n      AUTH_RECOVERY_WORKER_ENABLED: 'false'\n      AUTH_ACTIVATION_DISPATCH_ENABLED: 'false'\n      AUTH_RECOVERY_DISPATCH_ENABLED: 'false'\n      AUTH_BETA_INVITATION_DISPATCH_ENABLED: 'false'\n      AUTH_ACTIVATION_RESEND_CONFIG_READY: 'false'\n      AUTH_RECOVERY_RESEND_CONFIG_READY: 'false'\n      PASSWORD_RESET_REQUEST_MAIL_READY: 'false'\n"+live[b:]
    live=live.replace('env_file: /etc/dracoteka-production/app.closed.env','env_file: [/etc/dracoteka-production/app.live.pending.env, /etc/dracoteka-production/activation.approved.env]').replace('prod_media:/app/data/media:ro','prod_media:/app/data/media')
    appstart=live.index('\n  app:\n');proxyat=live.index('\n  proxy:\n')
    live=live[:appstart]+live[appstart:proxyat].replace('networks: [closed]','networks: [closed, egress]')+live[proxyat:]
    live=live.replace('  proxy:\n','  proxy:\n    ports: [127.0.0.1:18082:8081, 127.0.0.1:18083:8080]\n',1)
    live=live.replace('networks:\n  closed:', 'networks:\n  egress: {}\n  closed:',1)
    (ROOT/'compose.live.pending.yml').write_text(live)
    cmd=['docker','compose','-p','dracoteka-production','-f',str(compose)]
    for candidate in [compose, ROOT/'compose.live.pending.yml']:
        result=subprocess.run(['docker','compose','-p','dracoteka-production','-f',str(candidate),'config','--no-env-resolution','--quiet'],capture_output=True)
        if result.returncode:
            (ROOT/'preserved/ingress-config-private.stderr').write_bytes(result.stderr)
            compose.write_text((ROOT/'preserved/compose.before-private-ingress.yml').read_text())
            raise RuntimeError('INGRESS_TEMPLATE_REJECTED_BEFORE_START')
    result=subprocess.run(cmd+['up','-d','--no-deps','proxy'],capture_output=True)
    if result.returncode:
        (ROOT/'preserved/ingress-start-private.stderr').write_bytes(result.stderr)
        raise RuntimeError('PRIVATE_PROXY_START_FAILED')
    print(json.dumps({'status':'PRIVATE_PROXY_STARTED_PENDING_TLS_PROBE','closedPortsPublished':False,'liveTemplateActivated':False,'productionAuthority':False}))


if __name__=='__main__':main()
