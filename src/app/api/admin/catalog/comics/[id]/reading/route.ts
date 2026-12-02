import { wholeJson } from "@/modules/whole-comic/json";
import type { NextRequest } from "next/server";
import { invitationActor } from "@/modules/auth/beta-invitation-http";
import { readWholeSettings, saveWholeSettings } from "@/modules/whole-comic/service";
import { positiveId } from "@/modules/whole-comic/policy";
import { wholeResponse } from "@/modules/whole-comic/http";
export function GET(_request:NextRequest,context:{params:Promise<{id:string}>}) {
  return wholeResponse(async()=>readWholeSettings(await invitationActor(),positiveId(Number((await context.params).id))));
}
export function PUT(request:NextRequest,context:{params:Promise<{id:string}>}) {
  return wholeResponse(async()=>saveWholeSettings(await invitationActor(),positiveId(Number((await context.params).id)),await wholeJson(request)));
}
