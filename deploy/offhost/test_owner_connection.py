import copy
import datetime as dt
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import connect_owner as owner
from offsite_model import Refused


class OwnerConnectionTests(unittest.TestCase):
    def setUp(self):
        self.values={'clientId':'fixture.apps.googleusercontent.com','clientSecret':'SYNTHETIC',
                     'cryptPassword':'p'*43,'cryptSalt':'s'*43,'configPassword':'c'*43,
                     'storageId':'gdrive-'+'1'*16}

    def test_strict_scope_and_secret_input_shape(self):
        self.assertEqual(owner.material(self.values),self.values)
        for key,value in [('extra','bad'),('clientId','shared-default'),('storageId','../elsewhere'),('clientSecret','line\nsecret')]:
            bad=copy.deepcopy(self.values);bad[key]=value
            with self.assertRaises(Refused): owner.material(bad)

    def test_refresh_requires_actual_exact_granted_scope(self):
        response={'scope':owner.SCOPE,'access_token':'SYNTHETIC','expires_in':3600,'token_type':'Bearer'}
        token=owner.checked_refresh(self.values,{'refresh_token':'SYNTHETIC_REFRESH'},response)
        self.assertEqual(token['refresh_token'],'SYNTHETIC_REFRESH')
        for scope in ('', 'https://www.googleapis.com/auth/drive',owner.SCOPE+' openid'):
            bad=dict(response,scope=scope)
            with self.assertRaises(Refused): owner.checked_refresh(self.values,{},bad)
        for seconds in (True,-1,0,99999999):
            with self.assertRaises(Refused): owner.checked_refresh(self.values,{},dict(response,expires_in=seconds))

    def test_parent_and_child_privacy_require_known_permissions_and_id(self):
        class Fake:
            def json_or_text(self,*args):
                self.args=args[0]
                return self.value
        cloud=Fake()
        entry={'Name':'Dracoteka-Offsite','Path':'Dracoteka-Offsite','IsDir':True,
               'ID':'synthetic-folder-id','Metadata':{'permissions':'[]'}}
        cloud.value=[entry]
        path='fixture:Dracoteka-Offsite'
        self.assertEqual(owner.private_folder(cloud,path),'synthetic-folder-id')
        self.assertEqual(cloud.args[1],'fixture:')
        self.assertNotIn('--stat',cloud.args)
        cloud.value=[dict(entry,Metadata={'permissions':[{'type':'user','role':'owner'}]})]
        self.assertEqual(owner.private_folder(cloud,path),'synthetic-folder-id')
        for bad in ({}, {'IsDir':True,'ID':'synthetic','Metadata':{}},
                    {'IsDir':True,'ID':'synthetic','Metadata':{'permissions':[{'type':'anyone'}]}}):
            cloud.value=[dict(bad,Name='Dracoteka-Offsite',Path='Dracoteka-Offsite')]
            with self.assertRaises(Refused):owner.private_folder(cloud,path)

    def test_synthetic_root_missing_metadata_duplicates_and_shortcuts_are_refused(self):
        class Fake:
            def json_or_text(self,*args):return self.value
        cloud=Fake();path='fixture:Dracoteka-Offsite'
        entry={'Name':'Dracoteka-Offsite','Path':'Dracoteka-Offsite','IsDir':True,
               'ID':'synthetic-folder-id','Metadata':{'permissions':'[]'}}
        for result in ({'Name':'','IsDir':True}, [], [entry,entry],
                       [dict(entry,OrigID='different-shortcut-id')],
                       [dict(entry,Metadata={'permissions':[{'type':'user','role':'owner'},{'type':'user','role':'reader'}]})],
                       [dict(entry,Metadata={'permissions':[{'type':'group','role':'owner'}]})],
                       [dict(entry,Metadata={})]):
            cloud.value=result
            with self.assertRaises(Refused):owner.private_folder(cloud,path)
        cloud.value=[entry]
        for badpath in ('fixture:other-folder','fixture:Dracoteka-Offsite/../escape'):
            with self.assertRaises(Refused):owner.private_folder(cloud,badpath)

    def test_inherited_credentials_and_proxy_not_passed(self):
        with patch.dict('os.environ',{'RCLONE_DRIVE_CLIENT_SECRET':'MUST_NOT_LEAK','HTTPS_PROXY':'MUST_NOT_LEAK'}):
            self.assertNotIn('RCLONE_DRIVE_CLIENT_SECRET',owner.minimal_env())
            self.assertNotIn('HTTPS_PROXY',owner.minimal_env())

    def test_provider_error_body_is_not_exposed(self):
        with patch('urllib.request.build_opener',side_effect=RuntimeError('SYNTHETIC_SECRET_MARKER')):
            with self.assertRaises(Refused) as caught: owner.refresh(self.values,{'refresh_token':'SYNTHETIC'})
        self.assertEqual(str(caught.exception),'OAUTH_REFRESH_FAILED_STOP')
        self.assertNotIn('SYNTHETIC_SECRET_MARKER',str(caught.exception))

    def test_only_fixed_failure_codes_can_be_reported(self):
        for error in (ValueError('PRIVATE_TOKEN_MARKER'),Refused('PRIVATE_TOKEN_MARKER')):
            self.assertNotIn('PRIVATE_TOKEN_MARKER',str(owner.failure(error)))
        self.assertEqual(owner.failure(Refused('OAUTH_GRANTED_SCOPE_NOT_CONFIRMED_STOP'))['reason'],
                         'OAUTH_GRANTED_SCOPE_NOT_CONFIRMED_STOP')

    def test_command_error_reports_stage_without_stderr_or_credentials(self):
        cases=[(['about','dracoteka-drive:','--json'],b'Error 403: accessNotConfigured PRIVATE_TOKEN_MARKER','DRIVE_QUOTA_API_DISABLED'),
               (['mkdir','fixed:folder'],b'Error 403 insufficient authentication scopes PRIVATE_TOKEN_MARKER','DRIVE_MKDIR_SCOPE_INSUFFICIENT'),
               (['config','dump'],b"couldn't decrypt configuration PRIVATE_TOKEN_MARKER",'CONFIG_DECRYPT_CONFIG_PASSWORD_REJECTED'),
               (['authorize','drive'],b'client_user_mismatch PRIVATE_TOKEN_MARKER','OAUTH_AUTHORIZE_ACCOUNT_MISMATCH')]
        for args,stderr,expected in cases:
            with self.subTest(expected=expected),patch('subprocess.run',return_value=SimpleNamespace(returncode=1,stdout=b'',stderr=stderr)):
                with self.assertRaises(Refused) as caught:owner.run('synthetic',args,{})
                report=owner.failure(caught.exception)
                self.assertEqual(report['reason'],expected)
                self.assertNotIn('PRIVATE_TOKEN_MARKER',str(report))

    def test_arbitrary_provider_error_cannot_become_diagnostic_text(self):
        self.assertEqual(owner.stderr_reason(b'PRIVATE_CLIENT_SECRET_AND_TOKEN'),'FAILED')
        self.assertEqual(owner.command_stage(['unknown-command','PRIVATE_PATH']),'RCLONE_COMMAND')
