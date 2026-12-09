import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, rename, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';

export interface SecretProtection {
  available(): Promise<boolean>;
  encrypt(text: string): Promise<Buffer>;
  decrypt(bytes: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}
export function electronSecretProtection(
  storage: Pick<
    Electron.SafeStorage,
    | 'isAsyncEncryptionAvailable'
    | 'getSelectedStorageBackend'
    | 'encryptStringAsync'
    | 'decryptStringAsync'
  >,
  platform: NodeJS.Platform = process.platform,
): SecretProtection {
  const available = async () => {
    if (!(await storage.isAsyncEncryptionAvailable())) return false;
    return (
      platform !== 'linux' ||
      ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(
        storage.getSelectedStorageBackend(),
      )
    );
  };
  const requireProtection = async () => {
    if (!(await available())) throw new ProviderCredentialError('KEYCHAIN_UNAVAILABLE');
  };
  return {
    available,
    encrypt: async (text) => {
      await requireProtection();
      return storage.encryptStringAsync(text);
    },
    decrypt: async (bytes) => {
      await requireProtection();
      return storage.decryptStringAsync(bytes);
    },
  };
}
export class ProviderCredentialError extends Error {
  constructor(
    public readonly code: 'KEYCHAIN_UNAVAILABLE' | 'CREDENTIAL_INVALID' | 'CREDENTIAL_IO',
  ) {
    super(
      code === 'KEYCHAIN_UNAVAILABLE'
        ? 'Unlock or enable your operating-system keychain to connect a provider.'
        : code === 'CREDENTIAL_INVALID'
          ? 'The saved provider credential could not be read. Reconnect the account.'
          : 'The provider credential could not be stored or removed.',
    );
  }
}
export type VaultEntryStatus = 'present' | 'missing' | 'corrupt' | 'locked';

const MAX_BYTES = 128 * 1024;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const TEMP_FILE_PATTERN =
  /^[0-9a-f]{64}\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/;

function valid(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !/[\0\r\n]/.test(value) &&
    Buffer.byteLength(value) <= limit
  );
}
function isSafePrivateFile(info: { isFile(): boolean; nlink: number; size: number; mode: number }) {
  return (
    info.isFile() &&
    info.nlink === 1 &&
    info.size <= MAX_BYTES &&
    (process.platform === 'win32' || (info.mode & 0o077) === 0)
  );
}
/** Main-process only. Callers bind account IDs to a validated provider, origin and identity. */
export class ProviderVault {
  private queue: Promise<void> = Promise.resolve();
  private directory: string;
  constructor(
    profile: string,
    private protection: SecretProtection,
  ) {
    this.directory = join(profile, 'provider-secrets');
  }
  async available() {
    return this.protection.available().catch(() => false);
  }
  private run<T>(work: () => Promise<T>) {
    const pending = this.queue.then(work, work);
    // Keep only completion in the queue, never a returned plaintext credential.
    this.queue = pending.then(
      () => {},
      () => {},
    );
    return pending;
  }
  hashOf(account: string) {
    if (!valid(account, 4096)) throw new ProviderCredentialError('CREDENTIAL_INVALID');
    return createHash('sha256').update(account).digest('hex');
  }
  private path(account: string) {
    return join(this.directory, this.hashOf(account));
  }
  private async requireProtection() {
    if (!(await this.available())) throw new ProviderCredentialError('KEYCHAIN_UNAVAILABLE');
  }
  private async save(account: string, token: string) {
    const path = this.path(account);
    if (!valid(token, 16384)) throw new ProviderCredentialError('CREDENTIAL_INVALID');
    await this.requireProtection();
    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      const bytes = await this.protection.encrypt(JSON.stringify({ version: 1, account, token }));
      if (!bytes.length || bytes.length > MAX_BYTES)
        throw new ProviderCredentialError('CREDENTIAL_INVALID');
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const dirInfo = await lstat(this.directory);
      if (!dirInfo.isDirectory() || (process.platform !== 'win32' && (dirInfo.mode & 0o077) !== 0))
        throw new ProviderCredentialError('CREDENTIAL_IO');
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, path);
    } catch (error) {
      if (error instanceof ProviderCredentialError) throw error;
      // Neither OS errors nor filesystem errors may echo credential material to IPC/logs.
      throw new ProviderCredentialError('CREDENTIAL_IO');
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }
  private async readUnlocked(account: string): Promise<string | undefined> {
    const path = this.path(account);
    await this.requireProtection();
    let file;
    try {
      file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new ProviderCredentialError('CREDENTIAL_INVALID');
    }
    try {
      const metadata = await file.stat();
      if (!isSafePrivateFile(metadata) || metadata.size === 0)
        throw new ProviderCredentialError('CREDENTIAL_INVALID');
      const bytes = Buffer.alloc(MAX_BYTES + 1);
      let length = 0;
      while (length < bytes.length) {
        const read = await file.read(bytes, length, bytes.length - length, null);
        if (!read.bytesRead) break;
        length += read.bytesRead;
      }
      if (!length || length > MAX_BYTES) throw new ProviderCredentialError('CREDENTIAL_INVALID');
      const decrypted = await this.protection.decrypt(bytes.subarray(0, length));
      const value = JSON.parse(decrypted.result);
      if (value?.version !== 1 || value?.account !== account || !valid(value?.token, 16384))
        throw new ProviderCredentialError('CREDENTIAL_INVALID');
      if (decrypted.shouldReEncrypt) await this.save(account, value.token);
      return value.token;
    } catch (error) {
      if (error instanceof ProviderCredentialError) throw error;
      throw new ProviderCredentialError('CREDENTIAL_INVALID');
    } finally {
      await file.close();
    }
  }
  write(account: string, token: string) {
    return this.run(() => this.save(account, token));
  }
  read(account: string): Promise<string | undefined> {
    return this.run(() => this.readUnlocked(account));
  }
  inspect(account: string): Promise<VaultEntryStatus> {
    return this.run(async () => {
      const path = this.path(account);
      let info;
      try {
        info = await lstat(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
        return 'corrupt';
      }
      if (info.isSymbolicLink() || !isSafePrivateFile(info) || info.size === 0) return 'corrupt';
      if (!(await this.available())) return 'locked';
      try {
        const token = await this.readUnlocked(account);
        return token === undefined ? 'missing' : 'present';
      } catch (error) {
        if (error instanceof ProviderCredentialError && error.code === 'KEYCHAIN_UNAVAILABLE')
          return 'locked';
        return 'corrupt';
      }
    });
  }
  listHashes(): Promise<string[]> {
    return this.run(async () => {
      let names: string[];
      try {
        const dirInfo = await lstat(this.directory);
        if (!dirInfo.isDirectory()) return [];
        names = await readdir(this.directory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        return [];
      }
      return names.filter((name) => HASH_PATTERN.test(name)).sort();
    });
  }
  cleanupTempFiles(): Promise<number> {
    return this.run(async () => {
      let names: string[];
      try {
        const dirInfo = await lstat(this.directory);
        if (
          !dirInfo.isDirectory() ||
          (process.platform !== 'win32' && (dirInfo.mode & 0o077) !== 0)
        )
          return 0;
        names = await readdir(this.directory);
      } catch {
        return 0;
      }
      let removed = 0;
      for (const name of names) {
        if (!TEMP_FILE_PATTERN.test(name)) continue;
        const filePath = join(this.directory, name);
        try {
          const info = await lstat(filePath);
          if (!info.isSymbolicLink() && isSafePrivateFile(info)) {
            await rm(filePath, { force: true });
            removed++;
          }
        } catch {
          /* Ignore transient races or unreadable files. */
        }
      }
      return removed;
    });
  }
  quarantineCorrupt(account: string): Promise<string | null> {
    return this.run(async () => {
      const path = this.path(account);
      try {
        const info = await lstat(path);
        if (info.isSymbolicLink() || !info.isFile()) return null;
        const backupPath = join(
          this.directory,
          `${basename(path)}.corrupt-${Date.now()}-${randomUUID()}`,
        );
        await rename(path, backupPath);
        if (process.platform !== 'win32') await chmod(backupPath, 0o600).catch(() => {});
        return backupPath;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new ProviderCredentialError('CREDENTIAL_IO');
      }
    });
  }
  remove(account: string) {
    return this.run(async () => {
      const path = this.path(account);
      try {
        await rm(path, { force: true });
      } catch {
        throw new ProviderCredentialError('CREDENTIAL_IO');
      }
    });
  }
  removeByHash(hash: string) {
    return this.run(async () => {
      if (!HASH_PATTERN.test(hash)) throw new ProviderCredentialError('CREDENTIAL_INVALID');
      const path = join(this.directory, hash);
      try {
        await rm(path, { force: true });
      } catch {
        throw new ProviderCredentialError('CREDENTIAL_IO');
      }
    });
  }
}
