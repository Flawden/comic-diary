import type { NextRequest } from 'next/server';
import { actor, envelope } from '@/modules/appearance/http';
import { readActor, body } from '@/modules/cosmetics/http';
import { listFrames, mutateFrame } from '@/modules/cosmetics/service';
export const runtime = 'nodejs';
export function GET(r: NextRequest) { return envelope(async () => listFrames(await readActor(), true, r.nextUrl.searchParams.get('q') ?? '', r.nextUrl.searchParams.get('state') ?? '', Number(r.nextUrl.searchParams.get('page') ?? 1))); }
export function POST(r: NextRequest) { return envelope(async () => mutateFrame(await actor(r, true), await body(r))); }
