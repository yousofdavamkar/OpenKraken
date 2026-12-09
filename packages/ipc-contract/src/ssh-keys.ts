import { z } from 'zod';

const requestId = z.string().uuid();
const accountIdSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const sshKeyTypeSchema = z.enum([
  'ssh-ed25519',
  'ssh-rsa',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ssh-ed25519@openssh.com',
  'sk-ecdsa-sha2-nistp256@openssh.com',
]);

export const sshKeyFingerprintSchema = z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}$/);

export const sshKeyFileNameSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/)
  .refine(
    (name) => name !== '.' && name !== '..' && !name.endsWith('.pub'),
    'Use a file name without slashes or a .pub suffix',
  );

function hasControlChars(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export const sshKeyCommentSchema = z
  .string()
  .max(256)
  .refine(
    (value) => !hasControlChars(value),
    'Comment must not contain control characters or line breaks',
  );

export const sshKeyTitleSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine(
    (value) => !hasControlChars(value),
    'Title must be a single line without control characters',
  );

export const sshPublicKeySchema = z
  .object({
    id: z.string().regex(/^[0-9a-f]{64}$/),
    fileName: z.string().min(5).max(132).endsWith('.pub'),
    keyType: sshKeyTypeSchema,
    comment: z.string().max(512),
    fingerprint: sshKeyFingerprintSchema,
  })
  .strict();

export const sshKeyListSchema = z
  .object({
    directory: z.string().min(1).max(32768),
    keys: z.array(sshPublicKeySchema).max(200),
    skipped: z.number().int().nonnegative().max(10000),
  })
  .strict();

export const sshGenerateKeyOptionsSchema = z
  .object({
    fileName: sshKeyFileNameSchema,
    comment: sshKeyCommentSchema,
    passphrase: z
      .string()
      .max(1024)
      .refine((value) => !value.includes('\0'), 'Passphrase cannot contain NUL bytes'),
    chooseLocation: z.boolean().optional(),
  })
  .strict();

export const sshUploadKeyOptionsSchema = z
  .object({
    accountId: accountIdSchema,
    keyId: z.string().regex(/^[0-9a-f]{64}$/),
    fingerprint: sshKeyFingerprintSchema,
    title: sshKeyTitleSchema,
  })
  .strict();

export const sshUploadedKeySchema = z
  .object({
    id: z.string().min(1).max(256),
    title: z.string().min(1).max(255),
    fingerprint: sshKeyFingerprintSchema,
    provider: z.enum(['github', 'gitlab', 'bitbucket']),
  })
  .strict();

export type SshKeyType = z.infer<typeof sshKeyTypeSchema>;
export type SshPublicKey = z.infer<typeof sshPublicKeySchema>;
export type SshKeyList = z.infer<typeof sshKeyListSchema>;
export type SshGenerateKeyOptions = z.infer<typeof sshGenerateKeyOptionsSchema>;
export type SshUploadKeyOptions = z.infer<typeof sshUploadKeyOptionsSchema>;
export type SshUploadedKey = z.infer<typeof sshUploadedKeySchema>;

export const sshKeyRequests = [
  z.object({ id: requestId, method: z.literal('sshKeysList') }).strict(),
  z
    .object({
      id: requestId,
      method: z.literal('sshKeyGenerate'),
      options: sshGenerateKeyOptionsSchema,
    })
    .strict(),
  z
    .object({
      id: requestId,
      method: z.literal('sshKeyUpload'),
      options: sshUploadKeyOptionsSchema,
    })
    .strict(),
] as const;

export const sshKeyResults = [
  z.object({ kind: z.literal('sshKeys'), list: sshKeyListSchema }).strict(),
  z.object({ kind: z.literal('sshKeyGenerated'), key: sshPublicKeySchema }).strict(),
  z.object({ kind: z.literal('sshKeyUploaded'), uploaded: sshUploadedKeySchema }).strict(),
] as const;
