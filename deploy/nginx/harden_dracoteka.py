#!/usr/bin/env python3
"""Scoped origin hardening. Default read-only plan; --apply requires reviewed SHA.
No firewall, SSH, AUTH configuration, DB, keys, certificates or adjacent vhosts.
"""
import argparse, datetime, hashlib, ipaddress, json, os, pathlib, shutil, subprocess, tempfile

MARKER = '# Comic Diary Cloudflare hardening 2026-11-29'
REALIP = pathlib.Path('/etc/nginx/snippets/comic-diary-cloudflare-realip.conf')
PEERS = pathlib.Path('/etc/nginx/conf.d/comic-diary-cloudflare-peer.conf')
VHOST = pathlib.Path('/etc/nginx/sites-available/dracoteka')

def networks(source):
    values = json.loads(pathlib.Path(source).read_text())['networks']
    parsed = [ipaddress.ip_network(v, strict=True) for v in values]
    if len(parsed) < 20 or len(set(parsed)) != len(parsed) or any(not p.is_global or p.prefixlen == 0 for p in parsed):
        raise ValueError('Invalid reviewed Cloudflare networks')
    if not any(p.version == 6 for p in parsed): raise ValueError('IPv6 list required')
    return [str(p) for p in parsed]

def render_realip(ranges):
    # Keep the socket peer intact through rewrite/access checks. Forward the
    # authoritative CF header only after that peer has passed the CIDR gate.
    return MARKER+'\n# Peer remains in $remote_addr; no realip rewrite.\n'

def render_peers(ranges, trust_local_tunnel=False):
    peers=ranges+(['127.0.0.1/32','::1/128'] if trust_local_tunnel else [])
    return MARKER+'\ngeo $remote_addr $comic_diary_cloudflare_peer {\n    default 0;\n'+''.join('    '+p+' 1;\n' for p in peers)+'}\n'

def render_vhost(original):
    if MARKER in original: raise ValueError('Already hardened; inspect existing configuration')
    if original.count('proxy_pass http://127.0.0.1:18082;') != 1:
        raise ValueError('Unexpected upstream; refuse unreviewed vhost')
    value=original
    for name in ['dracoteka.com', 'www.dracoteka.com']:
        needle='    server_name '+name+';'
        if value.count(needle)!=1: raise ValueError('Expected one HTTPS block for '+name)
        value=value.replace(needle, needle+'\n\n    '+MARKER+'\n    include '+str(REALIP)+';\n    if ($comic_diary_cloudflare_peer = 0) { return 403; }\n    add_header Strict-Transport-Security "max-age=86400" always;',1)
    if 'root /var/www/dracoteka-acme;' not in value:
        raise ValueError('ACME location must be preserved')
    value=value.replace('proxy_set_header X-Real-IP $remote_addr;', 'proxy_set_header X-Real-IP $http_cf_connecting_ip;')
    value=value.replace('proxy_set_header X-Forwarded-For $remote_addr;', 'proxy_set_header X-Forwarded-For $http_cf_connecting_ip;')
    return value

def atomic_write(path, value, mode):
    fd, tmp=tempfile.mkstemp(prefix='.comic-diary-',dir=path.parent)
    try:
        with os.fdopen(fd,'w') as stream: stream.write(value); stream.flush(); os.fsync(stream.fileno())
        os.chmod(tmp,mode);os.replace(tmp,path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def main():
    p=argparse.ArgumentParser();p.add_argument('--apply',action='store_true');p.add_argument('--expected-sha256');p.add_argument('--trust-local-tunnel',action='store_true');p.add_argument('--ranges',default=str(pathlib.Path(__file__).with_name('cloudflare-ranges.json')));args=p.parse_args()
    if os.geteuid()!=0: raise SystemExit('Root required; no changes made')
    original=VHOST.read_text();digest=hashlib.sha256(original.encode()).hexdigest()
    print('VHOST_SHA256='+digest)
    tunnel_active=subprocess.run(['systemctl','is-active','--quiet','cloudflared']).returncode==0
    if tunnel_active!=args.trust_local_tunnel:
        raise SystemExit('STOP: detected tunnel topology differs from explicit --trust-local-tunnel choice; no changes')
    if MARKER in original:
        if 'proxy_set_header X-Real-IP $http_cf_connecting_ip;' not in original or not PEERS.exists() or PEERS.read_text()!=render_peers(networks(args.ranges),args.trust_local_tunnel):
            raise SystemExit('STOP: marked configuration differs from reviewed peer policy; no changes')
        print('ALREADY_HARDENED_AND_VERIFIED; no writes or reload');return
    payload={REALIP:render_realip(networks(args.ranges)),PEERS:render_peers(networks(args.ranges),args.trust_local_tunnel),VHOST:render_vhost(original)}
    if not args.apply: print('PLAN=CF_TRUST_SCOPED; ORIGINAL_PEER_GATE; HSTS_1_DAY; HTTP_ACME_PRESERVED; NGINX_RELOAD_ONLY');return
    if digest!=args.expected_sha256: raise SystemExit('STOP: reviewed vhost SHA changed; no writes')
    if any(p.exists() for p in [REALIP,PEERS]): raise SystemExit('STOP: target snippets already exist; no overwrite')
    subprocess.run(['nginx','-t'],check=True,capture_output=True)
    backup=pathlib.Path('/opt/comic-diary/backups')/('nginx-hardening-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
    backup.mkdir(mode=0o700); shutil.copyfile(VHOST,backup/'dracoteka.conf');os.chmod(backup/'dracoteka.conf',0o600)
    for path,value in payload.items(): atomic_write(path,value,0o644)
    valid=subprocess.run(['nginx','-t'],capture_output=True).returncode==0
    if not valid:
        # New configuration has NOT been loaded. Restore files only, no reload.
        atomic_write(VHOST,original,0o644);REALIP.unlink();PEERS.unlink()
        raise SystemExit('STOP: candidate config rejected; active nginx unchanged; no reload')
    subprocess.run(['systemctl','reload','nginx'],check=True)
    print('APPLIED; BACKUP='+str(backup)+'; NGINX_CONFIG=PASS; RELOAD=PASS; NO_AUTH_OR_DB_CHANGES')

if __name__=='__main__': main()
