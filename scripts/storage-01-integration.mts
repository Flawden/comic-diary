/** Local S3 protocol emulator. No real credentials, production DB or provider calls. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { S3Client, CreateBucketCommand, PutBucketVersioningCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";
import { PAGE_LIMITS, S3PageStorage, validatePageBatch } from "../src/modules/storage/s3-page-storage";

const endpoint="http://127.0.0.1:59021";
const config={enabled:true,environment:"test" as const,endpoint,region:"us-east-1",bucket:"dracoteka-pages-test",
 accessKeyId:"SYNTHETIC_TEST_ONLY_ACCESS",secretAccessKey:"SYNTHETIC_TEST_ONLY_SECRET",forcePathStyle:true};
const admin=new S3Client({endpoint,region:config.region,forcePathStyle:true,credentials:config});
await admin.send(new CreateBucketCommand({Bucket:config.bucket}));
await admin.send(new PutBucketVersioningCommand({Bucket:config.bucket,VersioningConfiguration:{Status:"Enabled"}}));
const storage=new S3PageStorage(config);
const checks:string[]=[];
try {
 const image=await sharp({create:{width:4,height:4,channels:3,background:"#bada55"}}).png().toBuffer();
 const hash=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
 const file={bytes:image.length,sha256:hash(image),contentType:"image/png" as const};
 for(const bad of [[],[{...file,bytes:0}],[{...file,bytes:PAGE_LIMITS.bytes+1}],[{...file,contentType:"image/svg+xml"}],
  [{...file,sha256:"not-a-digest"}],Array(PAGE_LIMITS.count+1).fill(file),Array(200).fill({...file,bytes:PAGE_LIMITS.bytes})])
  assert.throws(()=>validatePageBatch(bad));
 checks.push("count-size-total-format-and-hash-limits");
 for(const bad of [{...config,enabled:false},{...config,environment:"production" as const},{...config,bucket:"wrong-staging"},
  {...config,endpoint:"http://example.invalid"},{...config,endpoint:"https://user:secret@example.invalid"}])
  assert.throws(()=>new S3PageStorage(bad));
 checks.push("disabled-and-environment-endpoint-guards");
 const grant=await storage.prepareUpload(1,1,file);
 assert.ok(new URL(grant.url).searchParams.get("X-Amz-SignedHeaders")?.includes("content-length"));
 assert.ok(new URL(grant.url).searchParams.get("X-Amz-SignedHeaders")?.includes("x-amz-meta-sha256"));
 assert.equal(new URL(grant.url).searchParams.get("X-Amz-Expires"),"300");
 assert.equal((await fetch(grant.url,{method:"PUT",body:image,headers:grant.headers})).status,200);
 const page=await storage.verify(grant.upload);assert.equal(page.width,4);assert.equal(page.height,4);
 assert.ok(page.versionId && page.versionId!=="null");checks.push("direct-signed-upload-full-decode-and-versioned-finalization");
 const url=await storage.readUrl(page);
 assert.equal(new URL(url).searchParams.get("X-Amz-Expires"),"120");
 assert.equal(hash(Buffer.from(await (await fetch(url)).arrayBuffer())),file.sha256);
 checks.push("short-lived-version-bound-readback");
 const unsigned=new URL(url);unsigned.search="";
 assert.equal((await fetch(unsigned)).status,403);checks.push("private-object-rejects-unsigned-read");
 // A reusable upload URL cannot change the version already recorded by PostgreSQL.
 const overwritten=Buffer.from(image);overwritten[overwritten.length-1]^=1;
 await fetch(grant.url,{method:"PUT",body:overwritten,headers:grant.headers});
 assert.equal(hash(Buffer.from(await (await fetch(url)).arrayBuffer())),file.sha256);
 await assert.rejects(()=>storage.verify(grant.upload),/STORAGE_VERIFICATION_FAILED/);
 checks.push("upload-replay-cannot-replace-pinned-version-and-bad-digest-rejected");
 const disguised=await storage.prepareUpload(1,2,{...file,contentType:"image/jpeg"});
 await fetch(disguised.url,{method:"PUT",body:image,headers:disguised.headers});
 await assert.rejects(()=>storage.verify(disguised.upload),/STORAGE_VERIFICATION_FAILED/);
 const broken=image.subarray(0,32);const truncated=await storage.prepareUpload(1,3,{bytes:broken.length,sha256:hash(broken),contentType:"image/png"});
 await fetch(truncated.url,{method:"PUT",body:broken,headers:truncated.headers});
 await assert.rejects(()=>storage.verify(truncated.upload),/STORAGE_VERIFICATION_FAILED/);
 checks.push("mime-spoof-and-truncated-image-rejected");
 await assert.rejects(()=>storage.verify({...grant.upload,key:"production/works/1/a/1.png"}));
 await assert.rejects(()=>storage.readUrl({...page,environment:"staging"}));
 await assert.rejects(()=>storage.verify({...grant.upload,key:"../escape"}));
 assert.equal(JSON.stringify(storage),"{}");checks.push("cross-environment-path-and-secret-leak-guards");
 await mkdir('.qa/storage-01',{recursive:true});
 await writeFile('.qa/storage-01/results.json',JSON.stringify({status:"PASS",checks,backend:"moto 5.1.20 localhost",
  timewebCredentialsUsed:false,realTimewebCompatibility:"NOT_TESTED",signatureEnforcement:"SDK structure checked; real-provider negative tests pending",
  objectsDeleted:false,bucketDeletion:false,adapterWiredToApplication:false},null,2));
 console.log(`INFRA-STORAGE-01: ${checks.length} integration groups PASS`);
}finally{storage.close();admin.destroy();}
