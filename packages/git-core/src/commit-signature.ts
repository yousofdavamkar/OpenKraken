import {
  commitSignatureSchema,
  commitSignatureTrustSchema,
  oidSchema,
  type CommitSignature,
} from '@openkraken/ipc-contract';
import { GitError, type RunOptions, type runGit } from './runner.js';

const statusByCode: Record<CommitSignature['code'], CommitSignature['status']> = {
  G: 'valid',
  B: 'bad',
  U: 'unknown-validity',
  X: 'expired',
  Y: 'expired-key',
  R: 'revoked-key',
  E: 'cannot-check',
  N: 'unsigned',
};

function optionalField(raw: string | undefined, max: number) {
  const value = raw?.trim();
  return value ? value.slice(0, max) : undefined;
}

export function parseCommitSignature(stdout: string, stderr = ''): CommitSignature {
  const line = stdout.replace(/\r?\n$/, '');
  const [rawCode = '', rawSigner, rawKeyId, rawFingerprint, rawTrust] = line.split('\0');
  const trimmedCode = rawCode.trim();
  let code: CommitSignature['code'] = Object.hasOwn(statusByCode, trimmedCode)
    ? (trimmedCode as CommitSignature['code'])
    : 'E';
  // Git emits `N` with an stderr diagnostic when SSH verification cannot locate allowedSignersFile.
  if (code === 'N' && /allowedSignersFile|gpg|signature/i.test(stderr)) code = 'E';
  const signer = optionalField(rawSigner, 1024);
  const keyId = optionalField(rawKeyId, 256);
  const fingerprint = optionalField(rawFingerprint, 256);
  const parsedTrust = commitSignatureTrustSchema.safeParse(rawTrust?.trim());
  const trust = parsedTrust.success ? parsedTrust.data : undefined;
  return commitSignatureSchema.parse({
    code,
    status: statusByCode[code],
    ...(signer ? { signer } : {}),
    ...(keyId ? { keyId } : {}),
    ...(fingerprint ? { fingerprint } : {}),
    ...(trust ? { trust } : {}),
  });
}

export async function commitSignature(
  run: (args: string[], options?: RunOptions) => ReturnType<typeof runGit>,
  input: string,
  signal?: AbortSignal,
): Promise<CommitSignature> {
  const oid = oidSchema.parse(input);
  try {
    const result = await run(
      ['log', '-1', '--no-show-signature', '--format=%G?%x00%GS%x00%GK%x00%GF%x00%GT', oid, '--'],
      { signal, maxBytes: 65536, timeoutMs: 15000 },
    );
    return parseCommitSignature(result.stdout.toString('utf8'), result.stderr);
  } catch (error) {
    if (signal?.aborted || (error instanceof GitError && error.code === 'CANCELLED')) throw error;
    return commitSignatureSchema.parse({ code: 'E', status: 'cannot-check' });
  }
}
