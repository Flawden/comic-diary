// Portable reader domain. No authentication, network or production persistence.
export class Conflict extends Error {}
export function natural(files) { return [...files].sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true})||a.id.localeCompare(b.id)); }
export function draft(id,files) {
 if(!files.length||files.length>2000||new Set(files.map(x=>x.id)).size!==files.length)throw Error('Invalid pages');
 return {id,state:'DRAFT',revision:1,pages:natural(files).map((f,i)=>({...f,position:i+1,status:'PENDING'}))};
}
function editable(e,rev){if(e.state!=='DRAFT'||e.revision!==rev)throw new Conflict('Edition changed or immutable');}
export function reorder(e,ids,rev){editable(e,rev);if(ids.length!==e.pages.length||new Set(ids).size!==ids.length||ids.some(id=>!e.pages.some(p=>p.id===id)))throw Error('Invalid permutation');return {...e,revision:rev+1,pages:ids.map((id,i)=>({...e.pages.find(p=>p.id===id),position:i+1}))};}
export function verified(e,id,asset,rev){editable(e,rev);if(!e.pages.some(p=>p.id===id)||!asset.versionId||!asset.sha256?.match(/^[a-f0-9]{64}$/)||!Number.isSafeInteger(asset.bytes)||asset.bytes<1||asset.bytes>12*1024**2)throw Error('Invalid asset');return {...e,revision:rev+1,pages:e.pages.map(p=>p.id===id?{...p,status:'READY',asset:{...asset}}:p)};}
export function ready(e,rev){editable(e,rev);if(e.pages.some(p=>p.status!=='READY'))throw Error('Unverified pages');return {...e,state:'READY',revision:rev+1};}
export function publish(e,rev){if(e.state!=='READY'||e.revision!==rev)throw new Conflict('Edition not ready');if(e.pages.some(p=>p.status!=='READY'))throw Error('Unverified pages');return Object.freeze({...e,state:'PUBLISHED',revision:rev+1,pages:Object.freeze(e.pages.map(p=>Object.freeze({...p,asset:Object.freeze({...p.asset})})))});}
export function initial(edition){return {editionId:edition.id,revision:0,cursor:{pageId:edition.pages[0].id,offset:0,mode:'vertical'},completed:0};}
export function update(edition,state,event,expected){
 if(edition.state!=='PUBLISHED'||state.editionId!==edition.id||event.editionId!==edition.id)throw new Conflict('Wrong edition');
 if(state.revision!==expected)throw new Conflict('Reload server state before retry');
 let next={...state,cursor:{...state.cursor},revision:state.revision+1};
 if(event.type==='CURSOR'){
  if(!edition.pages.some(p=>p.id===event.pageId)||!Number.isFinite(event.offset)||event.offset<0||event.offset>1||!['vertical','single'].includes(event.mode))throw Error('Invalid cursor');
  next.cursor={pageId:event.pageId,offset:event.offset,mode:event.mode};
 }else if(event.type==='BOUNDARY'){
  const index=edition.pages.findIndex(p=>p.id===event.pageId);
  // Sequential completion only; a jump cannot fill a gap. This is a reading
  // signal, not proof of attention. UI supplies top+bottom+dwell evidence.
  if(index<0)throw Error('Unknown page');
  if(index===state.completed&&event.topSeen===true&&event.bottomSeen===true&&event.visibleMs>=1000)next.completed=index+1;
 }else if(event.type==='MARK_ALL'||event.type==='RESET'){
  if(event.confirmed!==true)throw Error('Confirmation required');
  next.completed=event.type==='MARK_ALL'?edition.pages.length:0;
  if(event.type==='RESET')next.cursor=initial(edition).cursor;
 }else throw Error('Unknown event');
 return next;
}
export function continueAt(edition,state){return state.editionId===edition.id&&edition.pages.some(p=>p.id===state.cursor.pageId)?state.cursor:initial(edition).cursor;}
export function orderedManifest(e){if(e.state!=='PUBLISHED')throw Error('Not published');return JSON.stringify({editionId:e.id,revision:e.revision,pages:e.pages.map(p=>({id:p.id,position:p.position,...p.asset}))});}
export function retire(e,expected){if(e.state!=='PUBLISHED'||e.revision!==expected)throw new Conflict('Invalid retirement');return Object.freeze({...e,state:'RETIRED',revision:expected+1});}
