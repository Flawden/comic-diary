import 'server-only';
import sharp from 'sharp';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool } from '@/db';
import { AppearanceError } from '@/modules/appearance/policy';
import { frameTransaction, type Actor } from './service';
import { MEDIA_ID } from './policy';
export const rewardRoot = () => path.join(process.env.MEDIA_ROOT || path.join(process.cwd(), '.media'), 'rewards');
export async function normalizeReward(bytes: Buffer, kind: 'FRAME' | 'ACHIEVEMENT', mime: string) {
    if (!bytes.length || bytes.length > 5242880)
        throw new AppearanceError(413, 'image_too_large', bytes.length ? 'file_size' : 'empty_file');
    try {
        const image = sharp(bytes, { limitInputPixels: 4194304, failOn: 'error' }).timeout({ seconds: 5 }), m = await image.metadata();
        if (!['png', 'webp'].includes(m.format ?? ''))
            throw new AppearanceError(400, 'invalid_image', 'unsupported_format');
        if (mime !== 'image/' + m.format)
            throw new AppearanceError(400, 'invalid_image', 'mime_mismatch');
        if ((m.pages ?? 1) > 1)
            throw new AppearanceError(400, 'invalid_image', 'animated_image');
        if (!m.width || !m.height || Math.min(m.width, m.height) < 64 || Math.max(m.width, m.height) > 2048)
            throw new AppearanceError(400, 'invalid_image', 'dimensions');
        if (kind === 'FRAME') {
            if (m.width !== m.height)
                throw new AppearanceError(400, 'invalid_image', 'not_square');
            if (!m.hasAlpha)
                throw new AppearanceError(400, 'invalid_image', 'no_transparency');
            const stats = await image.stats(), alpha = stats.channels[3];
            if (!alpha || alpha.min === 255)
                throw new AppearanceError(400, 'invalid_image', 'no_transparency');
            if (alpha.max === 0)
                throw new AppearanceError(400, 'invalid_image', 'fully_transparent');
        }
        const normalized = await image.webp({ quality: 90 }).toBuffer();
        if (normalized.length > 5242880)
            throw new AppearanceError(400, 'invalid_image', 'normalized_size');
        return { bytes: normalized, width: m.width, height: m.height };
    }
    catch (e) {
        if (e instanceof AppearanceError) throw e;
        throw new AppearanceError(400, 'invalid_image', 'unreadable_image');
    }
}
export async function uploadReward(who: Actor, kind: 'FRAME' | 'ACHIEVEMENT', bytes: Buffer, mime: string) {
    // Revalidate authority before image work or filesystem writes, not just at the HTTP boundary.
    return frameTransaction(who, true, async (c) => {
        const n = await normalizeReward(bytes, kind, mime), id = randomUUID(), filename = id + '.webp';
        await mkdir(rewardRoot(), { recursive: true });
        // Append-only, like avatars: DB snapshot + later MEDIA_ROOT backup remains recoverable.
        await writeFile(path.join(rewardRoot(), filename), n.bytes, { flag: 'wx', mode: 0o600 });
        await c.query('INSERT INTO cosmetic_media(id,kind,filename,sha256,bytes,width,height,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [id, kind, filename, createHash('sha256').update(n.bytes).digest('hex'), n.bytes.length, n.width, n.height, who.userId]);
        return { id, url: '/media/rewards/' + filename };
    });
}
export async function readReward(filename: string, admin = false) {
    const id = filename.slice(0, -5);
    if (!MEDIA_ID.test(id) || filename !== id + '.webp')
        return null;
    const row = (await pool.query(`SELECT m.filename FROM cosmetic_media m WHERE m.id=$1 AND ($2 OR EXISTS(SELECT 1 FROM cosmetic_frames f WHERE f.media_id=m.id AND f.state<>'DRAFT') OR EXISTS(SELECT 1 FROM achievement_cosmetics a JOIN achievement_definitions d ON d.id=a.achievement_id WHERE a.image_id=m.id AND d.state<>'DRAFT'))`, [id, admin])).rows[0];
    if (!row)
        return null;
    try {
        return await readFile(path.join(rewardRoot(), row.filename));
    }
    catch {
        return null;
    }
}
