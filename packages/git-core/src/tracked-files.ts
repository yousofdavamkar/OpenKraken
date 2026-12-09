import {
  MAX_TRACKED_FILES,
  trackedFileEntrySchema,
  trackedFilesResultSchema,
  type TrackedFileEntry,
  type TrackedFilesResult,
} from '@openkraken/ipc-contract';
import { NulDecoder } from './parsers.js';
import { GitError, type RunOptions, type runGit } from './runner.js';

type Run = (args: string[], options?: RunOptions) => ReturnType<typeof runGit>;

export const MAX_TRACKED_FILES_BYTES = 16 * 1024 * 1024;
const MAX_TRACKED_PATH_BYTES = 32768;

export interface TrackedFilesOptions {
  isBare?: boolean;
  headOid?: string;
  limit?: number;
  maxBytes?: number;
}

export async function trackedFiles(
  run: Run,
  options: TrackedFilesOptions = {},
  signal?: AbortSignal,
): Promise<TrackedFilesResult> {
  if (signal?.aborted) throw new GitError('CANCELLED', 'Operation cancelled');
  const limit = Math.max(1, Math.min(options.limit ?? MAX_TRACKED_FILES, MAX_TRACKED_FILES));
  const maxBytes = Math.max(
    1024,
    Math.min(options.maxBytes ?? MAX_TRACKED_FILES_BYTES, MAX_TRACKED_FILES_BYTES),
  );
  if (options.isBare && !options.headOid) return { files: [], truncated: false };

  const args = options.isBare
    ? ['ls-tree', '-r', '--name-only', '-z', options.headOid!]
    : ['ls-files', '-z'];

  const files: TrackedFileEntry[] = [];
  const seen = new Set<string>();
  const stopForLimit = new AbortController();
  const combinedSignal = signal
    ? AbortSignal.any([signal, stopForLimit.signal])
    : stopForLimit.signal;

  let truncated = false;
  let totalBytes = 0;

  const decoder = new NulDecoder((record) => {
    if (truncated || !record.length) return;
    if (record.length > MAX_TRACKED_PATH_BYTES) {
      truncated = true;
      stopForLimit.abort();
      return;
    }
    const pathBytes = record.toString('base64');
    if (seen.has(pathBytes)) return;
    if (files.length >= limit) {
      truncated = true;
      stopForLimit.abort();
      return;
    }
    seen.add(pathBytes);
    files.push(
      trackedFileEntrySchema.parse({
        path: record.toString('utf8'),
        pathBytes,
      }),
    );
  }, MAX_TRACKED_PATH_BYTES + 1);

  try {
    await run(args, {
      signal: combinedSignal,
      maxBytes: maxBytes + 64 * 1024,
      onStdout: (chunk) => {
        if (truncated) return;
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          const allowed = chunk.length - (totalBytes - maxBytes);
          if (allowed > 0) {
            const slice = chunk.subarray(0, allowed);
            const lastNul = slice.lastIndexOf(0);
            if (lastNul >= 0) decoder.push(slice.subarray(0, lastNul + 1));
          }
          truncated = true;
          stopForLimit.abort();
          return;
        }
        decoder.push(chunk);
      },
    });
    if (!truncated) decoder.finish();
  } catch (error) {
    if (signal?.aborted) throw new GitError('CANCELLED', 'Operation cancelled');
    if (!truncated) {
      if (error instanceof GitError && error.code === 'OUTPUT_LIMIT') {
        truncated = true;
      } else {
        throw error;
      }
    }
  }

  return trackedFilesResultSchema.parse({ files, truncated });
}
