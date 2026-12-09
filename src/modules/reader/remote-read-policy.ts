import { StorageError, validStorageId } from '../storage/contracts';

// Read-only staging admission. No production or implicit AWS configuration.
export function stagingReadConfig(env: NodeJS.ProcessEnv) {
  let db: URL;
  try { db = new URL(env.DATABASE_URL ?? ''); } catch { throw new StorageError('invalid'); }
  if (env.READER_MVP_ENABLED !== 'true' || env.READER_STORAGE !== 's3-staging-read' ||
      env.NODE_ENV !== 'production' || env.COMIC_DIARY_DEPLOYMENT_ENV !== 'staging' ||
      db.protocol !== 'postgresql:' || db.hostname !== 'db' || db.port !== '5432' ||
      db.pathname !== '/comic_diary_stage' || db.username !== 'comic_stage') throw new StorageError('invalid');
  const id = env.READER_S3_STORAGE_ID ?? '';
  validStorageId(id);
  if (id === 'reader-local-test-db') throw new StorageError('invalid');
  const config = { enabled: true, environment: 'staging' as const,
    endpoint: env.READER_S3_ENDPOINT ?? '', region: env.READER_S3_REGION ?? '',
    bucket: env.READER_S3_BUCKET ?? '', accessKeyId: env.READER_S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.READER_S3_SECRET_ACCESS_KEY ?? '', forcePathStyle: true };
  return { id, config };
}
