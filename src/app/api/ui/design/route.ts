import { NextResponse } from "next/server";
import { getDesignAppearance } from "@/shared/theme/design-server";

export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json(await getDesignAppearance(), { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}
