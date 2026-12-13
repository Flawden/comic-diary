import { AppearanceError } from '@/modules/appearance/policy';
export function normalizeReaderProfile(value: Record<string, unknown>) {
 if(typeof value.bio!=='string'||Array.from(value.bio.trim()).length>280||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value.bio))throw new AppearanceError(400,'invalid_bio');
 if(!Array.isArray(value.genres)||value.genres.length>5||value.genres.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(value.genres).size!==value.genres.length)throw new AppearanceError(400,'invalid_genres');
 return {bio:value.bio.trim(),genres:value.genres as number[]};
}
export function readingStreak(days:string[],today:string){
 const valid=(day:string)=>/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(Date.parse(day+'T12:00:00Z'))&&new Date(day+'T12:00:00Z').toISOString().slice(0,10)===day;
 if(!valid(today))throw new Error('Invalid current day');
 const ordered=[...new Set(days.filter(day=>valid(day)&&day<=today))].sort().reverse();
 const before=(day:string)=>new Date(Date.parse(day+'T12:00:00Z')-86400000).toISOString().slice(0,10);
 let current=0,expected=ordered[0]===today?today:before(today);
 for(const day of ordered){if(day!==expected)break;current++;expected=before(day);}
 let best=0,run=0,last='';for(const day of [...ordered].reverse()){run=last&&before(day)===last?run+1:1;best=Math.max(best,run);last=day;}
 return {current,best};
}
export function readerAchievements(chapters:number,completed:number,streak:number){
 return [
  {id:'first',title:'Первая история',description:'Отметить первую главу прочитанной',value:chapters,goal:1},
  {id:'hundred',title:'Опытный читатель',description:'Отметить 100 глав прочитанными',value:chapters,goal:100},
  {id:'shelf',title:'От корки до корки',description:'Завершить 5 произведений',value:completed,goal:5},
  {id:'week',title:'Неделя историй',description:'7 дней подряд с отметками чтения',value:streak,goal:7},
 ];
}
