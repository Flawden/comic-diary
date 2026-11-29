import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {normalizeCover, readCoverRequest, MAX_COVER_PIXELS, MAX_COVER_REQUEST_BYTES} from "./cover-storage";

test("covers decode pixels, preserve dimensions and remove EXIF before encoding WebP", async()=>{
  const source=await sharp({create:{width:120,height:80,channels:3,background:"#ab3010"}})
    .jpeg().withMetadata({exif:{IFD0:{Copyright:"private metadata"}}}).toBuffer();
  const result=await normalizeCover(source),metadata=await sharp(result).metadata();
  assert.equal(metadata.format,"webp");assert.equal(metadata.width,120);assert.equal(metadata.height,80);
  assert.equal(metadata.exif,undefined);assert.equal(metadata.xmp,undefined);
});
test("truncated signatures and non-raster formats are rejected before storage",async()=>{
  for(const bytes of [Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from([255,216,255]),
    Buffer.from("RIFF0000WEBP"),Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')])
    await assert.rejects(normalizeCover(bytes),/Unsupported cover format/);
});
test("cover dimensions have a pixel budget even for a small compressed file",async()=>{
  const bytes=await sharp({create:{width:5000,height:4000,channels:3,background:"white"}}).png().toBuffer();
  assert.ok(5000*4000>MAX_COVER_PIXELS);assert.ok(bytes.length<1024*1024);
  await assert.rejects(normalizeCover(bytes),/Unsupported cover format/);
});
test("chunked multipart input is cancelled at the hard limit without Content-Length",async()=>{
  let cancelled=false;
  const body=new ReadableStream<Uint8Array>({pull(c){c.enqueue(new Uint8Array(1024*1024));},cancel(){cancelled=true;}});
  const request=new Request("http://localhost/upload",{method:"POST",body,duplex:"half"} as RequestInit);
  await assert.rejects(readCoverRequest(request),/Invalid cover request size/);assert.equal(cancelled,true);
});
test("bounded multipart permits normal input and rejects dishonest declared sizes",async()=>{
  assert.deepEqual(await readCoverRequest(new Request("http://localhost/upload",{method:"POST",body:"hello"})),new TextEncoder().encode("hello"));
  for(const length of [String(MAX_COVER_REQUEST_BYTES+1),"garbage","-1"])
    await assert.rejects(readCoverRequest(new Request("http://localhost/upload",{method:"POST",headers:{"content-length":length},body:"x"})),/Invalid cover request size/);
});
test("multipart boundary case survives bounded buffering",async()=>{
  const original=new Request("http://localhost/upload",{method:"POST",headers:{"content-type":"multipart/form-data; boundary=MiXeDCase123"},
    body:'--MiXeDCase123\r\nContent-Disposition: form-data; name="title"\r\n\r\nHello\r\n--MiXeDCase123--\r\n'});
  const body=await readCoverRequest(original);
  const parsed=await new Request(original.url,{method:"POST",headers:{"content-type":original.headers.get("content-type")!},body:body as BodyInit}).formData();
  assert.equal(parsed.get("title"),"Hello");
});
