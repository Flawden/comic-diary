import type { NextRequest } from 'next/server';
import { actor, boundedBody, envelope } from '@/modules/appearance/http';
import { AppearanceError } from '@/modules/appearance/policy';
import { uploadReward } from '@/modules/cosmetics/media';
export const runtime = 'nodejs';
export function POST(r: NextRequest) { return envelope(async () => { const who = await actor(r, true), kind = r.nextUrl.searchParams.get('kind'); if (kind !== 'FRAME' && kind !== 'ACHIEVEMENT')
    throw new AppearanceError(400, 'invalid_kind'); return uploadReward(who, kind, await boundedBody(r, 5242880), r.headers.get('content-type') ?? ''); }); }
