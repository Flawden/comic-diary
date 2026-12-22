import {type NextRequest} from 'next/server';
import {actor,jsonBody,response} from '@/modules/appearance/http';
import {AppearanceError} from '@/modules/appearance/policy';
import {InvitationError} from '@/modules/auth/beta-invitation-admin';
import {PresentationError} from '@/modules/catalog/work-presentation-policy';
import {readVisuals,saveVisual,saveComicMobile} from '@/modules/site-appearance/service';
import {db} from '@/db';import {comicMobileArt,comics} from '@/db/schema';import {eq,and} from 'drizzle-orm';
import {getCurrentSession} from '@/modules/auth/request-identity';
import {authorizeCatalogPresentationActor} from '@/modules/catalog/work-presentation-service';
export const dynamic='force-dynamic';
async function envelope(run:()=>Promise<unknown>){try{return response(await run());}catch(e){if(e instanceof AppearanceError||e instanceof InvitationError)return response({error:e.kind},e.status);if(e instanceof PresentationError)return response({error:e.code},e.status);return response({error:'visual_unavailable'},503);}}
export function GET(request:NextRequest){return envelope(async()=>{const session=await getCurrentSession();if(!session)throw new AppearanceError(401,'unauthorized');const raw=request.nextUrl.searchParams.get('comicId');if(raw){const id=Number(raw);if(!Number.isSafeInteger(id)||id<1)throw new AppearanceError(400,'invalid_request');return db.transaction(async tx=>{await authorizeCatalogPresentationActor(tx,{userId:session.user.id,sessionId:session.sessionId});const[comic]=await tx.select({id:comics.id}).from(comics).where(and(eq(comics.id,id),eq(comics.visibility,'SHARED')));if(!comic)throw new AppearanceError(404,'not_found');const[row]=await tx.select().from(comicMobileArt).where(eq(comicMobileArt.comicId,id));return row??{comicId:id,coverMobile:null,bannerMobile:null,revision:0};});}if(session.user.role!=='ADMIN')throw new AppearanceError(403,'forbidden');return readVisuals();});}
export function PUT(request:NextRequest){return envelope(async()=>{const comic=request.nextUrl.searchParams.get('comicId');const who=await actor(request,!comic);const input=await jsonBody(request);return comic?saveComicMobile(who,Number(comic),input):saveVisual(who,input);});}
