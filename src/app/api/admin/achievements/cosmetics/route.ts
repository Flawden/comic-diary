import type { NextRequest } from 'next/server';
import { actor, envelope } from '@/modules/appearance/http';
import { readActor, body } from '@/modules/cosmetics/http';
import { frameTransaction, achievementDecorations, saveAchievementCosmetics } from '@/modules/cosmetics/service';
export function GET() { return envelope(async () => frameTransaction(await readActor(), true, c => achievementDecorations(c))); }
export function POST(r: NextRequest) { return envelope(async () => saveAchievementCosmetics(await actor(r, true), await body(r))); }
