import 'server-only';
import { createHash } from 'node:crypto';
import { StorageError } from '../storage/contracts';
import { StorageRegistry } from '../storage/registry';
import { S3StorageProvider } from '../storage/s3-provider';
import { S3SdkTransport } from '../storage/s3-sdk-transport';
import { stagingReadConfig } from './remote-read-policy';

let registry: StorageRegistry | undefined;
let identity: string | undefined;
export const remoteReadEnabled = () => process.env.READER_STORAGE === 's3-staging-read';
export function remoteReadRegistry(): StorageRegistry {
  // Admission is checked every time, even if the registry has been created.
  const { id, config } = stagingReadConfig(process.env);
  // Configuration is fixed for the lifetime of the process; changes require restart.
  const next = createHash('sha256').update(JSON.stringify({id,config})).digest('hex');
  if (registry && identity !== next) throw new StorageError('invalid');
  if (!registry) {
    registry = new StorageRegistry([new S3StorageProvider(id, new S3SdkTransport(config))]);
    identity = next;
  }
  return registry;
}
