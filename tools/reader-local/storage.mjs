// Test adapter only: immutable, version-pinned synthetic assets in this process.
export class TestStorage {
 #assets=new Map();
 export(){return [...this.#assets];}
 import(entries){this.#assets=new Map(entries);}
 async upload(page,{fail=false}={}){
  if(fail)throw Error('Simulated upload failure');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1100"><rect width="800" height="1100" fill="#f1eddf"/><rect x="40" y="60" width="720" height="440" fill="#b7c8a4" stroke="#314b37"/><text x="400" y="280" text-anchor="middle" font-size="80">${page.position}</text><rect x="40" y="550" width="720" height="400" fill="#dfd1af"/><text x="70" y="1020" font-size="24">READER · synthetic page</text></svg>`;
  const bytes=new TextEncoder().encode(svg),hash=await crypto.subtle.digest('SHA-256',bytes);
  const versionId=crypto.randomUUID(),sha256=[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('');
  const asset={key:page.id,versionId,sha256,bytes:bytes.length,width:800,height:1100,mime:'image/svg+xml'};
  this.#assets.set(versionId,{key:page.id,svg});return asset;
 }
 read(asset){const a=this.#assets.get(asset.versionId);if(!a||a.key!==asset.key)throw Error('Version missing');return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(a.svg);}
}
