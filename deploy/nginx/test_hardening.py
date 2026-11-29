import importlib.util, pathlib, unittest, ipaddress
ROOT=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('hardening',ROOT/'harden_dracoteka.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class HardeningTests(unittest.TestCase):
    def test_reviewed_trust_has_ipv4_ipv6_no_local_or_all(self):
        ranges=m.networks(ROOT/'cloudflare-ranges.json')
        self.assertEqual(len(ranges),22)
        for value in ['127.0.0.1','192.0.2.5','10.0.0.1','::1']:
            address=ipaddress.ip_address(value)
            self.assertFalse(any(address in ipaddress.ip_network(p) for p in ranges if address.version==ipaddress.ip_network(p).version))
    def test_gate_uses_original_peer_and_does_not_trust_xff(self):
        ranges=m.networks(ROOT/'cloudflare-ranges.json');real=m.render_realip(ranges);peer=m.render_peers(ranges)
        self.assertIn('real_ip_header CF-Connecting-IP;',real);self.assertNotIn('X-Forwarded-For',real)
        self.assertIn('geo $realip_remote_addr ',peer);self.assertIn('default 0;',peer)
    def test_only_https_vhosts_gain_gate_and_hsts_acme_stays(self):
        http='server {\n    server_name dracoteka.com www.dracoteka.com;\nroot /var/www/dracoteka-acme;\n}\n'
        www='server {\n    server_name www.dracoteka.com;\n}\n'
        app='server {\n    server_name dracoteka.com;\nproxy_pass http://127.0.0.1:18082;\nproxy_set_header X-Real-IP $remote_addr;\n}\n'
        result=m.render_vhost(http+www+app)
        self.assertTrue(result.startswith(http));self.assertEqual(result.count('if ($comic_diary_cloudflare_peer = 0)'),2)
        self.assertEqual(result.count('Strict-Transport-Security'),2)
        self.assertIn('proxy_set_header X-Real-IP $remote_addr;',result)
        self.assertNotIn('includeSubDomains',result);self.assertNotIn('preload',result)
    def test_unexpected_or_duplicate_upstream_refused(self):
        for value in ['', 'proxy_pass http://127.0.0.1:9999;',m.MARKER]:
            with self.assertRaises(ValueError):m.render_vhost(value)
if __name__=='__main__':unittest.main()
