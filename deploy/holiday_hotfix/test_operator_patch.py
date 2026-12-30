import copy
import unittest
from operator_patch import compose_candidate,pin_candidate,authority_candidate


OLD='sha256:'+'a'*64
NEW='sha256:'+'b'*64
REF='ghcr.io/flawden/comic-diary@sha256:'+'c'*64


class OperatorTests(unittest.TestCase):
    def compose(self):
        return {'services':{'db':{'image':'postgres:17','volumes':['existing-db:/data']},'proxy':{'image':'existing-proxy'},
          'app':{'image':OLD,'env_file':['protected-live.env','protected-activation.env'],
                 'environment':{'READER_MVP_ENABLED':'false','AUTH_ACTIVATION_WORKER_ENABLED':'true'},'volumes':['prod_media:/app/data/media']}}}

    def test_only_image_and_two_holiday_keys_change(self):
        current=self.compose();before=copy.deepcopy(current)
        candidate=compose_candidate(current,OLD,REF,False)
        self.assertEqual(current,before)
        self.assertEqual(candidate['services']['app']['image'],REF)
        env=candidate['services']['app']['environment']
        self.assertEqual(env['HOLIDAY_SNOW_ENABLED'],'false');self.assertEqual(env['HOLIDAY_GARLAND_ENABLED'],'false')
        candidate['services']['app']['image']=OLD
        del env['HOLIDAY_SNOW_ENABLED'];del env['HOLIDAY_GARLAND_ENABLED']
        self.assertEqual(candidate,before,'AUTH, secrets files, DB and volumes must be byte-value equivalent')

    def test_enable_disable_same_image_and_reader_stays_off(self):
        initial=compose_candidate(self.compose(),OLD,REF,False)
        on=compose_candidate(initial,REF,REF,True)
        off=compose_candidate(on,REF,REF,False)
        self.assertEqual(off,initial)
        self.assertEqual(on['services']['app']['environment']['READER_MVP_ENABLED'],'false')

    def test_drift_reader_on_unknown_scope_and_mutable_image_reject(self):
        for field,value in [('image','moving:master'),('services',None),('reader','true')]:
            c=self.compose()
            if field=='image':c['services']['app']['image']=value
            elif field=='services':c['services']['other-site']={'image':'neighbor'}
            else:c['services']['app']['environment']['READER_MVP_ENABLED']=value
            with self.subTest(field=field),self.assertRaises(ValueError):compose_candidate(c,OLD,REF,False)
        with self.assertRaises(ValueError):compose_candidate(self.compose(),OLD,'ghcr.io/flawden/comic-diary:master',True)
        with self.assertRaises(ValueError):compose_candidate(self.compose(),OLD,REF,'true')
        c=self.compose();c['services']['app']['image']='moving:master'
        with self.assertRaises(ValueError):compose_candidate(c,'moving:master',REF,False)
        c=self.compose();c['services']=None
        with self.assertRaises(ValueError):compose_candidate(c,OLD,REF,False)

    def test_backup_pin_updates_only_named_production_constant(self):
        adapter="APP = '"+OLD+"'\nOTHER = '"+OLD+"'\n"
        stream="APP = {'production': '"+OLD+"',\n       'staging': '"+OLD+"'}\n"
        self.assertEqual(pin_candidate(adapter,OLD,NEW),adapter.replace("APP = '"+OLD+"'","APP = '"+NEW+"'"))
        self.assertEqual(pin_candidate(stream,OLD,NEW),stream.replace("'production': '"+OLD+"'","'production': '"+NEW+"'"))
        self.assertEqual(pin_candidate(pin_candidate(stream,OLD,NEW),NEW,OLD),stream)

    def test_ambiguous_stale_or_nonliteral_pin_rejects(self):
        for source in ["APP='other'", "APP=get_config()", "APP={'staging':'"+OLD+"'}", "APP='"+OLD+"'\nAPP='"+OLD+"'", "APP={'production':'"+OLD+"','production':'"+OLD+"'}"]:
            with self.subTest(source=source),self.assertRaises(ValueError):pin_candidate(source,OLD,NEW)

    def test_existing_authority_changes_only_image_binding(self):
        record={'approved':True,'kind':'production','project':'dracoteka-production','hostMachineId':'d'*32,
                'image':OLD,'approvedAt':'preserved-original-approval','extra':{'preserved':True}}
        before=copy.deepcopy(record)
        new=authority_candidate(record,OLD,NEW,'d'*32)
        self.assertEqual(record,before);self.assertEqual(new['image'],NEW)
        new['image']=OLD;self.assertEqual(new,before)

    def test_authority_cannot_activate_retarget_or_rebind_unknown_source(self):
        record={'approved':True,'kind':'production','project':'dracoteka-production','hostMachineId':'d'*32,'image':OLD}
        for key,value in [('approved',False),('approved',1),('kind','staging'),('project','other'),('hostMachineId','e'*32),('image',NEW)]:
            bad=copy.deepcopy(record);bad[key]=value
            with self.subTest(key=key),self.assertRaises(ValueError):authority_candidate(bad,OLD,NEW,'d'*32)

    def test_explicit_revision_overrides_preserved_env_file_build_pin_only(self):
        current=self.compose();before=copy.deepcopy(current)
        new=compose_candidate(current,OLD,REF,False,revision='e'*40)
        self.assertEqual(new['services']['app']['environment']['COMIC_DIARY_BUILD_SHA'],'e'*40)
        del new['services']['app']['environment']['COMIC_DIARY_BUILD_SHA']
        self.assertEqual(new,compose_candidate(current,OLD,REF,False))
        self.assertEqual(current,before)
        for revision in ['',True,'moving:master','f'*39]:
            with self.subTest(revision=revision),self.assertRaises(ValueError):compose_candidate(current,OLD,REF,False,revision=revision)


if __name__=='__main__':unittest.main()
