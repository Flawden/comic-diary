import type {NextRequest} from 'next/server';
import {achievementActor,achievementEnvelope,jsonBody} from '@/modules/achievements/http';
import {ownAwards,syncAchievements,achievementsEnabled} from '@/modules/achievements/service';
import {AppearanceError,strictObject} from '@/modules/appearance/policy';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export function GET(){return achievementEnvelope(async()=>{const who=await achievementActor();if(!achievementsEnabled())throw new AppearanceError(404,'not_found');return ownAwards(who.userId);});}
export function POST(request:NextRequest){return achievementEnvelope(async()=>{const who=await achievementActor(request);const v=strictObject(await jsonBody(request),['action']);if(v.action!=='sync')throw new AppearanceError(400,'invalid_action');return syncAchievements(who);});}
