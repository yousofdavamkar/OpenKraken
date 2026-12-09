import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  jiraDeploymentSchema,
  jiraEmailSchema,
  jiraTokenSchema,
  type JiraDeployment,
} from '@openkraken/ipc-contract';
import {
  ProviderCredentialError,
  electronSecretProtection,
  type SecretProtection,
} from './provider-vault.js';

export { electronSecretProtection, type SecretProtection };

export interface JiraStoredCredential {
  deployment: JiraDeployment;
  email?: string;
  token: string;
}

export class JiraCredentialError extends Error {
  constructor(
    public readonly code: 'KEYCHAIN_UNAVAILABLE' | 'CREDENTIAL_INVALID' | 'CREDENTIAL_IO',
  ) {
    super(
      code === 'KEYCHAIN_UNAVAILABLE'
        ? 'Unlock or enable your operating-system keychain to connect a Jira account.'
        : code === 'CREDENTIAL_INVALID'
          ? 'The saved Jira credential could not be read. Reconnect the account.'
          : 'The Jira credential could not be stored or removed.',
    );
  }
}

const MAX_BYTES = 128 * 1024;

function validAccountKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !/[\0\r\n]/.test(value) &&
    Buffer.byteLength(value) <= 4096
  );
}

function validateCredential(credential: JiraStoredCredential): JiraStoredCredential {
  const deployment = jiraDeploymentSchema.safeParse(credential.deployment);
  const token = jiraTokenSchema.safeParse(credential.token);
  if (!deployment.success || !token.success) throw new JiraCredentialError('CREDENTIAL_INVALID');
  if (deployment.data === 'cloud') {
    const email = jiraEmailSchema.safeParse(credential.email);
    if (!email.success) throw new JiraCredentialError('CREDENTIAL_INVALID');
    return { deployment: 'cloud', email: email.data, token: token.data };
  }
  if (credential.email !== undefined) throw new JiraCredentialError('CREDENTIAL_INVALID');
  return { deployment: 'server', token: token.data };
}

/** Main-process only encrypted Jira credential storage backed by OS keychain protection. */
export class JiraVault {
  private queue: Promise<void> = Promise.resolve();
  private directory: string;

  constructor(
    profile: string,
    private protection: SecretProtection,
  ) {
    this.directory = join(profile, 'jira-secrets');
  }

  async available() {
    return this.protection.available().catch(() => false);
  }

  async idle() {
    await this.queue;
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

  private path(accountKey: string) {
    if (!validAccountKey(accountKey)) throw new JiraCredentialError('CREDENTIAL_INVALID');
    return join(this.directory, createHash('sha256').update(accountKey).digest('hex'));
  }

  private async requireProtection() {
    if (!(await this.available())) throw new JiraCredentialError('KEYCHAIN_UNAVAILABLE');
  }

  private async save(accountKey: string, credential: JiraStoredCredential) {
    const filePath = this.path(accountKey);
    const validated = validateCredential(credential);
    await this.requireProtection();
    const temporary = `${filePath}.${randomUUID()}.tmp`;
    try {
      const bytes = await this.protection.encrypt(
        JSON.stringify({
          version: 1,
          accountKey,
          deployment: validated.deployment,
          ...(validated.email ? { email: validated.email } : {}),
          token: validated.token,
        }),
      );
      if (!bytes.length || bytes.length > MAX_BYTES)
        throw new JiraCredentialError('CREDENTIAL_INVALID');
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const dirInfo = await lstat(this.directory);
      if (!dirInfo.isDirectory() || (process.platform !== 'win32' && (dirInfo.mode & 0o077) !== 0))
        throw new JiraCredentialError('CREDENTIAL_IO');
      const handle = await open(temporary, 'wx', 0o600);
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporary, filePath);
    } catch (error) {
      if (error instanceof JiraCredentialError) throw error;
      if (error instanceof ProviderCredentialError && error.code === 'KEYCHAIN_UNAVAILABLE')
        throw new JiraCredentialError('KEYCHAIN_UNAVAILABLE');
      // Never echo credential material or OS error details to IPC or logs.
      throw new JiraCredentialError('CREDENTIAL_IO');
    } finally {
      await rm(temporary, { force: true }).catch(() => {});
    }
  }

  write(accountKey: string, credential: JiraStoredCredential) {
    return this.run(() => this.save(accountKey, credential));
  }

  read(accountKey: string): Promise<JiraStoredCredential | undefined> {
    return this.run(async () => {
      const filePath = this.path(accountKey);
      await this.requireProtection();
      let file;
      try {
        file = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw new JiraCredentialError('CREDENTIAL_INVALID');
      }
      try {
        const metadata = await file.stat();
        if (
          !metadata.isFile() ||
          metadata.nlink !== 1 ||
          metadata.size > MAX_BYTES ||
          (process.platform !== 'win32' && (metadata.mode & 0o077) !== 0)
        )
          throw new JiraCredentialError('CREDENTIAL_INVALID');
        const bytes = Buffer.alloc(MAX_BYTES + 1);
        let length = 0;
        while (length < bytes.length) {
          const read = await file.read(bytes, length, bytes.length - length, null);
          if (!read.bytesRead) break;
          length += read.bytesRead;
        }
        if (!length || length > MAX_BYTES) throw new JiraCredentialError('CREDENTIAL_INVALID');
        const decrypted = await this.protection.decrypt(bytes.subarray(0, length));
        const parsed: unknown = JSON.parse(decrypted.result);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
          throw new JiraCredentialError('CREDENTIAL_INVALID');
        const record = parsed as Record<string, unknown>;
        if (record.version !== 1 || record.accountKey !== accountKey)
          throw new JiraCredentialError('CREDENTIAL_INVALID');
        const credential = validateCredential({
          deployment: record.deployment as JiraDeployment,
          ...(record.email !== undefined ? { email: record.email as string } : {}),
          token: record.token as string,
        });
        if (decrypted.shouldReEncrypt) await this.save(accountKey, credential);
        return credential;
      } catch (error) {
        if (error instanceof JiraCredentialError) throw error;
        if (error instanceof ProviderCredentialError && error.code === 'KEYCHAIN_UNAVAILABLE')
          throw new JiraCredentialError('KEYCHAIN_UNAVAILABLE');
        throw new JiraCredentialError('CREDENTIAL_INVALID');
      } finally {
        await file.close();
      }
    });
  }

  remove(accountKey: string) {
    return this.run(async () => {
      const filePath = this.path(accountKey);
      try {
        await rm(filePath, { force: true });
      } catch {
        throw new JiraCredentialError('CREDENTIAL_IO');
      }
    });
  }
}
