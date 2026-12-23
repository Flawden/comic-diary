import { Pool } from 'pg';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
const url = new URL(process.env.DATABASE_URL!);
if (url.hostname !== '127.0.0.1' || url.port !== '55872' || !/^\/cosmetic_rewards_review(?:_[a-f0-9]{8})?$/.test(url.pathname))
    throw Error('Disposable only');
if (!process.env.MEDIA_ROOT) throw Error('Explicit test MEDIA_ROOT required');
async function main() {
    const pool = new Pool({ connectionString: url.href });
    try {
        await mkdir('.qa', {recursive:true,mode:0o700});
        const synthetic = (await pool.query("SELECT id,role FROM users WHERE id IN (1,2) AND email LIKE 'cosmetic-%@example.invalid' ORDER BY id")).rows;
        if (synthetic.length !== 2 || synthetic[0].role !== 'ADMIN' || synthetic[1].role !== 'USER')
            throw Error('Synthetic fixture identity mismatch');
        const actors = [];
        for (const id of [1, 2]) {
            const token = randomBytes(32).toString('base64url');
            await pool.query("INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,now()+interval '1 day')", [id, createHash('sha256').update(token).digest('hex')]);
            actors.push({ id, token });
        }
        const filename = randomUUID() + '.webp';
        await mkdir(process.env.MEDIA_ROOT! + '/avatars', { recursive: true });
        await sharp(Buffer.from('<svg width="256" height="256"><rect width="256" height="256" fill="#344e46"/><circle cx="128" cy="95" r="47" fill="#eadbb5"/><ellipse cx="128" cy="234" rx="88" ry="80" fill="#b58e50"/></svg>')).webp().toFile(process.env.MEDIA_ROOT! + '/avatars/' + filename);
        await pool.query('UPDATE user_appearance SET avatar_filename=$2,revision=revision+1 WHERE user_id=$1', [2, filename]);
        await writeFile('.qa/cosmetic-private.json', JSON.stringify({ actors, media: process.env.MEDIA_ROOT }), {mode:0o600});
        const frame = await sharp(Buffer.from('<svg width="256" height="256"><circle cx="128" cy="128" r="116" fill="none" stroke="#9dbf8e" stroke-width="18"/></svg>')).png().toBuffer();
        await writeFile('.qa/cosmetic-upload.png', frame);
        console.log('Synthetic browser fixtures prepared; session values private.');
    }
    finally {
        await pool.end();
    }
}
main();
