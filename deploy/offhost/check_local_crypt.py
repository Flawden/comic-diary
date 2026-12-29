"""Local synthetic crypt integration; no Drive calls or operational credentials."""
import argparse
import sys, pathlib, subprocess, secrets, os, json
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from test_offsite import Fixtures
from offsite_cloud import RcloneCrypt, NetworkFailure
from offsite_model import canonical, digest_bytes, file_hash
from offsite import cycle, restore_verified

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--rclone-exe', required=True)
parser.add_argument('--proof', required=True)
args = parser.parse_args()
exe = pathlib.Path(args.rclone_exe).resolve()
assert file_hash(exe) == 'acd80683e23151e93bbe0d6ffa74d26e542ec510332f630beecb9944f8d1a623', 'unreviewed_rclone'
fixture = Fixtures(); fixture.setUp(); qa = fixture.root
proof = {}; stage = 'setup'
try:
    raw = qa / 'ciphertext'; raw.mkdir()
    raw_long = pathlib.Path('\\\\?\\' + str(raw.resolve())) if os.name == 'nt' else raw
    config = qa / 'synthetic-only-rclone.conf'
    secret = secrets.token_urlsafe(32)
    r = subprocess.run([str(exe), 'obscure', '-'], input=(secret+'\n').encode(), capture_output=True, check=True)
    config.write_text('[qa-crypt]\ntype = crypt\nremote = '+str(raw)+'\nfilename_encryption = standard\ndirectory_name_encryption = true\npassword = '+r.stdout.decode().strip()+'\n', encoding='utf-8')
    cloud = RcloneCrypt.__new__(RcloneCrypt)
    cloud.exe = exe; cloud.config = config; cloud.remote = 'qa-crypt:'
    cloud.quota_remote = 'LOCAL_QA_NOT_DRIVE:'; cloud.storage = 'gdrive-'+'1'*16
    cloud.env = {k:v for k,v in os.environ.items() if k.upper() in ('SYSTEMROOT','WINDIR','TEMP','TMP','PATH','USERPROFILE')}
    cloud.env['RCLONE_CONFIG'] = str(config)
    cloud.quota = lambda: {'total':10**12, 'used':0, 'free':10**12}
    cloud.privacy_check = lambda: {'scope':'LOCAL_SYNTHETIC_ONLY_NO_GOOGLE_PRIVACY_CLAIM'}
    count = {'uploads':0}; upload = cloud.upload
    def counted(path,key):
        count['uploads'] += 1
        return upload(path,key)
    cloud.upload = counted
    stage = 'full_cycle'
    result = cycle([fixture.group],cloud,qa/'state',10**10,1024,clock=lambda:fixture.clock,sleeper=lambda _:None)
    assert result['status']=='PASS' and count['uploads']==8, 'cycle_and_count'
    stage = 'raw_ciphertext'
    files = [p for p in raw_long.rglob('*') if p.is_file()]
    assert len(files)==8, 'ciphertext_count_'+str(len(files))
    assert all(b'synthetic-' not in p.read_bytes() and b'comic-diary-backup-v1' not in p.read_bytes() for p in files), 'plaintext_leak'
    names = {r['name'] for r in fixture.group[0]['files']}
    assert all(not any(part in names or part in ('objects','manifests') for part in p.relative_to(raw_long).parts) for p in files), 'filename_leak'
    stage = 'restore'
    restore = qa/'isolated-restore'
    assert restore_verified(fixture.group[0],cloud,restore)['status']=='PASS'
    for row in fixture.group[0]['files']:
        assert file_hash(restore/row['name'])==row['sha256']
    stage = 'repeat_cycle'
    cycle([fixture.group],cloud,qa/'state',10**10,1024,clock=lambda:fixture.clock,sleeper=lambda _:None)
    assert count['uploads']==8
    stage = 'ciphertext_tamper'
    commit = result['copies'][0]['committedManifest']
    listing = cloud.json_or_text(['lsjson',cloud.remote,'--recursive','--files-only','--encrypted'],True)
    entry = next(r for r in listing if r['Path']==commit)
    cipher = raw_long/entry['EncryptedPath']
    assert cipher.resolve().is_relative_to(raw_long.resolve())
    body = bytearray(cipher.read_bytes()); body[40] ^= 1; cipher.write_bytes(body)
    rejected = False
    try:
        cloud.verify_download(commit,len(canonical(fixture.group[0])),digest_bytes(canonical(fixture.group[0])))
    except NetworkFailure:
        rejected = True
    assert rejected, 'corruption_not_rejected'
    cloud.close()
    proof = {'status':'PASS','provider':'LOCAL synthetic rclone crypt ONLY, not Google Drive',
             'rcloneVersion':'1.76.0','actualProductionDataUsed':False,'realCloudUploads':0,
             'encryptedPayloadFiles':len(files),'contentAndFilenameEncryption':'PASS',
             'exactSevenFileDecryptedRestoreSha256':'PASS','repeatCycleAdditionalUploads':count['uploads']-8,
             'ciphertextMacCorruptionRejected':'PASS','windowsExtendedCiphertextPathsTested':os.name=='nt',
             'productionProfileGateBypassedOnlyInsideQaFixture':True,'postgresRestore':'SEPARATE check_local_restore.py drill'}
except Exception as error:
    print(json.dumps({'status':'FAILED','stage':stage,'errorType':type(error).__name__}))
    raise
finally:
    fixture.tearDown()
assert not qa.exists()
proof['syntheticCredentialAndFixtureRemoved'] = True
pathlib.Path(args.proof).write_text(json.dumps(proof,indent=2),encoding='utf-8')
print(json.dumps(proof))
