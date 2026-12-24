import {AppearanceError} from '@/modules/appearance/policy';
export const rules={CHAPTERS:'Прочитать главы',WORKS:'Завершить произведения',STREAK:'Дни подряд с отметками чтения',BOOK:'Завершить конкретное произведение',MANUAL:'Ручная награда'} as const;
export type Rule=keyof typeof rules;
export type Definition={id:number;request_id:string;title:string;description:string;icon:'book'|'star'|'leaf'|'tea';rule:Rule;threshold:number;comic_id:number|null;state:'DRAFT'|'PUBLISHED'|'ARCHIVED';revision:number};
export type Award=Pick<Definition,'id'|'title'|'description'|'icon'|'rule'|'threshold'|'comic_id'>&{imageUrl?:string|null;category?:string;rarity?:string;frames?:{id:number;title:string;image_url:string|null}[];value:number;earned_at:string|null;revoked_at:string|null};
export function definitionInput(v:Record<string,unknown>){
 if(typeof v.title!=='string'||!v.title.trim()||Array.from(v.title.trim()).length>80||typeof v.description!=='string'||Array.from(v.description.trim()).length>320||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v.title+v.description))throw new AppearanceError(400,'invalid_text');
 if(typeof v.rule!=='string'||!Object.hasOwn(rules,v.rule)||!['book','star','leaf','tea'].includes(String(v.icon)))throw new AppearanceError(400,'invalid_rule');
 if(typeof v.threshold!=='number'||!Number.isSafeInteger(v.threshold)||v.threshold<1||v.threshold>100000)throw new AppearanceError(400,'invalid_threshold');
 if(v.rule==='BOOK'?(typeof v.comic_id!=='number'||!Number.isSafeInteger(v.comic_id)||v.comic_id<1||v.threshold!==1):v.comic_id!==null)throw new AppearanceError(400,'invalid_book');
 if(v.rule==='MANUAL'&&v.threshold!==1)throw new AppearanceError(400,'invalid_threshold');
 return {title:v.title.trim(),description:v.description.trim(),icon:v.icon as Definition['icon'],rule:v.rule as Rule,threshold:v.threshold,comic_id:v.comic_id as number|null};
}
export type Facts={chapters:number;works:number;streak:number;completedBooks:number[]};
export function awardValue(d:Pick<Definition,'rule'|'comic_id'>,f:Facts){switch(d.rule){case 'CHAPTERS':return f.chapters;case 'WORKS':return f.works;case 'STREAK':return f.streak;case 'BOOK':return d.comic_id!==null&&f.completedBooks.includes(d.comic_id)?1:0;default:return 0;}}
export function qualifies(d:Pick<Definition,'rule'|'comic_id'|'threshold'>,f:Facts){return d.rule!=='MANUAL'&&awardValue(d,f)>=d.threshold;}
