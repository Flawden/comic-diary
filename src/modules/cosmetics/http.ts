import { getCurrentSession } from '@/modules/auth/request-identity';
import { AppearanceError } from '@/modules/appearance/policy';
import { boundedBody } from '@/modules/appearance/http';
export async function readActor() { const s = await getCurrentSession(); if (!s)
    throw new AppearanceError(401, 'unauthorized'); return { userId: s.user.id, sessionId: s.sessionId }; }
export async function body(request: Request) {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json')
        throw new AppearanceError(415, 'unsupported_media_type');
    try {
        return JSON.parse((await boundedBody(request, 32768)).toString('utf8'));
    }
    catch (e) {
        if (e instanceof AppearanceError)
            throw e;
        throw new AppearanceError(400, 'invalid_request');
    }
}
