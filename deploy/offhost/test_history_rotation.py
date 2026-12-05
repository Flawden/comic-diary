"""Real Ed25519 signatures; synthetic backups/providers, no live SSH/cloud."""
import copy
import datetime as dt
import json
from pathlib import Path
from unittest.mock import patch
import unittest
import exporter
import offsite_receipts as signatures
import receipt_receiver as receiver
import receipt_transport as wire
import receipt_client as client
from offsite_model import Refused,canonical
from test_receipt_transport import SigningFixture


class HistoryTests(SigningFixture):
    def setUp(self):
        super().setUp()
        fixture=self
        class Engine:
            removed=False
            def candidate(self):
                return {'result':'ROTATION_CANDIDATE','candidate':None if self.removed else {
                    'id':fixture.backup.name,'manifestSha256':fixture.sha,'manifest':fixture.group[0]}}
            def run(self,**kwargs):
                if kwargs.get('dry_run'):return {'status':'DRY_RUN'}
                self.removed=True;return {'status':'REMOVED','removed':[fixture.backup.name]}
        self.engine=Engine();self.rc.rotation=lambda:self.engine
        self.patches=[patch.object(receiver,'private_root_file'),
            patch.object(receiver,'expected_from_server',return_value=self.sha),
            patch.object(exporter,'inventory',return_value={'backups':[{'name':self.backup.name}]}),
            patch.object(client,'private_windows_path')]
        for p in self.patches:p.start();self.addCleanup(p.stop)
    def issue(self,kind):
        return wire.dispatch({'schemaVersion':1,'action':'history-challenge','backupId':self.backup.name,
            'location':kind,'storageId':self.ids[kind]},self.rc,self.clock)['challenge']
    def signed_history(self,kind,failed=False):
        c=self.issue(kind);fn=signatures.failed_payload if failed else signatures.payload
        return signatures.sign(fn(self.backup.name,self.sha,kind,self.ids[kind],self.clock.isoformat(),c['nonce']),self.key,self.keygen)
    def accept_history(self,envelope):
        return wire.dispatch({'schemaVersion':1,'action':'history-accept','envelope':envelope},self.rc,self.clock)
    def test_exact_individual_v1_signatures_and_isolated_latest_ledger(self):
        for kind in ('pc','cloud'):self.assertEqual(self.accept_history(self.signed_history(kind))['result'],'ACCEPTED')
        self.assertEqual(self.rc.ledger()['channels'],{})
        h=self.rc.historical(self.backup.name);states=h.copies(self.backup.name,self.clock)
        self.assertEqual({x['status'] for x in states.values()},{'VERIFIED'})
        self.assertTrue(all(x['manifestSha256']==self.sha for x in states.values()))
    def test_historical_signature_cannot_consume_latest_nonce(self):
        envelope=self.signed_history('pc')
        self.rc.issue(self.backup.name,'pc',self.ids['pc'],self.clock)
        with self.assertRaises(Refused):self.rc.receive(envelope,self.clock)
    def test_corrupt_signature_wrong_manifest_and_nonce_rejected(self):
        envelope=self.signed_history('cloud');bad=copy.deepcopy(envelope);bad['payload']['manifestSha256']='f'*64
        with self.assertRaises(Refused):self.accept_history(bad)
        bad=copy.deepcopy(envelope);bad['payload']['challenge']='0'*32
        with self.assertRaises(Refused):self.accept_history(bad)
        bad=copy.deepcopy(envelope);bad['signature']=bad['signature'].replace('U1NI','U2NI')
        with self.assertRaises(Refused):self.accept_history(bad)
    def test_ack_loss_restart_is_idempotent_without_new_verified_timestamp(self):
        envelope=self.signed_history('cloud');ack=self.accept_history(envelope)
        self.clock+=dt.timedelta(minutes=1)
        self.assertEqual(self.accept_history(envelope),ack)
        self.assertEqual(receiver.HistoricalReceiver(self.rc,self.backup.name).copies(self.backup.name,self.clock)['cloud']['verifiedAt'],envelope['payload']['verifiedAt'])
    def test_failed_external_check_invalidates_history_only(self):
        self.accept_history(self.signed_history('cloud'))
        self.clock+=dt.timedelta(seconds=61)
        self.accept_history(self.signed_history('cloud',failed=True))
        self.assertEqual(self.rc.historical(self.backup.name).copies(self.backup.name,self.clock)['cloud']['status'],'FAILED')
        self.assertEqual(self.rc.ledger()['channels'],{})
    def test_non_candidate_and_off_rejected(self):
        with self.assertRaises(Refused):self.rc.historical('backup-20261205T000000Z-1234abcd')
        self.engine.candidate=lambda:{'result':'OFF'}
        with self.assertRaises(Refused):self.rc.historical(self.backup.name)
    def test_history_store_bounded_and_unknown_state_fails_closed(self):
        (self.state/'history.json').write_text(json.dumps({'schemaVersion':1,'records':{str(i):{} for i in range(9)}}))
        with self.assertRaises(Refused):self.issue('pc')
    def test_protocol_rejects_paths_shell_and_extra_arguments(self):
        for action in ('history-challenge','history-accept','rotation-candidate','rotation-apply'):
            with self.assertRaises((ValueError,Refused)):
                wire.request(canonical({'schemaVersion':1,'action':action,'command':'rm -rf /','path':'/outside'}))
    def test_client_runs_actual_fresh_verifier_for_both_before_fixed_apply(self):
        fixture=self;calls=[]
        class T:
            def call(self,op,value=None):
                if op=='list':return {'backups':[{'name':fixture.backup.name}]}
                with patch('resource.setrlimit'),patch.object(wire.signal,'alarm'):
                    return wire.dispatch(wire.request(canonical(value)),fixture.rc,fixture.clock)
        config=self.root/'rotation.json';config.write_text(json.dumps({'managedBy':'comic-diary-backup-rotation-v1','enabled':True,'dryRun':False,'maxRemovalsPerRun':8}))
        def verify(location,manifest):
            calls.append(location);self.assertEqual(manifest,self.group[0])
        result=client.rotate_verified_history(config,self.root,T(),self.ids,verify,
            lambda value:signatures.sign(value,self.key,self.keygen),lambda:self.clock)
        self.assertEqual(calls,['pc','cloud']);self.assertEqual(result['removed'],[self.backup.name])
    def test_client_cloud_unavailable_never_calls_apply_or_fakes_verified(self):
        fixture=self;applies=[]
        class T:
            def call(self,op,value=None):
                if op=='list':return {'backups':[{'name':fixture.backup.name}]}
                if value['action']=='rotation-apply':applies.append(value)
                return wire.dispatch(wire.request(canonical(value)),fixture.rc,fixture.clock)
        config=self.root/'rotation.json';config.write_text(json.dumps({'managedBy':'comic-diary-backup-rotation-v1','enabled':True,'dryRun':False,'maxRemovalsPerRun':8}))
        def verify(location,manifest):
            if location=='cloud':raise RuntimeError('SYNTHETIC_SECRET_PROVIDER_ERROR')
        result=client.rotate_verified_history(config,self.root,T(),self.ids,verify,
            lambda value:signatures.sign(value,self.key,self.keygen),lambda:self.clock)
        self.assertEqual(result['status'],'HOLD');self.assertEqual(applies,[])
        self.assertNotIn('SYNTHETIC_SECRET',json.dumps(result))
    def test_client_absent_policy_is_off_without_transport(self):
        self.assertEqual(client.rotate_verified_history(self.root/'missing',self.root,None,self.ids,None,None,None),{'status':'OFF'})

    def test_client_dry_run_never_requests_mutation(self):
        fixture=self;actions=[]
        class T:
            def call(self,op,value=None):
                if op=='list':return {'backups':[{'name':fixture.backup.name}]}
                actions.append(value['action'])
                with patch('resource.setrlimit'),patch.object(wire.signal,'alarm'):
                    return wire.dispatch(wire.request(canonical(value)),fixture.rc,fixture.clock)
        config=self.root/'rotation.json';config.write_text(json.dumps({'managedBy':'comic-diary-backup-rotation-v1','enabled':True,'dryRun':True,'maxRemovalsPerRun':8}))
        result=client.rotate_verified_history(config,self.root,T(),self.ids,lambda *_:None,
            lambda value:signatures.sign(value,self.key,self.keygen),lambda:self.clock)
        self.assertEqual(result['status'],'DRY_RUN');self.assertIn('rotation-dry-run',actions);self.assertNotIn('rotation-apply',actions)


if __name__=='__main__':unittest.main()
