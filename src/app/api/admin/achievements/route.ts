import type {NextRequest} from 'next/server';
import {achievementActor,achievementEnvelope,jsonBody} from '@/modules/achievements/http';
import {adminAchievements,mutateAchievement} from '@/modules/achievements/service';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export function GET(){return achievementEnvelope(async()=>adminAchievements(await achievementActor(undefined,true)));}
export function POST(request:NextRequest){return achievementEnvelope(async()=>mutateAchievement(await achievementActor(request,true),await jsonBody(request)));}
