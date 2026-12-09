import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ProviderCredentialError,
  electronSecretProtection,
  type SecretProtection,
} from './provider-vault.js';

export { electronSecretProtection, type SecretProtection };

export class AiCredentialError extends Error {
  constructor(
    public readonly code: 'KEYCHAIN_UNAVAILABLE' | 'CREDENTIAL_INVALID' | 'CREDENTIAL_IO',
  ) {
    super(
      code === 'KEYCHAIN_UNAVAILABLE'
        ? 'Unlock or enable your operating-system keychain to store an AI API key.'
        : code === 'CREDENTIAL_INVALID'
          ? 'The saved AI API key could not be read. Save your API key again.'
          : 'The AI API key could not be stored or removed.',
    );
  }
}

const MAX_BYTES = 128 * 1024;
const DEFAULT_SLOT = 'ai-api-key';

function valid(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !/[\0\r\n]/.test(value) &&
    Buffer.byteLength(value) <= limit
  );
}

/** Main-process only encrypted API key storage backed by OS keychain protection. */
export class AiVault {
  private queue: Promise<void> = Promise.resolve();
  private directory: string;

  constructor(
    profile: string,
    private protection: SecretProtection,
  ) {
    this.directory = join(profile, 'ai-secrets');
  }

  async available() {
    return this.protection.available().catch(() => false);
  }

  private run<T>(work: () => Promise<T>) {
    const pending = this.queue.then(work, work);
    // Keep only completion in the queue, never a returned plaintext key.
    this.queue = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }

  private path(slot: string) {
    if (!valid(slot, 256)) throw new AiCredentialError('CREDENTIAL_INVALID');
    return join(this.directory, createHash('sha256').update(slot).digest('hex'));
  }

  private async requireProtection() {
    if (!(await this.available())) throw new AiCredentialError('KEYCHAIN_UNAVAILABLE');
  }

  private async save(slot: string, apiKey: string) {
    const filePath = this.path(slot);
    if (!valid(apiKey, 16384)) throw new AiCredentialError('CREDENTIAL_INVALID');
    await this.requireProtection();
    const temporary = `${filePath}.${randomUUID()}.tmp`;
    try {
      const bytes = await this.protection.encrypt(
        JSON.stringify({ version: 1, slot, key: apiKey }),
      );
      if (!bytes.length || bytes.length > MAX_BYTES)
        throw new AiCredentialError('CREDENTIAL_INVALID');
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const dirInfo = await lstat(this.directory);
      if (!dirInfo.isDirectory() || (process.platform !== 'win32' && (dirInfo.mode & 0o077) !== 0))
        throw new AiCredentialError('CREDENTIAL_IO');
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, filePath);
    } catch (error) {
      if (error instanceof AiCredentialError) throw error;
      if (error instanceof ProviderCredentialError && error.code === 'KEYCHAIN_UNAVAILABLE')
        throw new AiCredentialError('KEYCHAIN_UNAVAILABLE');
      // Never echo key material or OS error details to IPC or logs.
      throw new AiCredentialError('CREDENTIAL_IO');
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  has(slot: string = DEFAULT_SLOT): Promise<boolean> {
    return this.run(async () => {
      const filePath = this.path(slot);
      try {
        const info = await lstat(filePath);
        return (
          info.isFile() &&
          info.nlink === 1 &&
          info.size > 0 &&
          info.size <= MAX_BYTES &&
          (process.platform === 'win32' || (info.mode & 0o077) === 0)
        );
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        return false;
      }
    });
  }

  write(apiKey: string, slot: string = DEFAULT_SLOT) {
    return this.run(() => this.save(slot, apiKey));
  }

  read(slot: string = DEFAULT_SLOT): Promise<string | undefined> {
    return this.run(async () => {
      const filePath = this.path(slot);
      await this.requireProtection();
      let file;
      try {
        file = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw new AiCredentialError('CREDENTIAL_INVALID');
      }
      try {
        const metadata = await file.stat();
        if (
          !metadata.isFile() ||
          metadata.nlink !== 1 ||
          metadata.size > MAX_BYTES ||
          (process.platform !== 'win32' && (metadata.mode & 0o077) !== 0)
        )
          throw new AiCredentialError('CREDENTIAL_INVALID');
        const bytes = Buffer.alloc(MAX_BYTES + 1);
        let length = 0;
        while (length < bytes.length) {
          const read = await file.read(bytes, length, bytes.length - length, null);
          if (!read.bytesRead) break;
          length += read.bytesRead;
        }
        if (!length || length > MAX_BYTES) throw new AiCredentialError('CREDENTIAL_INVALID');
        const decrypted = await this.protection.decrypt(bytes.subarray(0, length));
        const value = JSON.parse(decrypted.result);
        if (value?.version !== 1 || value?.slot !== slot || !valid(value?.key, 16384))
          throw new AiCredentialError('CREDENTIAL_INVALID');
        if (decrypted.shouldReEncrypt) await this.save(slot, value.key);
        return value.key;
      } catch (error) {
        if (error instanceof AiCredentialError) throw error;
        if (error instanceof ProviderCredentialError && error.code === 'KEYCHAIN_UNAVAILABLE')
          throw new AiCredentialError('KEYCHAIN_UNAVAILABLE');
        throw new AiCredentialError('CREDENTIAL_INVALID');
      } finally {
        await file.close();
      }
    });
  }

  remove(slot: string = DEFAULT_SLOT) {
    return this.run(async () => {
      const filePath = this.path(slot);
      try {
        await rm(filePath, { force: true });
      } catch {
        throw new AiCredentialError('CREDENTIAL_IO');
      }
    });
  }
}
