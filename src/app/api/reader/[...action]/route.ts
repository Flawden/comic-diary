import {processProgressRewards} from '@/modules/achievements/service';
import { readerImageEtag } from '@/modules/reader/image-etag';
import { NextRequest, NextResponse } from 'next/server';
import { invitationActor } from '@/modules/auth/beta-invitation-http';
import { getCurrentSession } from '@/modules/auth/request-identity';
import { hasPermission } from '@/modules/auth/permissions';
import { isSameOriginRequest } from '@/modules/auth/request-origin';
import { wholeResponse } from '@/modules/whole-comic/http';
import { WholeError } from '@/modules/whole-comic/policy';
import * as reader from '@/modules/reader/service';
import sharp from 'sharp';
export const runtime = 'nodejs';
let decoding = false, waiting = 0;
let maxWaiting = 0, maxActive = 0, decodeCount = 0, active = 0;
async function decode<T>(fn: () => Promise<T>) { if (decoding) {
    if (waiting >= 2)
        throw new WholeError(429, 'decode_busy');
    waiting++;
    maxWaiting = Math.max(maxWaiting, waiting);
    try {
        await new Promise<void>((resolve, reject) => { const start = Date.now(); const t = setInterval(() => { if (!decoding) {
            clearInterval(t);
            resolve();
        }
        else if (Date.now() - start > 3000) {
            clearInterval(t);
            reject(new WholeError(429, 'decode_busy'));
        } }, 20); });
    }
    finally {
        waiting--;
    }
} decoding = true; active++; maxActive = Math.max(maxActive, active); try {
    return await fn();
}
finally {
    active--;
    decoding = false;
} }
export async function GET(request: NextRequest, { params }: {
    params: Promise<{
        action: string[];
    }>;
}) {
    const { action } = await params;
    if (action[0] === 'image') {
        try {
            reader.requireReader();
            const actor = await invitationActor();
            if (action.length !== 2) throw new WholeError(404, 'not_found');
            if (reader.remoteReadEnabled()) {
                const grant = await reader.remoteImageGrant(actor, action[1], request.nextUrl.searchParams.get('preview') === '1', request.nextUrl.searchParams.get('thumbnail') === '1');
                return NextResponse.json(grant, {headers: {'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff', Vary:'Cookie'}});
            }
            const p = await reader.image(actor, action[1], request.nextUrl.searchParams.get('preview') === '1');
            const thumb=request.nextUrl.searchParams.get('thumbnail')==='1';
            const bytes=thumb?await decode(()=>sharp(p.bytes,{limitInputPixels:12000000}).timeout({seconds:5}).resize({width:160,height:160,fit:'inside',withoutEnlargement:true}).webp({quality:65}).toBuffer()):p.bytes;
            return new NextResponse(new Uint8Array(bytes), { headers: { 'Content-Type': thumb?'image/webp':p.mime, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } });
        }
        catch {
            return new NextResponse(null, { status: 404, headers: {'Cache-Control':'private, no-store'} });
        }
    }
    return wholeResponse(async () => { reader.requireReader(); const actor = await invitationActor(), id = Number(request.nextUrl.searchParams.get('comicId')); if (!Number.isSafeInteger(id) || id < 1)
        throw new WholeError(400, 'invalid_id'); const rawChapter=request.nextUrl.searchParams.get('chapterId'),chapterId=rawChapter===null?undefined:Number(rawChapter);
    if(chapterId!==undefined&&(!Number.isSafeInteger(chapterId)||chapterId<1))throw new WholeError(400,'invalid_chapter');
    if (action[0] === 'diagnostics') {
        reader.localAdapter();
        if (process.env.NODE_ENV !== 'development')
            throw new WholeError(404, 'not_found');
        await reader.editions(actor,id,chapterId);
        return { memory: process.memoryUsage(), decoding, waiting, maxActive, maxWaiting, decodeCount };
    } if (action[0] === 'editions') return reader.editions(actor,id,chapterId); if (action[0] === 'edition') return reader.read(actor,id,request.nextUrl.searchParams.get('preview')??undefined,chapterId); throw new WholeError(404, 'not_found'); });
}
export async function POST(request: NextRequest, { params }: {
    params: Promise<{
        action: string[];
    }>;
}) {
    return wholeResponse(async () => {
        reader.requireReader();
        if (!isSameOriginRequest(request))
            throw new WholeError(403, 'forbidden_origin');
        const actor = await invitationActor(), { action } = await params;
        if (action[0] === 'upload') {
            reader.localAdapter();
            const session = await getCurrentSession();
            if (!session || !hasPermission(session.user.role, 'EDIT_SHARED_CATALOG'))
                throw new WholeError(403, 'forbidden');
            return decode(async () => { decodeCount++; const length = Number(request.headers.get('content-length')); if (!Number.isSafeInteger(length) || length < 1 || length > 12 * 1024 ** 2)
                throw new WholeError(413, 'invalid_length'); const stream = request.body?.getReader(); if (!stream)
                throw new WholeError(400, 'empty'); const chunks: Uint8Array[] = []; let n = 0; try {
                for (;;) {
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    const r = await Promise.race([stream.read(), new Promise<never>((_, reject) => { timer = setTimeout(() => { void stream.cancel(); reject(new WholeError(408, 'upload_timeout')); }, 10000); })]).finally(() => clearTimeout(timer));
                    if (r.done)
                        break;
                    n += r.value.length;
                    if (n > length || n > 12 * 1024 ** 2) {
                        await stream.cancel();
                        throw new WholeError(413, 'too_large');
                    }
                    chunks.push(r.value);
                }
            }
            finally {
                stream.releaseLock();
            } if (n !== length)
                throw new WholeError(400, 'length_mismatch'); const bytes = Buffer.concat(chunks); const image = await Promise.resolve().then(() => sharp(bytes, { limitInputPixels: 12000000, failOn: 'error' }).timeout({ seconds: 5 })).catch(() => { throw new WholeError(400, 'invalid_image'); }); const meta = await image.metadata().catch(() => { throw new WholeError(400, 'invalid_image'); }); if (!meta.width || !meta.height || !['jpeg', 'png', 'webp'].includes(meta.format ?? '') || (meta.pages ?? 1) > 1)
                throw new WholeError(400, 'invalid_image'); await image.stats().catch(() => { throw new WholeError(400, 'invalid_image'); }); return reader.upload(actor, action[1], bytes, { width: meta.width, height: meta.height, mime: `image/${meta.format}` }); });
        }
        if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
            throw new WholeError(415, 'invalid_type');
        const stream = request.body?.getReader();
        if (!stream)
            throw new WholeError(400, 'invalid_request');
        let text = '';
        let size = 0;
        const decoder = new TextDecoder();
        try {
            for (;;) {
                const r = await stream.read();
                if (r.done)
                    break;
                size += r.value.length;
                if (size > 131072) {
                    await stream.cancel();
                    throw new WholeError(413, 'too_large');
                }
                text += decoder.decode(r.value, { stream: true });
            }
            text += decoder.decode();
        }
        finally {
            stream.releaseLock();
        }
        let input: unknown;
        try {
            input = JSON.parse(text);
        }
        catch {
            throw new WholeError(400, 'invalid_json');
        }
        if (!input || typeof input !== 'object' || Array.isArray(input))
            throw new WholeError(400, 'invalid_request');
        const body = input as Record<string, unknown>;
        if (action[0] === 'draft')
            return reader.create(actor, body);
        if (action[0] === 'mutate')
            return reader.mutate(actor, body);
        if (action[0] === 'event') {
            const result=await reader.event(actor, body);await processProgressRewards(actor.userId);return result;
        }
        throw new WholeError(404, 'not_found');
    });
}

export async function HEAD(request:NextRequest,{params}:{params:Promise<{action:string[]}>}){try{reader.requireReader();const {action}=await params;if(action[0]!=='image'||action.length!==2)return new NextResponse(null,{status:404});const actor=await invitationActor(),preview=request.nextUrl.searchParams.get('preview')==='1',thumb=request.nextUrl.searchParams.get('thumbnail')==='1';const sha=reader.remoteReadEnabled()?await reader.remoteImageMetadata(actor,action[1],preview,thumb):await reader.imageMetadata(actor,action[1],preview);return new NextResponse(null,{headers:{ETag:readerImageEtag(sha,thumb,reader.remoteReadEnabled()),'Cache-Control':'private, no-store',Vary:'Cookie'}});}catch{return new NextResponse(null,{status:404,headers:{'Cache-Control':'private, no-store'}});}}
