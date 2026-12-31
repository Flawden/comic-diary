import {holidayPalettes,type GarlandPalette} from './palettes';
export const preferenceKey='dracoteka-holiday-settings-v2';
export const legacyPreferenceKey='dracoteka-holiday-snow-paused';
export type HolidayPreferences={snow:boolean;darkSnow:boolean;density:number;speed:number;garland:boolean;palette:GarlandPalette;spacing:number;glow:number;size:number;paused:boolean};
export const defaults:Readonly<HolidayPreferences>=Object.freeze({snow:true,darkSnow:false,density:1,speed:1,garland:true,palette:'classic',spacing:60,glow:8,size:8,paused:false});
function value(v:unknown,base:number,min:number,max:number,step:number){return typeof v==='number'&&Number.isFinite(v)?Math.round(Math.max(min,Math.min(max,v))/step)*step:base;}
export function normalizePreferences(input:unknown):HolidayPreferences{
 const v=input&&typeof input==='object'&&!Array.isArray(input)?input as Record<string,unknown>:{};
 return {snow:typeof v.snow==='boolean'?v.snow:defaults.snow,darkSnow:v.darkSnow===true,density:value(v.density,1,.25,2,.05),speed:value(v.speed,1,.5,2,.05),garland:typeof v.garland==='boolean'?v.garland:true,
  palette:holidayPalettes.some(p=>p.id===v.palette)?v.palette as GarlandPalette:defaults.palette,spacing:value(v.spacing,60,38,90,1),glow:value(v.glow,8,2,14,1),size:value(v.size,8,5,13,.5),paused:typeof v.paused==='boolean'?v.paused:false};
}
/** Injectable store keeps the accepted write-failure memory authority. */
export function createPreferenceStore(storage:()=>Pick<Storage,'getItem'|'setItem'>,changed:()=>void){
 let memory:HolidayPreferences=defaults,failed=false,rawCache:string|null|undefined,legacyCache:string|null|undefined;
 function snapshot(){
  if(failed)return memory;
  try{
   const s=storage(),raw=s.getItem(preferenceKey),legacy=s.getItem(legacyPreferenceKey);
   if(raw===rawCache&&legacy===legacyCache)return memory;
   let parsed:unknown;try{parsed=raw?JSON.parse(raw):null;}catch{parsed=null;}
   memory=normalizePreferences(parsed);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||typeof (parsed as Record<string,unknown>).snow!=='boolean')memory={...memory,snow:legacy!=='true'};
   rawCache=raw;legacyCache=legacy;return memory;
  }catch{return memory;}
 }
 function set(next:Partial<HolidayPreferences>,reset=false){
  memory=normalizePreferences(reset?defaults:{...snapshot(),...next});
  try{const s=storage(),raw=JSON.stringify(memory),legacy=String(!memory.snow);s.setItem(preferenceKey,raw);s.setItem(legacyPreferenceKey,legacy);rawCache=raw;legacyCache=legacy;failed=false;}catch{failed=true;}
  changed();
 }
 return {snapshot,set,serverSnapshot:()=>defaults};
}
