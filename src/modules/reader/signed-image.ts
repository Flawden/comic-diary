// Browser-only download boundary. Never send site credentials or referrer to S3.
// A grant is not persistent cache data; only verified image bytes may be cached.
const MAX = 12 * 1024 * 1024;
export async function fetchSignedImage(value: unknown, etag: string, signal: AbortSignal, request: typeof fetch = fetch): Promise<Blob> {
  if (!value || typeof value !== 'object') throw Error('image_grant');
  const g = value as Record<string, unknown>;
  if (g.kind !== 'signed-image-v1' || typeof g.url !== 'string' || g.url.length > 16384 ||
      typeof g.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(g.sha256) || etag !== '"'+g.sha256+'"' ||
      typeof g.bytes !== 'number' || !Number.isSafeInteger(g.bytes) || g.bytes < 1 || g.bytes > MAX ||
      typeof g.contentType !== 'string' || !['image/jpeg','image/png','image/webp'].includes(g.contentType) ||
      typeof g.expiresInSeconds !== 'number' || !Number.isInteger(g.expiresInSeconds) || g.expiresInSeconds < 1 || g.expiresInSeconds > 120) throw Error('image_grant');
  const url = new URL(g.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) throw Error('image_grant');
  const response = await request(g.url,{signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',mode:'cors'});
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== g.contentType || !response.body) {
    await response.body?.cancel().catch(()=>{}); throw Error('image_response');
  }
  const reader = response.body.getReader(), data = new Uint8Array(g.bytes);
  let n=0;
  try {
    for (;;) {
      const part=await reader.read(); if(part.done)break;
      if(part.value.length>data.length-n)throw Error('image_size');
      data.set(part.value,n);n+=part.value.length;
    }
  } catch (error) { await reader.cancel().catch(()=>{}); throw error; }
  finally { reader.releaseLock(); }
  if (n!==data.length || signal.aborted)throw Error('image_size');
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
  if(digest!==g.sha256 || signal.aborted)throw Error('image_integrity');
  return new Blob([data],{type:g.contentType});
}
