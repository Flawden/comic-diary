import type {NextRequest} from 'next/server';
import {getCurrentSession} from '@/modules/auth/request-identity';
import {isSameOriginRequest} from '@/modules/auth/request-origin';
import {consumeAuthRateLimit} from '@/modules/auth/auth-rate-limit';
import {jsonBody,response} from '@/modules/appearance/http';
import {AppearanceError,strictObject} from '@/modules/appearance/policy';
import {ownReaderProfile,personalEnabled,saveReaderProfile,setFavorite} from '@/modules/personal/service';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export async function GET(){const s=await getCurrentSession();if(!s)return response({error:'unauthorized'},401);if(!personalEnabled())return response({error:'not_found'},404);return response(await ownReaderProfile(s.user.id));}
export async function POST(request:NextRequest){
 try{
 if(!personalEnabled())throw new AppearanceError(404,'not_found');
 if(!isSameOriginRequest(request))throw new AppearanceError(403,'forbidden_origin');
 const s=await getCurrentSession();if(!s)throw new AppearanceError(401,'unauthorized');
 const limit=await consumeAuthRateLimit({scope:'reader-profile-own-v1',identity:String(s.user.id),maxRequests:120,windowMs:3600000});if(!limit.allowed)throw new AppearanceError(429,'rate_limited');
 const input=await jsonBody(request);const who={userId:s.user.id,sessionId:s.sessionId};
 if(input?.action==='favorite'){const v=strictObject(input,['action','comicId','selected']);return response(await setFavorite(who,v.comicId,v.selected));}
 const v=strictObject(input,['bio','genres','revision']);return response(await saveReaderProfile(who,v));
 }catch(e){if(e instanceof AppearanceError)return response({error:e.kind},e.status);return response({error:'profile_unavailable'},503);}
}
