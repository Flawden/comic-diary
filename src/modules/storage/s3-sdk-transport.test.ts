import test from 'node:test';
import assert from 'node:assert/strict';
import { S3SdkTransport, type S3TransportConfig } from './s3-sdk-transport';
const config: S3TransportConfig = { enabled:true, environment:'test', endpoint:'http://127.0.0.1:59021',
  region:'us-east-1', bucket:'dracoteka-test', accessKeyId:'test-only-key', secretAccessKey:'test-only-secret' };
test('SDK rejects disabled, cross-environment and unsafe endpoint config', () => {
  for (const change of [{enabled:false},{bucket:'dracoteka-production'},{endpoint:'http://example.invalid'},
    {endpoint:'https://user:pass@example.invalid'},{endpoint:'https://example.invalid/path'},{region:''}]) {
    assert.throws(()=>new S3SdkTransport({...config,...change}),{message:'STORAGE_INVALID'});
  }
});
test('SDK signs exact version and private response headers without live S3',async()=>{
  const transport=new S3SdkTransport(config);
  try {
    const u=new URL(await transport.signGet({key:'works/1/page.webp',versionId:'opaque+/=version',contentType:'image/webp'},120));
    assert.equal(u.origin,config.endpoint);
    assert.equal(u.pathname,'/dracoteka-test/test/works/1/page.webp');
    assert.equal(u.searchParams.get('versionId'),'opaque+/=version');
    assert.equal(u.searchParams.get('X-Amz-Expires'),'120');
    assert.equal(u.searchParams.get('response-cache-control'),'private, max-age=60');
    assert.ok(u.searchParams.get('X-Amz-Signature'));
  } finally { transport.close(); }
});
