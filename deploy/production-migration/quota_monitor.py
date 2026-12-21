"""Read-only Drive quota monitor. Separate from all backup/producer timers."""
import datetime,hashlib,json,os,subprocess,sys,uuid
from pathlib import Path
ROOT=Path('/var/lib/dracoteka-production-quota')

def write(path,value):
    tmp=path.with_suffix('.next');tmp.write_text(json.dumps(value));tmp.chmod(0o600);os.replace(tmp,path)

def level(total,used):
    if type(total) is not int or type(used) is not int or total<=0 or used<0 or used>total:raise ValueError('INVALID_QUOTA')
    return 85 if used*100>=total*85 else 70 if used*100>=total*70 else 0

def account_usage(value):
    total=value['total']
    if 'free' in value:
        free=value['free']
        if type(free) is not int or type(total) is not int or not 0<=free<=total:raise ValueError('INVALID_FREE_QUOTA')
        used=total-free
    else:used=value['used']+value.get('other',0)
    level(total,used)
    return total,used

def queue(root,event,test=False,percent=None):
    if event not in ['WARNING_70','CRITICAL_85','QUOTA_RECOVERED','QUOTA_READ_FAILED','QUOTA_READ_RECOVERED']:raise ValueError('FIXED_EVENT_ONLY')
    root.mkdir(mode=0o700,parents=True,exist_ok=True)
    item={'id':uuid.uuid4().hex,'event':event,'test':test,'percent':percent,'attempts':0,'delivered':False,'at':datetime.datetime.now(datetime.timezone.utc).isoformat()}
    write(root/(item['id']+'.json'),item);return item['id']

def observe(root,total,used,test=False):
    root.mkdir(mode=0o700,parents=True,exist_ok=True);path=root/'state.json'
    previous=json.loads(path.read_text()) if path.exists() else {'level':0}
    current=level(total,used)
    if current!=previous['level']:
        queue(root,{0:'QUOTA_RECOVERED',70:'WARNING_70',85:'CRITICAL_85'}[current],test,round(100*used/total,2))
    write(path,{'level':current,'total':total,'used':used,'checkedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()})
    return current

def flush(root,send):
    delivered=0;pending=0
    for path in sorted(root.glob('*.json')):
        if path.name in ['state.json','health.json']:continue
        if path.is_symlink():raise ValueError('SYMLINK_REFUSED')
        item=json.loads(path.read_text())
        if item['delivered']:continue
        item['attempts']+=1
        try:
            send(('TEST — ' if item['test'] else '')+'Dracoteka production backup — Google Drive quota: '+item['event']+
                 (' ('+str(item['percent'])+'%)' if item['percent'] is not None else '')+
                 '\nEvent '+item['id']+'\nАвтоматическое удаление копий отключено.')
            item['delivered']=True;delivered+=1
        except Exception:pending+=1
        write(path,item)
    return {'delivered':delivered,'pending':pending}

def fetch():
    sys.path.insert(0,'/opt/dracoteka-backup/tools')
    from restic_worker import private_file,cloud_gate
    c=json.loads(private_file('/etc/dracoteka-backup/cloud-production.json').read_text())
    if c['kind']!='production':raise ValueError('PRODUCTION_ONLY')
    cloud_gate(c)
    if hashlib.sha256(Path(c['rcloneExecutable']).read_bytes()).hexdigest()!=c['rcloneExecutableSHA256']:raise ValueError('BINARY_PIN')
    env={'PATH':'/usr/bin:/bin','HOME':'/nonexistent','GOMAXPROCS':'1','GOMEMLIMIT':'96MiB','RCLONE_CONFIG':c['rcloneConfig'],'RCLONE_CONFIG_PASS':private_file(c['rcloneConfigPasswordFile']).read_text().strip()}
    remote=c['repository'].removeprefix('rclone:').split(':',1)[0]+':'
    p=subprocess.run([c['rcloneExecutable'],'--log-level','ERROR','about',remote,'--json'],env=env,capture_output=True,timeout=90)
    if p.returncode:raise RuntimeError('QUOTA_READ_FAILED')
    return json.loads(p.stdout)

def main():
    import fcntl
    if os.geteuid()!=0:raise ValueError('ROOT_REQUIRED')
    os.umask(0o077);ROOT.mkdir(mode=0o700,exist_ok=True)
    sys.path.insert(0,'/opt/dracoteka-backup/tools');import keeper_transport as keeper
    config=keeper.read_json(Path('/etc/dracoteka-backup/telegram.json'),private=True)
    with (ROOT/'.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        health=ROOT/'health.json';old=json.loads(health.read_text()) if health.exists() else {'failed':False}
        failed=False
        try:
            v=fetch();total,used=account_usage(v);current=observe(ROOT,total,used)
            if old['failed']:queue(ROOT,'QUOTA_READ_RECOVERED')
            write(health,{'failed':False});print(json.dumps({'level':current,'total':total,'used':used}))
        except Exception:
            failed=True
            if not old['failed']:queue(ROOT,'QUOTA_READ_FAILED')
            write(health,{'failed':True})
        result=flush(ROOT,lambda text:keeper.send(config,text));print(json.dumps(result))
        if failed or result['pending']:raise SystemExit(1)

if __name__=='__main__':
    try:main()
    except Exception:print('QUOTA_MONITOR_FAILED_NO_SECRET_OUTPUT',file=sys.stderr);raise SystemExit(1)
