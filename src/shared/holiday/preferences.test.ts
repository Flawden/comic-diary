import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {createPreferenceStore,defaults,legacyPreferenceKey,normalizePreferences,preferenceKey} from './preferences';
import {holidayPalettes} from './palettes';
test('all twelve owner palettes have stable names/order/colours, including repeated colours',()=>{
 const reference=JSON.parse(readFileSync(new URL('../../../docs/holiday-hotfix02/REFERENCES.json',import.meta.url),'utf8'));
 assert.deepEqual(holidayPalettes,reference.palettes,'all owner names and colours, without deduplication');
 assert.deepEqual(holidayPalettes.map(p=>p.id),['classic','traditional','gold','redgreen','redgold','winter','aurora','purple','candy','warm','rainbow','dragon']);
 assert.equal(holidayPalettes[0].name,'Уютное Рождество');assert.equal(holidayPalettes[11].name,'Белый Дракон');assert.equal(holidayPalettes[3].colors.length,5);
 for(const p of holidayPalettes)for(const color of p.colors)assert.match(color,/^#[a-f0-9]{6}$/);
});
test('strict types, finite bounds and steps prevent unbounded decorative configuration',()=>{
 assert.deepEqual(normalizePreferences(null),defaults);assert.deepEqual(normalizePreferences([]),defaults);
 const v=normalizePreferences({snow:'true',density:Infinity,speed:NaN,spacing:-30,glow:50,size:12.75,palette:'<script>',garland:0});
 assert.equal(v.spacing,38);assert.equal(v.glow,14);assert.equal(v.size,13);assert.equal(v.density,1);assert.equal(v.speed,1);assert.equal(v.palette,'original');assert.equal(v.snow,true);assert.equal(v.garland,true);
});
test('legacy OFF, reload, malformed JSON and independent settings',()=>{
 const values=new Map([[legacyPreferenceKey,'true']]);const storage={getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>{values.set(k,v);}};
 const a=createPreferenceStore(()=>storage,()=>{});assert.equal(a.snapshot().snow,false);assert.equal(a.snapshot(),a.snapshot());
 a.set({speed:2,palette:'dragon',garland:false});const b=createPreferenceStore(()=>storage,()=>{});assert.equal(b.snapshot().snow,false);assert.equal(b.snapshot().speed,2);assert.equal(b.snapshot().palette,'dragon');assert.equal(b.snapshot().garland,false);
 values.set(preferenceKey,'not json');assert.equal(b.snapshot().snow,false);assert.equal(b.snapshot().speed,1);
 b.set({},true);assert.deepEqual(b.snapshot(),defaults);assert.equal(values.get(legacyPreferenceKey),'false');
});
test('read and write failures preserve in-memory control even when reads still succeed',()=>{
 for(const readFails of [false,true])for(const initial of ['true','false']){
  const store=createPreferenceStore(()=>({getItem:()=>{if(readFails)throw Error('denied');return initial;},setItem:()=>{throw Error('quota');}}),()=>{});
  const old=store.snapshot().snow;store.set({snow:!old,density:2,garland:false});assert.equal(store.snapshot().snow,!old);assert.equal(store.snapshot().density,2);assert.equal(store.snapshot().garland,false);
  store.set({snow:old});assert.equal(store.snapshot().snow,old);
 }
});
