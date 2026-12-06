import 'server-only';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {WholeError} from '@/modules/whole-comic/policy';
export const FIXTURE_KEY='fixture/fireplace-v1';
export function isStagingFixture(){
 if(process.env.READER_STORAGE!=='staging-fixture')return false;
 const u=new URL(process.env.DATABASE_URL!);
 if(process.env.NODE_ENV!=='production'||process.env.COMIC_DIARY_DEPLOYMENT_ENV!=='staging'||u.hostname!=='db'||u.port!=='5432'||u.pathname!=='/comic_diary_stage'||u.username!=='comic_stage')throw new WholeError(503,'fixture_isolation');
 return true;
}
export async function stagingFixture(key:string,sha:string){
 if(!isStagingFixture()||key!==FIXTURE_KEY)throw new WholeError(404,'fixture_not_found');
 const bytes=await readFile(resolve(process.cwd(),'public/images/fantasy-editorial/catalog/catalog-fireplace-dragon.webp'));
 if(bytes.length>1024*1024||createHash('sha256').update(bytes).digest('hex')!==sha)throw new WholeError(503,'fixture_mismatch');
 return bytes;
}
