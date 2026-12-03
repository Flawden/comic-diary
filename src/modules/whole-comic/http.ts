import { NextResponse } from "next/server";
import { WholeError } from "./policy";
import { InvitationError } from "@/modules/auth/beta-invitation-admin";
export async function wholeResponse(action:()=>Promise<unknown>) {
  try { return NextResponse.json(await action(),{headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}}); }
  catch(e) { const known=e instanceof WholeError||e instanceof InvitationError;return NextResponse.json({error:known?e.kind:'unavailable'},{status:known?e.status:503,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}}); }
}
