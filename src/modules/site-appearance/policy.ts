export const periods=['morning','day','evening','night'] as const;
export type Period=typeof periods[number];
export type VisualKey='site'|'catalog'|Period;
export type Visual={key:VisualKey;desktop:string|null;mobile:string|null;revision:number};
export function periodAt(date:Date):Period{const h=date.getHours();return h>=6&&h<10?'morning':h>=10&&h<17?'day':h>=17&&h<21?'evening':'night';}
export function nextBoundary(date:Date){const next=new Date(date);const h=date.getHours();next.setHours(h<6?6:h<10?10:h<17?17:h<21?21:30,0,0,0);return next.getTime()-date.getTime();}
export const visualKeys:VisualKey[]=['site','catalog',...periods];
export function managedImage(value:unknown):string|null{
 if(value===null)return null;
 if(typeof value!=='string'||!/^\/media\/covers\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/.test(value))throw Error('invalid_image');return value;
}
export function sources(row:{desktop:string|null;mobile:string|null}|undefined, fallback?:{desktop:string;mobile:string}){
 return {desktop:row?.desktop??row?.mobile??fallback?.desktop??null,mobile:row?.mobile??row?.desktop??fallback?.mobile??null};
}
export function periodSources(period:Period,row?:Visual){return sources(row,{desktop:`/images/catalog-daycycle/${period}-1536.webp`,mobile:`/images/catalog-daycycle/${period}-768.webp`});}
