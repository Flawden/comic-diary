import { WholeError } from '@/modules/whole-comic/policy';
export const enabled = () => process.env.READER_MVP_ENABLED === 'true';
export function requireReader() { if (!enabled())
    throw new WholeError(404, 'not_found'); }
export function localAdapter() { const u = new URL(process.env.DATABASE_URL!); if (process.env.READER_STORAGE !== 'local-test-db' || u.hostname !== '127.0.0.1' || !((u.pathname === '/reader_integration' && u.port === '55618') || (u.pathname === '/reader_chapters' && u.port === '55770' && u.username === 'reader_chapters')))
    throw new WholeError(503, 'storage_unavailable'); }
