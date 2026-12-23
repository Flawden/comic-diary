import type { NextRequest } from 'next/server';
import { actor, envelope } from '@/modules/appearance/http';
import { AppearanceError, strictObject } from '@/modules/appearance/policy';
import { readActor, body } from '@/modules/cosmetics/http';
import { listFrames, selectFrame, claimPublic } from '@/modules/cosmetics/service';
import { ownAppearance } from '@/modules/appearance/service';
import { processProgressRewards } from '@/modules/achievements/service';
export function GET(r: NextRequest) { return envelope(async () => { const who = await readActor(); await processProgressRewards(who.userId); return { ...await listFrames(who, false, '', '', Number(r.nextUrl.searchParams.get('page') ?? 1), r.nextUrl.searchParams.get('availability') ?? 'all'), appearance: await ownAppearance(who.userId) }; }); }
export function POST(r: NextRequest) { return envelope(async () => { const who = await actor(r), v = await body(r); if (v?.action === 'select') {
    strictObject(v, ['action', 'frameId', 'revision']);
    return selectFrame(who, v.frameId, v.revision);
} if (v?.action === 'claim') {
    strictObject(v, ['action', 'id']);
    return claimPublic(who, v.id);
} throw new AppearanceError(400, 'invalid_action'); }); }
