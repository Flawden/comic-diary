// Local, small, non-user fixtures only. No storage credentials or requests.
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
const out=path.resolve('.qa/storage-image-preflight'); await fs.mkdir(out,{recursive:true});
const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600"><rect width="1200" height="1600" fill="#faf8ee"/><path d="M50 50H1150V1550H50Z M60 600L1140 900 M60 602L1140 902" stroke="#17231b" stroke-width="2" fill="none"/><text x="100" y="200" font-size="38" fill="#14251a">Тест тонких линий — 0123456789</text><text x="100" y="260" font-size="18">Мелкий текст: Сойка. Проверка читаемости!</text><circle cx="600" cy="1100" r="250" fill="#87a77e" stroke="#182918" stroke-width="3"/></svg>`;
const synthetic=await sharp(Buffer.from(svg)).png().toBuffer();
const fixtures=[['synthetic-lettering.png',synthetic,'synthetic SVG raster; not a comic page']];
for(const file of ['public/images/fantasy-editorial/catalog/catalog-corner-left.webp','public/admin/admin-forest.webp']) {
 fixtures.push([path.basename(file),await fs.readFile(file),'already compressed UI asset; not artist original']);
}
const result={createdAt:new Date().toISOString(),sharp:sharp.versions,measurements:[],notes:'Sequential encode/decode; CPU and maxRSS are process-cumulative, not per-request isolation. No resizing. Not production capacity proof.'};
for(const [name,data,kind] of fixtures){
 const meta=await sharp(data).metadata(); await fs.writeFile(path.join(out,name),data);
 const outputs=[['original',data,0]];
 for(const format of ['jpeg','webp']) for(const quality of [82,90]) {
  const start=performance.now();
  const bytes=await sharp(data).flatten({background:'#ffffff'}).toFormat(format,{quality}).toBuffer();
  outputs.push([`${format}-${quality}`,bytes,performance.now()-start]);
 }
 for(const [variant,bytes,encodeMs] of outputs){
  const start=performance.now(); await sharp(bytes).raw().toBuffer(); const decodeMs=performance.now()-start;
  const filename=variant==='original'?name:`${name}.${variant}.${variant.startsWith('jpeg')?'jpg':'webp'}`;
  await fs.writeFile(path.join(out,filename),bytes);
  result.measurements.push({name,kind,variant,width:meta.width,height:meta.height,sourceBytes:data.length,bytes:bytes.length,ratio:bytes.length/data.length,encodeMs,decodeMs,maxRssKiB:process.resourceUsage().maxRSS,cpuUserMicros:process.resourceUsage().userCPUTime,sha256:crypto.createHash('sha256').update(bytes).digest('hex')});
 }
}
await fs.writeFile(path.join(out,'results.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result.measurements.map(x=>({name:x.name,variant:x.variant,bytes:x.bytes,encodeMs:Math.round(x.encodeMs),decodeMs:Math.round(x.decodeMs)}))));
