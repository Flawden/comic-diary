"""Synthetic filesystem and fresh-proof safety tests; no Docker/VPS/real backups."""
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import backup_rotation as r

NOW=dt.datetime(2026,12,5,12,tzinfo=dt.timezone.utc)


class RotationTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
        self.policy=self.root/'policy.json';self.lock=self.root/'.lock';self.lock.touch(mode=0o600)
        self.rows=[];self.expected={};self.now=NOW;self.calls=[]
        self.config={'managedBy':r.MANAGED,'schemaVersion':1,'enabled':True,'destructiveApproval':r.APPROVAL,
          'keepDaily':7,'proofMaxAgeSeconds':900,'protectedBaselineConfirmed':True,
          'protected':[],'pinned':[],'preDeploy':[],'restoreRequired':[]}
        for day in range(1,10):
            name=f'backup-202611{day:02d}T010000Z-{day:08x}';folder=self.root/name;folder.mkdir()
            checks={}
            for f in r.FILES:
                raw=(name+f).encode();(folder/f).write_bytes(raw);checks[f]=hashlib.sha256(raw).hexdigest()
            self.expected[name]=checks
            self.rows.append({'id':name,'completedAt':(NOW-dt.timedelta(days=10-day)).isoformat(),
                'manifestSha256':hashlib.sha256(r.canonical(checks)).hexdigest()})
        self.latest=self.rows[-1]['id'];self.save()
        self.reader=lambda identifier,sha,now:{loc:{'status':'VERIFIED','backupId':identifier,'manifestSha256':sha,'verifiedAt':now.isoformat()} for loc in ('pc','cloud')}
        def verify(folder):
            for name,digest in self.expected[folder.name].items():
                self.assertEqual(hashlib.sha256((folder/name).read_bytes()).hexdigest(),digest)
        self.verify=verify
        def inventory():return [row for row in self.rows if (self.root/row['id']).exists()],self.latest
        self.inventory=inventory
        self.writer=lambda path,value:path.write_text(json.dumps(value))
        # Unit fixtures own only this process and explicitly registered children.
        # GitHub's nonroot runner cannot inspect unrelated root processes. The
        # real root-entrypoint drill separately scans its full /proc namespace.
        self.owned_pids={os.getpid()}
        original_iterdir=Path.iterdir
        def fixture_processes(path):
            if path==Path('/proc'):return iter(Path('/proc')/str(pid) for pid in self.owned_pids)
            return original_iterdir(path)
        self.proc_patch=patch.object(r.Path,'iterdir',new=fixture_processes)
        self.proc_patch.start();self.addCleanup(self.proc_patch.stop)

    def tearDown(self):self.tmp.cleanup()
    def save(self):self.policy.write_text(json.dumps(self.config));self.policy.chmod(0o600)
    def engine(self):return r.Rotation(self.root,self.inventory,self.reader,self.verify,self.writer,
        lambda:self.now,self.policy,[self.lock],False)
    def run_rotation(self,**kw):return self.engine().run(**kw)
    def assert_hold(self,**kw):
        value=self.run_rotation(dry_run=False,**kw);self.assertEqual(value['status'],'HOLD');self.assertEqual(len(self.inventory()[0]),9);return value

    def test_exactly_one_oldest_deleted_floor_and_unknown_resources_untouched(self):
        other=self.root/'historical';other.mkdir();(other/'pinned-export').write_bytes(b'protected')
        before=self.rows[0]['id'];value=self.run_rotation(dry_run=False,only_id=before)
        self.assertEqual(value['status'],'REMOVED');self.assertEqual(value['removed'],[before]);self.assertEqual(len(self.inventory()[0]),8)
        self.assertEqual((other/'pinned-export').read_bytes(),b'protected')
        self.assertEqual(self.run_rotation(dry_run=False)['status'],'REMOVED')
        self.assertEqual(self.run_rotation(dry_run=False)['status'],'NO_CANDIDATES');self.assertEqual(len(self.inventory()[0]),7)
        audit=json.loads((self.root/'retention-history.json').read_text())
        self.assertEqual([x['backupId'] for x in audit['events']],[self.rows[0]['id'],self.rows[1]['id']])
        self.assertTrue(all(type(x['freeDeltaBytes']) is int for x in audit['events']))

    def test_dry_run_never_removes_files(self):
        self.assertEqual(self.run_rotation()['status'],'DRY_RUN');self.assertEqual(len(self.inventory()[0]),9)
    def test_missing_policy_is_off(self):
        self.policy.unlink();self.assertEqual(self.run_rotation(dry_run=False)['status'],'OFF')
    def test_default_off(self):
        self.config['enabled']=False;self.save();self.assertEqual(self.run_rotation(dry_run=False)['status'],'OFF')
    def test_no_owner_approval(self):
        self.config['destructiveApproval']=None;self.save();self.assertEqual(self.run_rotation(dry_run=False)['status'],'OFF')
    def test_audit_collects_individual_proofs_without_destructive_approval(self):
        self.config['destructiveApproval']=None;self.save()
        self.assertEqual(self.run_rotation()['status'],'DRY_RUN')
        self.assertEqual(self.run_rotation(dry_run=False)['status'],'OFF')
    def test_incomplete_protected_baseline(self):
        self.config['protectedBaselineConfirmed']=False;self.save();self.assertEqual(self.run_rotation(dry_run=False)['status'],'OFF')
    def test_all_four_protected_categories(self):
        for kind in ('protected','pinned','preDeploy','restoreRequired'):
            with self.subTest(kind=kind):
                self.config[kind]=[self.rows[0]['id'],self.rows[1]['id']];self.save()
                self.assertEqual(self.run_rotation(dry_run=False)['status'],'NO_CANDIDATES');self.config[kind]=[]
    def test_missing_pc_or_cloud_never_uses_latest(self):
        for missing in ('pc','cloud'):
            self.reader=lambda i,s,n:{loc:{'status':'VERIFIED','backupId':self.latest,'manifestSha256':s,'verifiedAt':n.isoformat()} for loc in ('pc','cloud') if loc!=missing}
            self.assert_hold()
    def test_stale_failed_unknown_and_future_proofs(self):
        for state,offset in [('VERIFIED',901),('FAILED',0),('UNKNOWN',0),('VERIFIED',-1)]:
            with self.subTest(state=state,offset=offset):
                self.reader=lambda i,s,n:{loc:{'status':state,'backupId':i,'manifestSha256':s,'verifiedAt':(n-dt.timedelta(seconds=offset)).isoformat()} for loc in ('pc','cloud')};self.assert_hold()
    def test_wrong_manifest_or_backup(self):
        for key,bad in [('manifestSha256','0'*64),('backupId',self.latest)]:
            self.reader=lambda i,s,n:{loc:{'status':'VERIFIED','backupId':i,'manifestSha256':s,'verifiedAt':n.isoformat(),key:bad} for loc in ('pc','cloud')};self.assert_hold()
    def test_unavailable_external_verifier_no_secrets_in_report(self):
        def failed(*_):raise RuntimeError('secret-token-not-for-report')
        self.reader=failed;value=self.assert_hold();self.assertNotIn('secret-token',json.dumps(value))
    def test_corrupt_candidate_or_retained_copy_blocks(self):
        for row in (self.rows[0],self.rows[-1]):
            path=self.root/row['id']/'database.dump';old=path.read_bytes();path.write_bytes(b'corrupt');self.assert_hold();path.write_bytes(old)
    def test_unexpected_files_and_hardlinks_block(self):
        folder=self.root/self.rows[0]['id'];(folder/'unknown').touch();self.assert_hold();(folder/'unknown').unlink()
        os.link(folder/'database.dump',self.root/'linked');self.assert_hold()
    def test_symbolic_link_never_followed(self):
        folder=self.root/self.rows[0]['id'];path=folder/'database.dump';path.unlink();path.symlink_to(self.root/'outside');self.assert_hold()
    def test_busy_or_missing_existing_lock(self):
        import fcntl
        with self.lock.open() as f:
            fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB);self.assert_hold()
        self.lock.unlink();self.assert_hold()
    def test_plan_and_policy_drift(self):
        original=self.reader
        def changed(i,s,n):
            self.config['pinned']=[i];self.save();return original(i,s,n)
        self.reader=changed;self.assertEqual(self.assert_hold()['reason'],'PLAN_DRIFT')
    def test_expiry_at_mutation_boundary(self):
        original=self.verify
        def slow(folder):original(folder);self.now=NOW+dt.timedelta(seconds=31)
        self.verify=slow;self.assertEqual(self.assert_hold()['reason'],'APPLY_DEADLINE')
    def test_file_metadata_change_during_hash_verification_blocks_apply(self):
        original=self.verify
        def changed(folder):
            original(folder)
            if folder.name==self.rows[0]['id']:
                path=folder/'database.dump';s=path.stat();os.utime(path,ns=(s.st_atime_ns,s.st_mtime_ns+1000000))
        self.verify=changed;self.assertEqual(self.assert_hold()['reason'],'FILE_DRIFT')
    def test_wrong_requested_candidate(self):self.assertEqual(self.assert_hold(only_id=self.rows[1]['id'])['reason'],'PLAN_CHANGED')
    def test_duplicate_json_policy_and_changed_keep_rejected(self):
        self.policy.write_text('{"enabled":true,"enabled":false}');self.assert_hold()
        self.config['keepDaily']=6;self.save();self.assert_hold()
    def test_daily_representatives_and_generation_floor(self):
        rows=[dict(x) for x in self.rows];rows[-1]['completedAt']=rows[-2]['completedAt']
        p=r.plan(rows,self.latest,self.config);self.assertGreaterEqual(len(p['protected']),8)
    def test_open_dependency_blocks(self):
        path=self.root/self.rows[0]['id']/'database.dump'
        child=subprocess.Popen([sys.executable,'-c','import sys; f=open(sys.argv[1]); print("ready",flush=True); sys.stdin.readline()',str(path)],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        self.owned_pids.add(child.pid)
        try:
            self.assertEqual(child.stdout.readline().strip(),b'ready');self.assertEqual(self.assert_hold()['reason'],'OPEN_DEPENDENCY')
        finally:child.stdin.close();child.wait(timeout=5);child.stdout.close()
    def test_dependency_visibility_denied_is_hold_not_a_skipped_scan(self):
        with patch.object(r.Rotation,'dependencies',side_effect=PermissionError('unreadable proc')):
            self.assertEqual(self.assert_hold()['reason'],'SAFETY_CHECK_FAILED')
    def test_lost_apply_ack_cannot_remove_next_generation_on_retry(self):
        old=self.rows[0]['id'];self.assertEqual(self.run_rotation(dry_run=False,only_id=old)['status'],'REMOVED')
        self.assertEqual(self.run_rotation(dry_run=False,only_id=old)['status'],'HOLD')
        self.assertEqual(len(self.inventory()[0]),8)
    def test_interrupted_or_corrupt_state_requires_owner_review_across_restarts(self):
        state=self.root/'retention-status.json'
        for saved in ['{',json.dumps({'managedBy':r.MANAGED,'status':'APPLYING'}),json.dumps({'managedBy':r.MANAGED,'status':'PARTIAL_HOLD'})]:
            with self.subTest(saved=saved):
                state.write_text(saved)
                for _ in range(2):
                    result=self.run_rotation(dry_run=False)
                    self.assertEqual(result['status'],'PARTIAL_HOLD');self.assertTrue(result['requiresOwnerReview'])
                self.assertEqual(len(self.inventory()[0]),9)
    def test_unknown_audit_resource_is_preserved_and_blocks_mutation(self):
        path=self.root/'retention-history.json';path.write_text('{"managedBy":"other"}')
        before=path.read_bytes();result=self.run_rotation(dry_run=False)
        self.assertEqual(result['status'],'PARTIAL_HOLD');self.assertEqual(path.read_bytes(),before)
        self.assertEqual(len(self.inventory()[0]),9)
    def test_partial_unlink_failure_stops_and_protects_latest_seven(self):
        original=os.unlink;count=0
        def failing(path,*a,**kw):
            nonlocal count
            if kw.get('dir_fd') is not None:
                count+=1
                if count==2:raise OSError('synthetic-interruption')
            return original(path,*a,**kw)
        with patch.object(r.os,'unlink',side_effect=failing):value=self.run_rotation(dry_run=False)
        self.assertEqual(value['status'],'PARTIAL_HOLD');self.assertEqual(value['unlinkedFileCount'],1)
        for row in self.rows[-7:]:self.verify(self.root/row['id'])
        again=self.run_rotation(dry_run=False)
        self.assertEqual(again['status'],'PARTIAL_HOLD');self.assertTrue(again['requiresOwnerReview'])
        for row in self.rows[1:]:self.verify(self.root/row['id'])


    def test_existing_fence_is_not_rewritten_by_audit_or_off(self):
        state=self.root/'retention-status.json'
        for status in ('APPLYING','PARTIAL_HOLD'):
            saved={'managedBy':r.MANAGED,'status':status,'eligibleId':self.rows[0]['id'],
                   'unlinkedFileCount':3,'requiresOwnerReview':True}
            state.write_text(json.dumps(saved));before=state.read_bytes()
            for enabled in (True,False):
                self.config['enabled']=enabled;self.save()
                for dry in (True,False):
                    result=self.run_rotation(dry_run=dry)
                    self.assertEqual(result['status'],'PARTIAL_HOLD')
                    self.assertEqual(state.read_bytes(),before)

    def test_lock_loser_never_writes_or_clobbers_applying_fence(self):
        import fcntl
        state=self.root/'retention-status.json'
        state.write_text(json.dumps({'managedBy':r.MANAGED,'status':'APPLYING','eligibleId':self.rows[0]['id']}))
        before=state.read_bytes()
        with self.lock.open() as stream:
            fcntl.flock(stream,fcntl.LOCK_EX|fcntl.LOCK_NB)
            for dry in (True,False):
                self.assertEqual(self.run_rotation(dry_run=dry)['status'],'HOLD')
                self.assertEqual(state.read_bytes(),before)

    def test_competing_process_cannot_overwrite_final_or_partial_transition(self):
        import multiprocessing
        ctx=multiprocessing.get_context('fork')
        for final in ('REMOVED','PARTIAL_HOLD'):
            with self.subTest(final=final):
                ready=ctx.Event();release=ctx.Event();result=ctx.Queue()
                def worker():
                    original=self.writer;unlink=os.unlink;count=0
                    def writer(path,value):
                        if path.name=='retention-status.json' and value['status']==final:
                            ready.set()
                            if not release.wait(5):raise TimeoutError('test contender timeout')
                        original(path,value)
                    def failing(path,*a,**kw):
                        nonlocal count
                        if kw.get('dir_fd') is not None:
                            count+=1
                            if count==2:raise OSError('synthetic interruption')
                        return unlink(path,*a,**kw)
                    self.writer=writer
                    with patch.object(r.os,'unlink',side_effect=failing if final=='PARTIAL_HOLD' else unlink):
                        result.put(self.run_rotation(dry_run=False))
                child=ctx.Process(target=worker);child.start()
                try:
                    self.assertTrue(ready.wait(5))
                    state=self.root/'retention-status.json';before=state.read_bytes()
                    self.assertEqual(json.loads(before)['status'],'APPLYING')
                    contender=self.run_rotation(dry_run=True)
                    self.assertEqual(contender['status'],'HOLD')
                    self.assertEqual(state.read_bytes(),before)
                finally:
                    release.set();child.join(5)
                    if child.is_alive():child.terminate();child.join()
                self.assertEqual(child.exitcode,0)
                self.assertEqual(result.get(timeout=2)['status'],final)
                self.assertEqual(json.loads(state.read_bytes())['status'],final)
                result.close();result.join_thread()

    def test_final_status_write_failure_leaves_applying_fence(self):
        original=self.writer
        def writer(path,value):
            if path.name=='retention-status.json' and value['status']=='REMOVED':
                raise OSError('synthetic status persistence failure')
            original(path,value)
        self.writer=writer;result=self.run_rotation(dry_run=False)
        self.assertEqual(result['status'],'PARTIAL_HOLD')
        state=self.root/'retention-status.json';before=state.read_bytes()
        self.assertEqual(json.loads(before)['status'],'APPLYING')
        self.writer=original;self.assertEqual(self.run_rotation()['status'],'PARTIAL_HOLD')
        self.assertEqual(state.read_bytes(),before)

    def test_open_file_blocks_dry_run_and_apply_identically(self):
        path=self.root/self.rows[0]['id']/'database.dump'
        child=subprocess.Popen([sys.executable,'-c','import sys; f=open(sys.argv[1]); print("ready",flush=True); sys.stdin.readline()',str(path)],
                               stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        self.owned_pids.add(child.pid)
        try:
            self.assertEqual(child.stdout.readline().strip(),b'ready')
            for dry in (True,False):
                result=self.run_rotation(dry_run=dry)
                self.assertEqual((result['status'],result['reason']),('HOLD','OPEN_DEPENDENCY'))
                self.assertEqual(len(self.inventory()[0]),9)
        finally:child.stdin.close();child.wait(timeout=5);child.stdout.close()

    def test_mount_dependencies_block_both_paths_and_preserve_backups(self):
        for dry in (True,False):
            with patch.object(r.Rotation,'mount_dependencies',side_effect=ValueError('MOUNT_DEPENDENCY')):
                result=self.run_rotation(dry_run=dry)
            self.assertEqual((result['status'],result['reason']),('HOLD','MOUNT_DEPENDENCY'))
            self.assertEqual(len(self.inventory()[0]),9)

    def test_other_process_mount_namespace_is_inspected(self):
        self.owned_pids.add(99999999)
        seen=[]
        def mount(path,folder):
            seen.append(path)
            if path==Path('/proc/99999999/mountinfo'):raise ValueError('MOUNT_DEPENDENCY')
        with patch.object(r.Rotation,'mount_dependencies',side_effect=mount):
            self.assertEqual(self.run_rotation()['reason'],'MOUNT_DEPENDENCY')
        self.assertIn(Path('/proc/99999999/mountinfo'),seen)

    def test_bind_mount_source_target_descendants_and_escaped_paths(self):
        info=self.root/'mountinfo'
        for folder in (self.root/self.rows[0]['id'],self.root/'with space'):
            for mounted in (str(folder),str(folder/'database.dump')):
                encoded=mounted.replace(' ','\\040')
                for root,target in ((encoded,'/elsewhere'),('/',encoded)):
                    info.write_text(f'10 1 8:1 {root} {target} rw - ext4 /dev/vda2 rw\n')
                    with self.assertRaisesRegex(ValueError,'MOUNT_DEPENDENCY'):
                        r.Rotation.mount_dependencies(info,folder)
            info.write_text(f'10 1 8:1 / {folder}-different rw - ext4 /dev/vda2 rw\n')
            r.Rotation.mount_dependencies(info,folder)

    def test_unreadable_or_malformed_mount_scan_is_hold_in_both_modes(self):
        for dry in (True,False):
            for failure in (PermissionError('unreadable mounts'),ValueError('DEPENDENCY_SCAN_UNAVAILABLE')):
                with patch.object(r.Rotation,'mount_dependencies',side_effect=failure):
                    result=self.run_rotation(dry_run=dry)
                self.assertEqual(result['status'],'HOLD')
                self.assertEqual(len(self.inventory()[0]),9)
        info=self.root/'mountinfo'
        for raw in ('','malformed\n','x'*(2*1024*1024+1)):
            info.write_text(raw)
            with self.assertRaisesRegex(ValueError,'DEPENDENCY_SCAN_UNAVAILABLE'):
                r.Rotation.mount_dependencies(info,self.root/self.rows[0]['id'])

    def test_only_fixed_runtime_locks_allow_root_owned_sticky_parent(self):
        import stat
        def metadata(path):
            mode=stat.S_IFDIR|(0o1777 if path==Path('/run/lock') else 0o755)
            if path.name.endswith('.lock'):mode=stat.S_IFREG|0o644
            return os.stat_result((mode,1,1,1,0,0,0,0,0,0))
        with patch.object(r.Path,'stat',new=metadata),patch.object(r.Path,'is_symlink',return_value=False):
            for path in r.LOCKS[2:]:
                r.trusted_file(path,True,runtime_lock=True)
                with self.assertRaises(ValueError):r.trusted_file(path,True)
            with self.assertRaises(ValueError):
                r.trusted_file('/run/lock/unknown.lock',True,runtime_lock=True)

    def test_runtime_lock_parent_without_sticky_or_root_ownership_is_rejected(self):
        import stat
        for uid,permissions in ((0,0o777),(1,0o1777)):
            def metadata(path):
                mode=stat.S_IFDIR|(permissions if path==Path('/run/lock') else 0o755)
                if path.name.endswith('.lock'):mode=stat.S_IFREG|0o644
                return os.stat_result((mode,1,1,1,uid if path==Path('/run/lock') else 0,0,0,0,0,0))
            with patch.object(r.Path,'stat',new=metadata),patch.object(r.Path,'is_symlink',return_value=False):
                with self.assertRaises(ValueError):
                    r.trusted_file(r.LOCKS[2],True,runtime_lock=True)

    def test_lock_inode_drift_at_open_blocks_without_status_write(self):
        original=os.fstat;state=self.root/'retention-status.json'
        def changed(fd):
            items=list(original(fd));items[1]+=1;return os.stat_result(items)
        with patch.object(r.os,'fstat',side_effect=changed):
            self.assertEqual(self.run_rotation()['status'],'HOLD')
        self.assertFalse(state.exists())

    def test_nsfs_root_is_supported_but_mount_target_is_still_checked(self):
        info=self.root/'mountinfo';folder=self.root/self.rows[0]['id']
        info.write_text('10 1 0:1 net:[4026532304] /run/docker/netns/test rw - nsfs nsfs rw\n')
        r.Rotation.mount_dependencies(info,folder)
        info.write_text(f'10 1 0:1 net:[4026532304] {folder}/namespace rw - nsfs nsfs rw\n')
        with self.assertRaisesRegex(ValueError,'MOUNT_DEPENDENCY'):r.Rotation.mount_dependencies(info,folder)
        info.write_text('10 1 0:1 unknown /run/docker/netns/test rw - nsfs nsfs rw\n')
        with self.assertRaisesRegex(ValueError,'DEPENDENCY_SCAN_UNAVAILABLE'):r.Rotation.mount_dependencies(info,folder)

if __name__=='__main__':unittest.main()
