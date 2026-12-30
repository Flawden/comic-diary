import io
import json
import unittest
from urllib.error import HTTPError
import registry


class RegistryTests(unittest.TestCase):
    def request(self, status):
        calls=[]
        def request(req):
            calls.append(req)
            if len(calls)==1:return json.dumps({'token':'synthetic-unused-token'}).encode()
            if status!=200:raise HTTPError(req.full_url,status,'synthetic',{},io.BytesIO())
            return b''
        return request,calls

    def test_only_authenticated404_is_absent(self):
        fn,calls=self.request(404)
        self.assertTrue(registry.require_absent('a'*40,'synthetic-unused',fn))
        self.assertEqual(len(calls),2)
        self.assertEqual(calls[1].get_method(),'HEAD')
        self.assertEqual(calls[1].full_url,'https://ghcr.io/v2/flawden/comic-diary/manifests/'+'a'*40)

    def test_existing_auth_network_redirect_and_server_errors_reject(self):
        for status in [200,301,302,307,401,403,429,500,503]:
            fn,_=self.request(status)
            with self.subTest(status=status),self.assertRaises(ValueError):registry.require_absent('a'*40,'synthetic-unused',fn)
        with self.assertRaises(ValueError):registry.require_absent('a'*40,'synthetic-unused',lambda req: (_ for _ in ()).throw(OSError('offline')))
        with self.assertRaises(ValueError):registry.require_absent('../master','synthetic-unused',lambda req:b'')
        with self.assertRaises(ValueError):registry.require_absent('a'*40,'',lambda req:b'')


if __name__=='__main__':unittest.main()
