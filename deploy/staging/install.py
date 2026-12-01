#!/usr/bin/env python3
"""Install the private, limited stage without touching production services."""
import argparse,json,os,pathlib,pwd,re,secrets,shutil,subprocess
ROOT=pathlib.Path('/opt/comic-diary-staging')

def write(path,value,mode=0o600):
    path.write_text(value);os.chmod(path,mode)

def main():
    p=argparse.ArgumentParser();p.add_argument('--public-key',required=True);p.add_argument('--ssh-user',default='flawden');p.add_argument('--public-origin',choices=['https://127.0.0.1:18084','https://stage.dracoteka.com']);args=p.parse_args()
    if os.geteuid()!=0: raise SystemExit('Root required')
    key=pathlib.Path(args.public_key).read_text().strip()
    if not re.fullmatch(r'ssh-ed25519 [A-Za-z0-9+/=]+(?: [A-Za-z0-9_.-]+)?',key): raise SystemExit('Unsupported public key')
    if not re.fullmatch(r'[a-z][a-z0-9_-]{0,30}',args.ssh_user) or args.ssh_user=='root': raise SystemExit('Invalid existing SSH user')
    account=pwd.getpwnam(args.ssh_user)
    if ROOT.is_symlink() or (ROOT.exists() and (ROOT/'MANAGED_STAGE').read_text()!='comic-diary-stage-v1\n'): raise SystemExit('Unmanaged stage path')
    ROOT.mkdir(mode=0o755,exist_ok=True);(ROOT/'bin').mkdir(mode=0o755,exist_ok=True);(ROOT/'backups').mkdir(mode=0o700,exist_ok=True)
    source=pathlib.Path(__file__).resolve().parent
    for name in ['compose.yml','nginx.conf','seed.cjs','install.py']:
        shutil.copyfile(source/name,ROOT/name);os.chmod(ROOT/name,0o644)
    for name in ['manager.py','ssh_entry.py']:
        shutil.copyfile(source/name,ROOT/'bin'/name);os.chmod(ROOT/'bin'/name,0o755)
    if not (ROOT/'stage.env').exists(): write(ROOT/'stage.env','STAGE_DB_PASSWORD='+secrets.token_hex(32)+'\n')
    if args.public_origin:
        env=(ROOT/'stage.env').read_text().splitlines()
        write(ROOT/'stage.env','\n'.join(line for line in env if not line.startswith('STAGE_PUBLIC_ORIGIN='))+'\nSTAGE_PUBLIC_ORIGIN='+args.public_origin+'\n')
    if not (ROOT/'credentials.json').exists(): write(ROOT/'credentials.json',json.dumps({'adminEmail':'admin@stage.invalid','adminPassword':secrets.token_urlsafe(32),'readerEmail':'reader@stage.invalid','readerPassword':secrets.token_urlsafe(32)}))
    access=ROOT/'access';access.mkdir(mode=0o755,exist_ok=True)
    # Never rotate an existing front-door password during a routine deployment.
    password_file=ROOT/'access-credentials.json'
    if not password_file.exists():
        write(password_file,json.dumps({'username':'stage','password':secrets.token_urlsafe(32)}))
    if not (access/'htpasswd').exists():
        password=json.loads(password_file.read_text())
        hashed=subprocess.run(['openssl','passwd','-6','-stdin'],input=password['password']+'\n',text=True,check=True,capture_output=True).stdout.strip()
        # nginx workers must read this hash; the plaintext stays root-only.
        write(access/'htpasswd',password['username']+':'+hashed+'\n',0o644)
    tls=ROOT/'tls';tls.mkdir(mode=0o700,exist_ok=True)
    if not (tls/'cert.pem').exists():
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','365','-subj','/CN=Comic Diary private stage','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout',str(tls/'key.pem'),'-out',str(tls/'cert.pem')],check=True,capture_output=True)
        os.chmod(tls/'key.pem',0o600);os.chmod(tls/'cert.pem',0o644)
    write(ROOT/'MANAGED_STAGE','comic-diary-stage-v1\n')
    home=pathlib.Path(account.pw_dir);ssh=home/'.ssh'
    if ssh.is_symlink(): raise SystemExit('Symlink SSH directory refused')
    ssh.mkdir(exist_ok=True,mode=0o700);os.chown(ssh,account.pw_uid,account.pw_gid)
    authorized='restrict,command="/usr/bin/python3 /opt/comic-diary-staging/bin/ssh_entry.py" '+key+'\n'
    auth=ssh/'authorized_keys'
    if auth.is_symlink(): raise SystemExit('Symlink authorized_keys refused')
    current=auth.read_text() if auth.exists() else ''
    same_key=[line for line in current.splitlines() if key.split()[1] in line]
    if same_key and same_key!=[authorized.strip()]: raise SystemExit('Existing identity options differ; no replacement')
    if not same_key:
        with auth.open('a') as stream: stream.write(('\n' if current and not current.endswith('\n') else '')+authorized)
        os.chown(auth,account.pw_uid,account.pw_gid);os.chmod(auth,0o600)
    sudo=args.ssh_user+' ALL=(root) NOPASSWD: /usr/bin/python3 /opt/comic-diary-staging/bin/manager.py *\n'
    candidate=ROOT/'sudoers.check';write(candidate,sudo,0o440)
    subprocess.run(['visudo','-cf',str(candidate)],check=True,capture_output=True)
    dest=pathlib.Path('/etc/sudoers.d/comic-diary-stage')
    previous='comic-stage ALL=(root) NOPASSWD: /usr/bin/python3 /opt/comic-diary-staging/bin/manager.py *\n'
    if dest.exists() and dest.read_text() not in (sudo,previous): raise SystemExit('Unmanaged sudo rule')
    write(dest,sudo,0o440);candidate.unlink()
    write(pathlib.Path('/etc/systemd/system/comic-diary-stage-guard.service'),'[Unit]\nDescription=Pause Comic Diary stage on host pressure\n[Service]\nType=oneshot\nExecStart=/usr/bin/python3 /opt/comic-diary-staging/bin/manager.py watch\n',0o644)
    write(pathlib.Path('/etc/systemd/system/comic-diary-stage-guard.timer'),'[Unit]\nDescription=Staging host pressure guard\n[Timer]\nOnBootSec=60s\nOnUnitActiveSec=30s\n[Install]\nWantedBy=timers.target\n',0o644)
    subprocess.run(['systemctl','daemon-reload'],check=True)
    subprocess.run(['systemctl','enable','--now','comic-diary-stage-guard.timer'],check=True,capture_output=True)
    print('STAGING_GATE_INSTALLED; NO_APP_START; NO_PRODUCTION_OR_AUTH_CHANGES; PRIVATE_CREDENTIALS='+str(ROOT/'credentials.json'))

if __name__=='__main__': main()
