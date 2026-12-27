import type { NextRequest } from 'next/server';
import { actor, envelope } from '@/modules/appearance/http';
import { readActor, body } from '@/modules/cosmetics/http';
import { frameAchievementOptions, saveFrameAchievements } from '@/modules/cosmetics/service';
export const runtime = 'nodejs';
export function GET(r: NextRequest) { const p = r.nextUrl.searchParams; return envelope(async () => frameAchievementOptions(await readActor(), p.has('id') ? Number(p.get('id')) : null, p.get('q') ?? '', Number(p.get('page') ?? 1))); }
export function POST(r: NextRequest) { return envelope(async () => saveFrameAchievements(await actor(r, true), await body(r))); }
