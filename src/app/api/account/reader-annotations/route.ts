import type {NextRequest} from 'next/server';
import {achievementActor} from '@/modules/achievements/http';
import {boundedBody,response} from '@/modules/appearance/http';
import {AppearanceError} from '@/modules/appearance/policy';
import {WholeError} from '@/modules/whole-comic/policy';
import {readAnnotations,saveAnnotation} from '@/modules/reader/annotations-service';
export const dynamic='force-dynamic';export const runtime='nodejs';
async function envelope(run:()=>Promise<unknown>){try{return response(await run());}catch(e){if(e instanceof WholeError||e instanceof AppearanceError)return response({error:e.kind},e.status);return response({error:'reader_annotations_unavailable'},503);}}
export function GET(request:NextRequest){return envelope(async()=>readAnnotations(await achievementActor(),{comicId:Number(request.nextUrl.searchParams.get('comicId')),chapterId:request.nextUrl.searchParams.get('chapterId')?Number(request.nextUrl.searchParams.get('chapterId')):null,editionId:request.nextUrl.searchParams.get('editionId')}));}
export function POST(request:NextRequest){return envelope(async()=>{const who=await achievementActor(request);if(request.headers.get('content-type')?.split(';')[0]!=='application/json')throw new AppearanceError(415,'unsupported_media_type');let v;try{v=JSON.parse((await boundedBody(request,8192)).toString('utf8'));}catch(e){if(e instanceof AppearanceError)throw e;throw new AppearanceError(400,'invalid_request');}return saveAnnotation(who,v);});}
