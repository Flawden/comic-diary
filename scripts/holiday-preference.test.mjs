/** Preserve PR86's storage-failure regressions against the extracted shared store. */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createContext,runInContext} from 'node:vm';
import {buildSync} from 'esbuild';
const code=buildSync({entryPoints:['src/shared/holiday/preferences.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text;
function fixture({initial='false',readFails=false,writeFails=false}={}){
 const exports={},context=createContext({exports,module:{exports}});runInContext(code,context);
 const values=new Map([['dracoteka-holiday-snow-paused',initial]]);let events=0;
 const store=context.module.exports.createPreferenceStore(()=>({getItem(k){if(readFails)throw Error('SecurityError');return values.get(k)??null;},setItem(k,v){if(writeFails)throw Error('QuotaExceededError');values.set(k,v);}}),()=>{events++;});
 return {store,values,events:()=>events};
}
test('pause and resume apply for this session when reads succeed but storage writes fail',()=>{
 for(const initial of ['false','true']){const f=fixture({initial,writeFails:true}),first=f.store.snapshot().snow;f.store.set({snow:!first});assert.equal(f.store.snapshot().snow,!first);assert.equal(f.values.get('dracoteka-holiday-snow-paused'),initial);f.store.set({snow:first});assert.equal(f.store.snapshot().snow,first);assert.equal(f.events(),2);}
});
test('normal persistence and fully unavailable storage preserve independent user control',()=>{
 const f=fixture();f.store.set({snow:false});assert.equal(f.values.get('dracoteka-holiday-snow-paused'),'true');f.store.set({snow:true});assert.equal(f.values.get('dracoteka-holiday-snow-paused'),'false');
 const blocked=fixture({readFails:true,writeFails:true});blocked.store.set({snow:false});assert.equal(blocked.store.snapshot().snow,false);blocked.store.set({snow:true});assert.equal(blocked.store.snapshot().snow,true);
});
