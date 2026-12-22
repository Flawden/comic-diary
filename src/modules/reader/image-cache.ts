import { fetchSignedImage } from './signed-image';
/** Bounded private encoded LRU. Every hit requires current server authorization. */
const MAX_BYTES=24*1024*1024,MAX_ENTRIES=24,TTL=120000;
let scope='';let bytes=0;let epoch=0;
const entries=new Map<string,{blob:Blob;etag:string;expires:number}>();
type Cached={key:string;data:ArrayBuffer;mime:string;etag:string;expires:number;used:number};
let disk:Promise<IDBDatabase>|undefined;
async function store<T>(run:(s:IDBObjectStore,done:(value:T)=>void)=>void){
 disk??=new Promise((resolve,reject)=>{const r=indexedDB.open('dracoteka-reader-image-cache',2);r.onupgradeneeded=()=>{if(r.result.objectStoreNames.contains('images'))r.result.deleteObjectStore('images');r.result.createObjectStore('images',{keyPath:'key'});};r.onblocked=()=>reject(Error('cache_blocked'));r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 const db=await disk;return new Promise<T>((resolve,reject)=>{const t=db.transaction('images','readwrite');let result:T;run(t.objectStore('images'),value=>{result=value;});t.oncomplete=()=>resolve(result);t.onabort=()=>reject(t.error);t.onerror=()=>reject(t.error);});
}
async function bounded<T>(promise:Promise<T>){let timer:ReturnType<typeof setTimeout>|undefined;try{return await Promise.race([promise,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('cache_timeout')),800);})]);}finally{clearTimeout(timer);}}
async function diskRead(key:string){return store<Cached|undefined>((s,done)=>{const r=s.get(key);r.onsuccess=()=>done(r.result);});}
async function diskPut(value:Cached){await store<void>((s,done)=>{const r=s.getAll();r.onsuccess=()=>{if(!value.key.startsWith(scope+':')){done();return;}const now=Date.now();const list=(r.result as Cached[]).filter(x=>x.expires>now&&x.key.startsWith(scope+':')&&x.key!==value.key);list.push(value);list.sort((a,b)=>a.used-b.used);let size=list.reduce((n,x)=>n+x.data.byteLength,0);while(size>MAX_BYTES||list.length>MAX_ENTRIES)size-=list.shift()!.data.byteLength;s.clear();for(const x of list)s.put(x);done();};});}
export function clearReaderImages(nextScope=''){entries.clear();bytes=0;epoch++;scope=nextScope;void store<void>((s,done)=>{s.clear();done();}).catch(()=>{});}
export function readerImageScope(next:string){if(next!==scope){entries.clear();bytes=0;epoch++;scope=next;void store<void>((s,done)=>{const r=s.getAll();r.onsuccess=()=>{for(const x of r.result as Cached[])if(!x.key.startsWith(next+':')||x.expires<Date.now())s.delete(x.key);done();};}).catch(()=>{});}}
export function readerImageCacheStats(){return{entries:entries.size,bytes,maxBytes:MAX_BYTES,maxEntries:MAX_ENTRIES};}
export async function readerImage(src:string,signal:AbortSignal){
 if(!src.startsWith('/api/reader/image/'))throw Error('stable_reader_key_required');
 const generation=scope,version=epoch;
 const auth=await fetch(src,{method:'HEAD',signal,cache:'no-store'});
 if(!auth.ok){clearReaderImages(scope);throw Error('image_access');}
 if(scope!==generation||version!==epoch||signal.aborted)throw Error('image_aborted');
 const etag=auth.headers.get('etag')??'';const key=`${scope}:${src}`;
 let old=entries.get(key);if(!old){const saved=await bounded(diskRead(key)).catch(()=>undefined);if(saved)old={blob:new Blob([saved.data],{type:saved.mime}),etag:saved.etag,expires:saved.expires};}
 if(scope!==generation||version!==epoch||signal.aborted)throw Error('image_aborted');
 if(old&&old.etag===etag&&old.expires>Date.now()){if(entries.has(key)){entries.delete(key);entries.set(key,old);}return old.blob;}
 if(entries.has(key)){bytes-=entries.get(key)!.blob.size;entries.delete(key);}
 const response=await fetch(src,{signal,cache:'no-store'});if(!response.ok)throw Error('image');
 const blob=response.headers.get('content-type')?.split(';')[0]==='application/json'?await fetchSignedImage(await response.json(),etag,signal):await response.blob();if(signal.aborted||scope!==generation||version!==epoch)throw Error('image_aborted');
 if(etag&&blob.size<=MAX_BYTES){entries.set(key,{blob,etag,expires:Date.now()+TTL});bytes+=blob.size;
  while(bytes>MAX_BYTES||entries.size>MAX_ENTRIES){const first=entries.keys().next().value!;bytes-=entries.get(first)!.blob.size;entries.delete(first);}
  await bounded(diskPut({key,data:await blob.arrayBuffer(),mime:blob.type,etag,expires:Date.now()+TTL,used:Date.now()})).catch(()=>{});
 }
 return blob;
}
