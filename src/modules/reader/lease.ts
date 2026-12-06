/** Browser coordination only. Server CAS remains authoritative after a lost lease/ACK. */
export function readerId() {
 const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
type Entry={owner:string;until:number;queue?:string};
export async function readerLease(key:string) {
 const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('dracoteka-reader-outbox',1);r.onupgradeneeded=()=>r.result.createObjectStore('queues');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 const owner=readerId();let closed=false;
 function update<T>(fn:(entry:Entry|undefined)=>{entry?:Entry;value:T}) {
  return new Promise<T>((resolve,reject)=>{if(closed){reject(Error('lease_closed'));return;}const tx=db.transaction('queues','readwrite'),store=tx.objectStore('queues'),request=store.get(key);let value:T;
   request.onsuccess=()=>{try{const next=fn(request.result);value=next.value;if(next.entry)store.put(next.entry,key);}catch{tx.abort();}};
   tx.oncomplete=()=>resolve(value);tx.onabort=()=>reject(Error('writer_lease_lost'));tx.onerror=()=>reject(tx.error);
  });
 }
 return {
  claim:()=>update(e=>{const now=Date.now();if(e&&e.owner!==owner&&e.until>now)return{value:false};return{entry:{...e,owner,until:now+8000},value:true};}),
  read:()=>update(e=>{if(!e||e.owner!==owner||e.until<Date.now())throw Error('lease');return{value:e.queue??null};}),
  save:(queue:string)=>update(e=>{if(!e||e.owner!==owner||e.until<Date.now())throw Error('lease');return{entry:{...e,queue},value:true};}),
  release:()=>update(e=>({entry:e?.owner===owner?{...e,until:0}:e,value:true})),
  close:async()=>{if(closed)return;try{await update(e=>({entry:e?.owner===owner?{...e,until:0}:e,value:true}));}finally{closed=true;db.close();}},
 };
}
