import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  sshGenerateKeyOptionsSchema,
  sshKeyListSchema,
  sshKeyTypeSchema,
  sshPublicKeySchema,
  type SshGenerateKeyOptions,
  type SshKeyList,
  type SshPublicKey,
} from '@openkraken/ipc-contract';
import { ProviderError } from './provider-error.js';

const execFileAsync = promisify(execFileCallback);
const MAX_PUBLIC_KEY_BYTES = 16 * 1024;
const MAX_KEYS = 200;

export type ParsedPublicKey = {
  keyType: SshPublicKey['keyType'];
  comment: string;
  fingerprint: string;
  publicKey: string;
};

function hasDisallowedControl(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code <= 0x1f && code !== 0x09) || code === 0x7f) return true;
  }
  return false;
}

export function parseOpenSshPublicKey(raw: string): ParsedPublicKey | null {
  const normalized = raw.replace(/\r?\n$/, '');
  if (
    !normalized ||
    normalized.includes('\n') ||
    normalized.includes('\r') ||
    normalized.includes('\0')
  )
    return null;
  if (normalized.includes('-----BEGIN')) return null;
  if (hasDisallowedControl(normalized)) return null;
  const trimmed = normalized.trim();
  const match = /^(\S+)\s+([A-Za-z0-9+/]+=*)(?:\s+(.*))?$/.exec(trimmed);
  if (!match) return null;
  const [, rawType, blob, rawComment] = match;
  const typeResult = sshKeyTypeSchema.safeParse(rawType);
  if (!typeResult.success || !blob) return null;
  const decoded = Buffer.from(blob, 'base64');
  if (decoded.length < 16 || decoded.length > MAX_PUBLIC_KEY_BYTES) return null;
  if (decoded.toString('base64') !== blob) return null;
  // OpenSSH wire format prefixes the blob with a 4-byte big-endian length + ASCII key type.
  const prefixLength = decoded.readUInt32BE(0);
  if (prefixLength <= 0 || 4 + prefixLength > decoded.length) return null;
  const embeddedType = decoded.subarray(4, 4 + prefixLength).toString('ascii');
  if (embeddedType !== typeResult.data) return null;
  const digest = createHash('sha256').update(decoded).digest('base64').replace(/=+$/, '');
  const comment = (rawComment ?? '').trim().slice(0, 512);
  return {
    keyType: typeResult.data,
    comment,
    fingerprint: `SHA256:${digest}`,
    publicKey: comment ? `${typeResult.data} ${blob} ${comment}` : `${typeResult.data} ${blob}`,
  };
}

function keyIdFor(filePath: string) {
  return createHash('sha256').update(filePath).digest('hex');
}

async function existsLstat(filePath: string) {
  try {
    await lstat(filePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function readBoundedPublicKeyFile(filePath: string): Promise<ParsedPublicKey | null> {
  if (!filePath.endsWith('.pub')) return null;
  let handle;
  try {
    handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const info = await handle.stat();
    if (!info.isFile() || info.size === 0 || info.size > MAX_PUBLIC_KEY_BYTES) return null;
    const buffer = Buffer.alloc(MAX_PUBLIC_KEY_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const read = await handle.read(buffer, offset, buffer.length - offset, null);
      if (!read.bytesRead) break;
      offset += read.bytesRead;
    }
    if (offset === 0 || offset > MAX_PUBLIC_KEY_BYTES) return null;
    return parseOpenSshPublicKey(buffer.subarray(0, offset).toString('utf8'));
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export type SshKeygenRunner = (args: string[], signal?: AbortSignal) => Promise<void>;

async function defaultKeygenRunner(args: string[], signal?: AbortSignal) {
  await execFileAsync('ssh-keygen', args, {
    shell: false,
    timeout: 30000,
    windowsHide: true,
    signal,
  });
}

/** Manages local OpenSSH public key discovery and Ed25519 generation without ever reading private keys. */
export class SshKeyService {
  private knownKeys = new Map<string, { path: string; fingerprint: string }>();
  constructor(
    private sshDir: string,
    private runKeygen: SshKeygenRunner = defaultKeygenRunner,
  ) {}

  async list(): Promise<SshKeyList> {
    const directory = resolve(this.sshDir);
    let stats;
    try {
      stats = await lstat(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return sshKeyListSchema.parse({ directory, keys: [], skipped: 0 });
      }
      throw new ProviderError('SSH_KEYS_UNREADABLE', 'The ~/.ssh directory could not be read.');
    }
    if (stats.isSymbolicLink() || !stats.isDirectory())
      throw new ProviderError(
        'SSH_KEYS_UNREADABLE',
        'The ~/.ssh location is not a regular directory.',
      );
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      throw new ProviderError('SSH_KEYS_UNREADABLE', 'The ~/.ssh directory could not be listed.');
    }
    const pubEntries = entries
      .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.pub'))
      .sort((a, b) => a.name.localeCompare(b.name));
    const keys: SshPublicKey[] = [];
    let skipped = 0;
    for (const entry of pubEntries) {
      if (keys.length >= MAX_KEYS) {
        skipped++;
        continue;
      }
      const fullPath = join(directory, entry.name);
      if (dirname(fullPath) !== directory) {
        skipped++;
        continue;
      }
      const parsed = await readBoundedPublicKeyFile(fullPath);
      if (!parsed) {
        skipped++;
        continue;
      }
      const id = keyIdFor(fullPath);
      const item = sshPublicKeySchema.safeParse({
        id,
        fileName: entry.name,
        keyType: parsed.keyType,
        comment: parsed.comment,
        fingerprint: parsed.fingerprint,
      });
      if (!item.success) {
        skipped++;
        continue;
      }
      this.knownKeys.set(id, { path: fullPath, fingerprint: item.data.fingerprint });
      keys.push(item.data);
    }
    return sshKeyListSchema.parse({ directory, keys, skipped });
  }

  async generate(
    input: SshGenerateKeyOptions,
    chooseDestination?: (defaultPath: string) => Promise<string | undefined>,
    signal?: AbortSignal,
  ): Promise<SshPublicKey> {
    const options = sshGenerateKeyOptionsSchema.parse(input);
    signal?.throwIfAborted();
    const directory = resolve(this.sshDir);
    let targetPath: string;
    if (options.chooseLocation) {
      if (!chooseDestination)
        throw new ProviderError(
          'SSH_KEYGEN_FAILED',
          'A destination picker is not available in this context.',
        );
      const chosen = await chooseDestination(join(directory, options.fileName));
      if (!chosen) throw new ProviderError('CANCELLED', 'SSH key generation cancelled.');
      const resolved = resolve(chosen);
      if (resolved.endsWith('.pub'))
        throw new ProviderError(
          'SSH_KEY_PATH',
          'Choose the base key path without the .pub extension.',
        );
      targetPath = resolved;
    } else {
      await this.ensureDirectory(directory);
      targetPath = join(directory, options.fileName);
      if (dirname(targetPath) !== directory)
        throw new ProviderError('SSH_KEY_PATH', 'Choose a valid key file name inside ~/.ssh.');
    }
    const parent = dirname(targetPath);
    await this.ensureDirectory(parent);
    const pubPath = `${targetPath}.pub`;
    if ((await existsLstat(targetPath)) || (await existsLstat(pubPath)))
      throw new ProviderError(
        'SSH_KEY_EXISTS',
        'A key file already exists at that destination. Choose a different file name.',
      );
    signal?.throwIfAborted();
    try {
      await this.runKeygen(
        ['-t', 'ed25519', '-C', options.comment, '-f', targetPath, '-N', options.passphrase],
        signal,
      );
    } catch {
      if (signal?.aborted) throw new ProviderError('CANCELLED', 'SSH key generation cancelled.');
      // Never rethrow execFile errors directly because Node includes CLI arguments (-N passphrase).
      throw new ProviderError(
        'SSH_KEYGEN_FAILED',
        'Could not generate the Ed25519 SSH key. Check that ssh-keygen is installed and the destination is writable.',
      );
    }
    if (process.platform !== 'win32') {
      await chmod(targetPath, 0o600).catch(() => {});
      await chmod(pubPath, 0o644).catch(() => {});
    }
    const parsed = await readBoundedPublicKeyFile(pubPath);
    if (!parsed)
      throw new ProviderError(
        'SSH_KEYGEN_FAILED',
        'The generated public key file could not be validated.',
      );
    const id = keyIdFor(pubPath);
    const key = sshPublicKeySchema.parse({
      id,
      fileName: basename(pubPath),
      keyType: parsed.keyType,
      comment: parsed.comment,
      fingerprint: parsed.fingerprint,
    });
    this.knownKeys.set(id, { path: pubPath, fingerprint: key.fingerprint });
    return key;
  }

  async readValidatedPublicKey(keyId: string, expectedFingerprint: string) {
    const entry = this.knownKeys.get(keyId);
    if (!entry)
      throw new ProviderError(
        'SSH_KEY_NOT_FOUND',
        'The selected SSH key is no longer loaded. Refresh SSH keys and select it again.',
      );
    const parsed = await readBoundedPublicKeyFile(entry.path);
    if (!parsed)
      throw new ProviderError(
        'SSH_KEY_INVALID',
        'The selected .pub file could not be read or is not a valid OpenSSH public key.',
      );
    if (parsed.fingerprint !== expectedFingerprint)
      throw new ProviderError(
        'STALE_SSH_KEY',
        'The selected public key changed on disk. Refresh SSH keys and review it again before uploading.',
      );
    return parsed;
  }

  private async ensureDirectory(directory: string) {
    try {
      const info = await lstat(directory);
      if (info.isSymbolicLink() || !info.isDirectory())
        throw new ProviderError(
          'SSH_KEY_PATH',
          'The SSH key directory is not a regular directory.',
        );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        return;
      }
      if (error instanceof ProviderError) throw error;
      throw new ProviderError('SSH_KEY_PATH', 'The SSH key directory could not be prepared.');
    }
  }
}
