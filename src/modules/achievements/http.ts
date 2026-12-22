import type {NextRequest} from 'next/server';
import {getCurrentSession} from '@/modules/auth/request-identity';
import {isSameOriginRequest} from '@/modules/auth/request-origin';
import {consumeAuthRateLimit} from '@/modules/auth/auth-rate-limit';
import {jsonBody,response} from '@/modules/appearance/http';
import {AppearanceError} from '@/modules/appearance/policy';
export async function achievementEnvelope(run:()=>Promise<unknown>){try{return response(await run());}catch(e){return e instanceof AppearanceError?response({error:e.kind},e.status):response({error:'achievements_unavailable'},503);}}
export async function achievementActor(request?:NextRequest,admin=false){if(request&&!isSameOriginRequest(request))throw new AppearanceError(403,'forbidden_origin');const s=await getCurrentSession();if(!s)throw new AppearanceError(401,'unauthorized');if(admin&&s.user.role!=='ADMIN')throw new AppearanceError(403,'forbidden');if(request){const r=await consumeAuthRateLimit({scope:admin?'achievements-admin-v1':'achievements-own-v1',identity:String(s.user.id),maxRequests:120,windowMs:3600000});if(!r.allowed)throw new AppearanceError(429,'rate_limited');}return{userId:s.user.id,sessionId:s.sessionId};}
export {jsonBody};
