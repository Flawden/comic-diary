import type { NextRequest } from 'next/server';
import { envelope } from '@/modules/appearance/http';
import { readActor } from '@/modules/cosmetics/http';
import { findUsers } from '@/modules/cosmetics/service';
export function GET(r: NextRequest) { return envelope(async () => findUsers(await readActor(), r.nextUrl.searchParams.get('q') ?? '')); }
