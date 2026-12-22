"""Security regressions for the new host boundary and exact receipt validator."""
import copy
import hashlib
import json
from pathlib import Path
import unittest
import ssh_entry
import verify_receipt
import promotion
import manager
from unittest.mock import patch


class ContractTests(unittest.TestCase):
    def event(self,head='staging',repo='Flawden/comic-diary'):
        return {'pull_request':{'base':{'ref':'master'},'head':{'ref':head,'sha':'a'*40,'repo':{'full_name':repo}}}}

    def test_promotion_rejects_features_and_forks(self):
        for event in [self.event('codex/feature'),self.event(repo='someone/fork')]:
            with self.assertRaises(ValueError):promotion.validate_event(event,'Flawden/comic-diary')

    def test_promotion_still_requires_identical_tree(self):
        with patch.object(promotion.subprocess,'check_output',side_effect=['one\n','two\n']):
            with self.assertRaises(ValueError):promotion.validate_event(self.event(),'Flawden/comic-diary')
        with patch.object(promotion.subprocess,'check_output',side_effect=['one\n','one\n']):
            self.assertEqual(promotion.validate_event(self.event(),'Flawden/comic-diary'),'a'*40)

    def test_refuses_shell_paths_and_other_scope(self):
        for value in ['', 'sh', 'id', 'probe; id', 'probe\nid', 'probe production',
                      'deploy ../../etc/passwd x', 'probe '+'a'*40+' --help',
                      'deploy '+'a'*40+' sha256:'+'b'*64+';id']:
            with self.subTest(value=value), self.assertRaises(ValueError):ssh_entry.parse(value)

    def test_only_exact_commands_parse(self):
        for value in ['probe','probe '+'a'*40,'deploy '+'a'*40+' sha256:'+'b'*64]:
            self.assertEqual(' '.join(ssh_entry.parse(value)),value)

    def receipt(self):
        source=Path(__file__).parent
        paths={'compose.yml':source/'compose.yml','nginx.conf':source/'nginx.conf',
               'bin/manager.py':source/'manager.py','bin/ssh_entry.py':source/'ssh_entry.py',
               'bin/image_delivery.py':source/'image_delivery.py',
               'bin/verify_image_archive.py':source.parent/'independent-recovery/verify_image_archive.py'}
        return {'contract':'DRACOTEKA_G3_STAGE_V1','status':'PASS','scope':'staging','sha':'a'*40,'digest':'sha256:'+'b'*64,
                **dict.fromkeys(['mailDisabled','historicalHashesMatch','privateIngress','secureLoginAndAuthenticatedPages','basicAuthIngress','releaseHold'],True),
                **dict.fromkeys(['migrationsExecuted','seedExecuted','publicCutoverApproved','legacyCIReceiptCompatible'],False),
                'hostConfigHashes':{n:hashlib.sha256(p.read_bytes().replace(b'\r\n',b'\n')).hexdigest() for n,p in paths.items()}}

    def test_schema_upgrade_requires_exact_old_version(self):
        old={'sha':'a'*40, 'digest':'sha256:'+'c'*64}
        approved={'sha':'b'*40,'schemaMigrationsAllowed':True,'schemaUpgradeFrom':old['sha']}
        self.assertTrue(manager.schema_upgrade_authorized(approved,old))
        with self.assertRaisesRegex(ValueError,'SOURCE_CHANGED'):
            manager.schema_upgrade_authorized(approved,{**old,'sha':'c'*40})
        self.assertFalse(manager.schema_upgrade_authorized({**approved,'schemaMigrationsAllowed':False},old))

    def test_deploy_receipt_requires_existing_checkpoint_for_upgrade(self):
        receipt=self.receipt()
        schema=Path(__file__).parents[2]/'drizzle/meta/_journal.json'
        receipt.update(migrations=len(json.loads(schema.read_text())['entries']),migrationsExecuted=True)
        with self.assertRaisesRegex(ValueError,'MISSING_STAGE_UPGRADE_CHECKPOINT'):
            verify_receipt.validate(receipt,receipt['sha'],receipt['digest'],deployment=True)
        receipt.update(binaryArchiveVerified=True,snapshotPreserved='before-reconcile-20261222133000')
        verify_receipt.validate(receipt,receipt['sha'],receipt['digest'],deployment=True)

    def test_exact_host_contract(self):
        verify_receipt.validate(self.receipt(),'a'*40,'sha256:'+'b'*64)

    def test_rejects_weakened_incomplete_or_foreign_receipt(self):
        for k,v in [('scope','production'),('contract','V1'),('mailDisabled',False),('privateIngress',False),
                    ('secureLoginAndAuthenticatedPages',False),('basicAuthIngress',False),('migrationsExecuted',True),
                    ('sha','c'*40),('digest','sha256:'+'d'*64),('hostConfigHashes',{})]:
            r=self.receipt();r[k]=v
            with self.subTest(key=k),self.assertRaises(ValueError):verify_receipt.validate(r,'a'*40,'sha256:'+'b'*64)


if __name__=='__main__':unittest.main()
