import {processProgressRewards} from '@/modules/achievements/service';
import type { NextRequest } from "next/server";
import { invitationActor, invitationJson } from "@/modules/auth/beta-invitation-http";
import { isSameOriginRequest } from "@/modules/auth/request-origin";
import { saveWholeProgress } from "@/modules/whole-comic/service";
import { WholeError } from "@/modules/whole-comic/policy";
import { wholeResponse } from "@/modules/whole-comic/http";
export function POST(request:NextRequest) {
  return wholeResponse(async()=>{
    if(!isSameOriginRequest(request))throw new WholeError(403,'forbidden_origin');
    const actor=await invitationActor();const saved=await saveWholeProgress(actor,await invitationJson(request));await processProgressRewards(actor.userId);return saved;
  });
}
