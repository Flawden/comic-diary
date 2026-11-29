import test from 'node:test';
import assert from 'node:assert/strict';
import {readTrustedClientIp} from './client-ip';
test('application trusts only nginx-restored X-Real-IP, never arbitrary CF/XFF headers',()=>{
 assert.equal(readTrustedClientIp(new Headers({'x-real-ip':'198.51.100.2','cf-connecting-ip':'203.0.113.9','x-forwarded-for':'203.0.113.10'}),{production:true}),'198.51.100.2');
 for(const real of ['', 'invalid', '198.51.100.2, 203.0.113.3'])
  assert.equal(readTrustedClientIp(new Headers({'x-real-ip':real,'cf-connecting-ip':'203.0.113.9','x-forwarded-for':'203.0.113.10'}),{production:true}),null);
 assert.equal(readTrustedClientIp(new Headers({'x-real-ip':'2001:DB8::1'}),{production:true}),'2001:db8::1');
 assert.equal(readTrustedClientIp(new Headers(),{production:false}),'127.0.0.1');
});
