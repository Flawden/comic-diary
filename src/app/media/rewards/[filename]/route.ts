import { NextResponse } from 'next/server';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { readReward } from '@/modules/cosmetics/media';
export const runtime = 'nodejs';
export async function GET(_r: Request, { params }: {
    params: Promise<{
        filename: string;
    }>;
}) {
    const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };
    try {
        const s = await getCurrentSession(), bytes = await readReward((await params).filename, s?.user.role === 'ADMIN');
        return new NextResponse(bytes ? new Uint8Array(bytes) : null, { status: bytes ? 200 : 404, headers: { ...headers, 'Content-Type': 'image/webp' } });
    }
    catch {
        return new NextResponse(null, { status: 503, headers });
    }
}
