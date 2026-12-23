import { NextResponse } from "next/server";
import { getPublicAppearances } from "@/modules/appearance/service";
import { getAdminWorkspaceAccess } from "@/modules/admin-ui/admin-page-access";

export const dynamic = "force-dynamic";

/** Display data for the current session; /admin still enforces access itself. */
export async function GET() {
  const access = await getAdminWorkspaceAccess();
  const user = access.currentUser;
  const avatar = user
    ? { name: user.displayName || "Читатель", appearance: (await getPublicAppearances([user.id])).get(user.id) ?? null }
    : null;
  return NextResponse.json(
    { canAccessWorkspace: access.canAccessWorkspace, avatar },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
