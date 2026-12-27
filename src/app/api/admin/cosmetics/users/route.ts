import type { NextRequest } from 'next/server';
import { envelope } from '@/modules/appearance/http';
import { readActor } from '@/modules/cosmetics/http';
import { findUsers, pagedFrameUsers } from '@/modules/cosmetics/service';
export function GET(r: NextRequest) { return envelope(async () => { const p = r.nextUrl.searchParams; const who = await readActor(); return p.has('page') ? pagedFrameUsers(who, p.get('q') ?? '', Number(p.get('page')), p.has('frameId') ? Number(p.get('frameId')) : null, (p.get('selected') ?? '').split(',').filter(Boolean).map(Number)) : findUsers(who, p.get('q') ?? ''); }); }
