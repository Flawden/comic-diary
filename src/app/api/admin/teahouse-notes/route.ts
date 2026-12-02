import type { NextRequest } from "next/server";
import { invitationActor, invitationFields, invitationJson, invitationResponse } from "@/modules/auth/beta-invitation-http";
import { listNotes, mutateNote } from "@/modules/teahouse-notes/service";

export function GET() {
  return invitationResponse(async () => listNotes(await invitationActor()));
}
export function POST(request: NextRequest) {
  return invitationResponse(async () => {
    const actor = await invitationActor();
    return mutateNote(actor, "CREATED", await invitationJson(request));
  }, 201);
}
export function PATCH(request: NextRequest) {
  return invitationResponse(async () => {
    const actor = await invitationActor();
    const v = invitationFields(await invitationJson(request), ["id", "revision", "note"]);
    return mutateNote(actor, "UPDATED", v.note, v.id as number, v.revision as number);
  });
}
export function DELETE(request: NextRequest) {
  return invitationResponse(async () => {
    const actor = await invitationActor();
    const v = invitationFields(await invitationJson(request), ["id", "revision"]);
    return mutateNote(actor, "DELETED", null, v.id as number, v.revision as number);
  });
}
