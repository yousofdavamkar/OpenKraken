import type { Ref } from '@openkraken/ipc-contract';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { isUtf8 } from 'node:buffer';
import { RefsParser, REF_FORMAT, type PrebuiltPackedRefs } from './parsers.js';
import { GitError, type RunOptions, type runGit } from './runner.js';

type Run = (args: string[], options: RunOptions) => ReturnType<typeof runGit>;
const MAX_BYTES = 32 * 1024 * 1024;
const PARALLEL_THRESHOLD = 10000;
const PARTITION_MIN_REFS = 16000;
const PARTITION_SLACK = 64;
const MAX_PARTITION_MARKER_BYTES = 4096;
const MAX_SPARSE_PACK_BYTES = 8 * 1024 * 1024;
const MAX_SAMPLED_NAMES = 8;
const MAX_SAMPLED_NAME_BYTES = 1024;
// Previous newline, SHA-256 ID, space, name and newline before a peeled record.
const ANNOTATION_OVERLAP = 1 + 64 + 1 + MAX_SAMPLED_NAME_BYTES + 1;

export interface PackedRefPartitions {
  markers: string[];
  counts: number[];
}

export interface PackedRefSample {
  singleTarget?: string;
  repeatedTargets: boolean;
  hasPeeledTags?: boolean;
  annotationNames?: string[];
  manyBranches: boolean;
  estimatedRows?: number;
  packedRows?: number;
  partitions?: PackedRefPartitions;
}
const ordinaryRefs: PackedRefSample = { repeatedTargets: false, manyBranches: false };
const NL_HASH = Buffer.from('\n#');
const NL_CARET = Buffer.from('\n^');
const NL_NL = Buffer.from('\n\n');

function directPartitionCount(maxPartitions = 4) {
  const cores = availableParallelism();
  if (cores < 3) return 1;
  return Math.min(maxPartitions, Math.max(2, Math.floor(cores / 2)));
}
function isHexBytes(buf: Buffer, start: number, end: number) {
  for (let i = start; i < end; i++) {
    const c = buf[i]!;
    if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return false;
  }
  return true;
}
function countNewlines(buf: Buffer, start: number, end: number) {
  let count = 0;
  let pos = start;
  const alignedStart = Math.min(end, start + ((4 - ((buf.byteOffset + start) & 3)) & 3));
  while (pos < alignedStart) {
    if (buf[pos++] === 10) count++;
  }
  const wordCount = (end - pos) >>> 2;
  if (wordCount > 0) {
    const u32 = new Uint32Array(buf.buffer, buf.byteOffset + pos, wordCount);
    for (let i = 0; i < wordCount; i++) {
      let x = u32[i]! ^ 0x0a0a0a0a;
      x = (x - 0x01010101) & ~x & 0x80808080;
      if (x) count += Math.imul(x >>> 7, 0x01010101) >>> 24;
    }
    pos += wordCount << 2;
  }
  while (pos < end) {
    if (buf[pos++] === 10) count++;
  }
  return count;
}
/** Count non-empty, non-comment, non-peeled lines in [start, end), where start is a line start and buf[end - 1] === 10. */
function countRefLines(
  buf: Buffer,
  start: number,
  end: number,
  flags?: { hasHash: boolean; hasCaret: boolean; hasBlank: boolean },
) {
  if (start >= end) return 0;
  let count = countNewlines(buf, start, end);
  const first = buf[start];
  if (first === 35 || first === 94 || first === 10) count--;
  if (flags && !flags.hasHash && !flags.hasCaret && !flags.hasBlank) return count;
  const slice = buf.subarray(start, end - 1);
  if (!flags || flags.hasHash) {
    for (let p = slice.indexOf(NL_HASH, 0); p >= 0; p = slice.indexOf(NL_HASH, p + 2)) count--;
  }
  if (!flags || flags.hasCaret) {
    for (let p = slice.indexOf(NL_CARET, 0); p >= 0; p = slice.indexOf(NL_CARET, p + 2)) count--;
  }
  if (!flags || flags.hasBlank) {
    for (let p = slice.indexOf(NL_NL, 0); p >= 0; p = slice.indexOf(NL_NL, p + 1)) count--;
  }
  return count;
}
function sampleTargets(sample: Buffer, length: number, fileSize?: number): PackedRefSample {
  const targets = new Set<string>();
  let rows = 0,
    branches = 0;
  const view = sample.subarray(0, length);
  const hasPeeledTags = view.indexOf(NL_CARET) >= 0;
  // Minimum valid packed-ref line is 40-char OID + space + "refs/x\n" (48 bytes).
  const maxRepeatedTargets = Math.floor(length / (48 * 4));
  const text = sample.toString('latin1', 0, length);
  let pos = 0;
  let distinctTargets = false;
  while (pos < length) {
    let nl = text.indexOf('\n', pos);
    if (nl < 0) nl = length;
    const lineLen = nl - pos;
    if (lineLen > 46) {
      const first = sample[pos];
      if (first !== 35 && first !== 94) {
        const sp =
          sample[pos + 40] === 32
            ? pos + 40
            : lineLen > 70 && sample[pos + 64] === 32
              ? pos + 64
              : -1;
        if (
          sp > 0 &&
          sample[sp + 1] === 114 &&
          sample[sp + 2] === 101 &&
          sample[sp + 3] === 102 &&
          sample[sp + 4] === 115 &&
          sample[sp + 5] === 47 &&
          (distinctTargets || isHexBytes(sample, pos, sp))
        ) {
          if (!distinctTargets) {
            targets.add(text.slice(pos, sp));
            if (targets.size > maxRepeatedTargets) distinctTargets = true;
          }
          rows++;
          if (
            sp + 11 < nl &&
            sample[sp + 6] === 104 &&
            sample[sp + 7] === 101 &&
            sample[sp + 8] === 97 &&
            sample[sp + 9] === 100 &&
            sample[sp + 10] === 115 &&
            sample[sp + 11] === 47
          )
            branches++;
          if (distinctTargets && branches >= 32) {
            pos = nl + 1;
            break;
          }
        }
      }
    }
    pos = nl + 1;
  }
  const scanned = Math.min(pos, length);
  return {
    singleTarget: rows >= 32 && targets.size === 1 ? targets.values().next().value : undefined,
    repeatedTargets: rows >= 32 && targets.size * 4 <= rows,
    manyBranches: branches >= 32,
    hasPeeledTags,
    estimatedRows: fileSize && scanned > 0 ? Math.floor((fileSize / scanned) * rows) : undefined,
  };
}

// A peeled line identifies a possible annotated ref on the preceding line.
function collectAnnotationNames(window: Buffer, from: number, names: string[]) {
  for (let caret = window.indexOf(94, from); caret >= 0; caret = window.indexOf(94, caret + 1)) {
    const end = caret - 1;
    if (end < 0 || window[end] !== 10) continue;
    if (names.length === MAX_SAMPLED_NAMES || end === 0) return false;
    const start = window.lastIndexOf(10, end - 1) + 1;
    const space = window.indexOf(32, start);
    if (
      (space - start !== 40 && space - start !== 64) ||
      space >= end ||
      end - space - 1 > MAX_SAMPLED_NAME_BYTES
    )
      return false;
    const field = window.subarray(space + 1, end);
    if (!isUtf8(field) || field.some((byte) => byte <= 32)) return false;
    const name = field.toString('utf8');
    if (!name.startsWith('refs/') || /[[*?\\]/.test(name)) return false;
    names.push(name);
  }
  return true;
}

// This bounded sample selects a Git query. Only Git supplies the actual refs and types.
export async function samplePackedRefs(
  commonDir: string,
  maxPartitions = 4,
  onPrefix?: (sample: PackedRefSample) => void,
  onManyBranches?: () => Promise<boolean>,
) {
  if (process.env.GIT_REPLACE_REF_BASE !== undefined) return ordinaryRefs;
  const flags = constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW;
  const file = await open(join(commonDir, 'packed-refs'), flags).catch(() => undefined);
  if (!file) return ordinaryRefs;
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size < 512 * 1024) return ordinaryRefs;
    // Contiguous aliases usually fit in one small read. A larger prefix
    // also detects targets that recur hundreds of names apart in Git order.
    const preview = Buffer.allocUnsafe(8192);
    const { bytesRead } = await file.read(preview, 0, preview.length, 0);
    const prefix = sampleTargets(preview, bytesRead, info.size);
    const noUpstreamsStarted = prefix.manyBranches ? Boolean(onManyBranches?.()) : false;
    if (prefix.repeatedTargets) return prefix;
    const sample = Buffer.allocUnsafe(256 * 1024);
    preview.copy(sample, 0, 0, bytesRead);
    const more = await file.read(sample, bytesRead, sample.length - bytesRead, bytesRead);
    const length = bytesRead + more.bytesRead;
    const result = sampleTargets(sample, length, info.size);
    if (!noUpstreamsStarted && result.manyBranches) onManyBranches?.();
    if (!result.repeatedTargets && info.size <= MAX_SPARSE_PACK_BYTES) {
      onPrefix?.(result);
      const names: string[] = [];
      let keepNames = true;
      const partitionCount = directPartitionCount(maxPartitions);
      const wantPartitions = partitionCount > 1 && info.size >= 800 * 1024;
      const targetOffsets = wantPartitions
        ? Array.from({ length: partitionCount - 1 }, (_, index) =>
            Math.floor((info.size * (index + 1)) / partitionCount),
          )
        : [];
      const markers: string[] = [];
      const markerBuffers: Buffer[] = [];
      const counts: number[] = [];
      let nextTarget = 0;
      let partitionsValid = wantPartitions;
      let packedRows = 0;
      let segmentRows = 0;
      const processWindow = (
        win: Buffer,
        windowLen: number,
        fileStart: number,
        lineOffset: number,
        scanFrom: number,
      ) => {
        if (keepNames) {
          const checkSlice = win.subarray(scanFrom, windowLen);
          if (checkSlice.indexOf(94) >= 0) {
            keepNames = collectAnnotationNames(win.subarray(0, windowLen), scanFrom, names);
          }
        }
        let completeEnd = lineOffset;
        if (windowLen > lineOffset) {
          const lastNl = win.lastIndexOf(10, windowLen - 1);
          if (lastNl >= lineOffset) completeEnd = lastNl + 1;
        }
        const trailing = windowLen - completeEnd;
        if (partitionsValid && completeEnd > lineOffset) {
          const blockSlice = win.subarray(lineOffset, completeEnd - 1);
          const lineFlags = {
            hasHash: blockSlice.indexOf(NL_HASH) >= 0,
            hasCaret: blockSlice.indexOf(NL_CARET) >= 0,
            hasBlank: blockSlice.indexOf(NL_NL) >= 0,
          };
          let segStart = lineOffset;
          while (
            partitionsValid &&
            nextTarget < targetOffsets.length &&
            fileStart + completeEnd > targetOffsets[nextTarget]!
          ) {
            const target = targetOffsets[nextTarget]!;
            const localTarget = target > fileStart + segStart ? target - fileStart : segStart;
            let nl = win.indexOf(10, localTarget);
            let lineStart = nl === segStart ? segStart : win.lastIndexOf(10, nl - 1) + 1;
            while (
              nl >= 0 &&
              nl < completeEnd &&
              (lineStart === nl || win[lineStart] === 35 || win[lineStart] === 94)
            ) {
              lineStart = nl + 1;
              nl = lineStart < completeEnd ? win.indexOf(10, lineStart) : -1;
            }
            if (nl < 0 || nl >= completeEnd) break;
            const added = countRefLines(win, segStart, nl + 1, lineFlags);
            segmentRows += added;
            packedRows += segmentRows;
            segStart = nl + 1;
            const space = win.indexOf(32, lineStart);
            const nameLen = nl - space - 1;
            if (
              (space - lineStart !== 40 && space - lineStart !== 64) ||
              space >= nl ||
              nameLen <= 5 ||
              nameLen > MAX_PARTITION_MARKER_BYTES
            ) {
              partitionsValid = false;
              break;
            }
            const field = win.subarray(space + 1, nl);
            if (!isUtf8(field) || field.some((byte) => byte <= 32)) {
              partitionsValid = false;
              break;
            }
            const marker = field.toString('utf8');
            if (!marker.startsWith('refs/')) {
              partitionsValid = false;
              break;
            }
            const markerBuf = Buffer.from(field);
            if (
              markerBuffers.length &&
              Buffer.compare(markerBuffers[markerBuffers.length - 1]!, markerBuf) >= 0
            ) {
              partitionsValid = false;
              break;
            }
            markers.push(marker);
            markerBuffers.push(markerBuf);
            counts.push(segmentRows);
            segmentRows = 0;
            nextTarget++;
          }
          if (partitionsValid && segStart < completeEnd) {
            segmentRows += countRefLines(win, segStart, completeEnd, lineFlags);
          }
        }
        return trailing;
      };

      let trailingBytes = processWindow(sample, length, 0, 0, 0);
      let position = length;
      if (position < info.size) {
        // Prefetch up to 4 x 256 KiB windows in parallel while keeping each individual
        // allocation bounded to 256 KiB and preserving exact boundary carry overlap.
        const CARRY_LIMIT = 8192;
        const READ_STEP = 256 * 1024 - CARRY_LIMIT;
        const batchCount = Math.min(4, Math.ceil((info.size - position) / READ_STEP));
        const batchBufs = Array.from({ length: batchCount }, () => Buffer.allocUnsafe(256 * 1024));
        const prevCarry = Buffer.allocUnsafe(CARRY_LIMIT);
        let prevCarryLen = Math.min(length, CARRY_LIMIT);
        sample.copy(prevCarry, 0, length - prevCarryLen, length);
        let aborted = false;
        while (position < info.size && !aborted) {
          const jobs: {
            buf: Buffer;
            offset: number;
            requested: number;
            read: Promise<{ bytesRead: number }>;
          }[] = [];
          let readPos = position;
          for (let b = 0; b < batchCount && readPos < info.size; b++) {
            const requested = Math.min(READ_STEP, info.size - readPos);
            const buf = batchBufs[b]!;
            jobs.push({
              buf,
              offset: readPos,
              requested,
              read: file.read(buf, CARRY_LIMIT, requested, readPos),
            });
            readPos += requested;
          }
          const results = await Promise.all(jobs.map((job) => job.read));
          for (let b = 0; b < jobs.length; b++) {
            const job = jobs[b]!;
            const { bytesRead } = results[b]!;
            if (!bytesRead) {
              aborted = true;
              break;
            }
            const carry = Math.min(prevCarryLen, Math.max(ANNOTATION_OVERLAP, trailingBytes));
            if (carry > CARRY_LIMIT) {
              partitionsValid = false;
              keepNames = false;
              aborted = true;
              break;
            }
            prevCarry.copy(job.buf, CARRY_LIMIT - carry, prevCarryLen - carry, prevCarryLen);
            const win = job.buf.subarray(CARRY_LIMIT - carry, CARRY_LIMIT + bytesRead);
            trailingBytes = processWindow(
              win,
              carry + bytesRead,
              job.offset - carry,
              carry - trailingBytes,
              carry,
            );
            prevCarryLen = Math.min(carry + bytesRead, CARRY_LIMIT);
            win.copy(prevCarry, 0, carry + bytesRead - prevCarryLen, carry + bytesRead);
            position = job.offset + bytesRead;
            if (bytesRead < job.requested) break;
          }
        }
      }
      if (keepNames && names.length && position === info.size) result.annotationNames = names;
      if (
        partitionsValid &&
        position === info.size &&
        trailingBytes <= MAX_PARTITION_MARKER_BYTES + 128
      ) {
        packedRows += segmentRows;
        if (
          packedRows >= PARTITION_MIN_REFS &&
          markers.length === targetOffsets.length &&
          segmentRows > 0
        ) {
          result.partitions = { markers, counts };
          result.packedRows = packedRows;
        }
      }
    }
    return result;
  } catch {
    return ordinaryRefs;
  } finally {
    await file.close();
  }
}

function sameDirectFields(ref: Ref, original: Ref) {
  return (
    ref === original ||
    (ref.name === original.name &&
      ref.target === original.target &&
      ref.objectType === original.objectType &&
      ref.isHead === original.isHead &&
      ref.upstream?.ref === original.upstream?.ref &&
      ref.upstream?.ahead === original.upstream?.ahead &&
      ref.upstream?.behind === original.upstream?.behind &&
      ref.upstream?.gone === original.upstream?.gone)
  );
}

// Git emits these English tracking fields under the runner's C locale.
function trackingField(upstream: Ref['upstream']) {
  if (!upstream) return '';
  if (upstream.gone) return '[gone]';
  const counts = [];
  if (upstream.ahead) counts.push('ahead ' + upstream.ahead);
  if (upstream.behind) counts.push('behind ' + upstream.behind);
  return counts.length ? '[' + counts.join(', ') + ']' : '';
}

function sameRefStream(output: Buffer, refs: Ref[]) {
  if (!isUtf8(output)) return false;
  const text = output.toString('utf8');
  let offset = 0;
  for (const ref of refs) {
    const upstream = ref.upstream?.ref ?? '';
    const head = ref.isHead ? '*' : ' ';
    const fields = `${ref.name}\0${ref.target}\0\0${upstream}\0${trackingField(ref.upstream)}\0${head}\0\n`;
    if (!text.startsWith(fields, offset)) return false;
    offset += fields.length;
  }
  return offset === text.length;
}

/** Complete records, bounded parallel native reads, and a single-read compatibility path. */
export class ReferenceReader {
  private pagingSupported?: boolean;
  private maxBytes: number;
  constructor(
    private run: Run,
    options: { maxBytes?: number; pagingSupported?: boolean } = {},
  ) {
    this.maxBytes = Math.min(options.maxBytes ?? MAX_BYTES, MAX_BYTES);
    this.pagingSupported = options.pagingSupported;
    if (!Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1)
      throw new Error('Invalid output limit');
  }

  checkNoConfiguredUpstreams(cwd: string, signal: AbortSignal) {
    return this.noConfiguredUpstreams(cwd, signal);
  }

  preloadTagSample(cwd: string, signal: AbortSignal, names?: string[]) {
    return this.sampleTagObjects(cwd, signal, names);
  }

  async read(
    cwd: string,
    signal?: AbortSignal,
    sample = ordinaryRefs,
    onSample?: (objects?: ReadonlyMap<string, Ref>) => Promise<unknown> | void,
    precheckedNoUpstreams?: Promise<boolean>,
    onDirectRefsReady?: (refs: Ref[], prebuilt?: PrebuiltPackedRefs) => void,
    onPartitionReady?: (index: number, count: number, refs: readonly Ref[]) => void,
    onPartitionsSpawned?: () => void,
    preloadedTagSample?: Promise<ReadonlyMap<string, Ref> | undefined>,
  ): Promise<Ref[]> {
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), 30000);
    timer.unref();
    const active = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
    try {
      const groupedSample = sample.repeatedTargets && sample.hasPeeledTags;
      const waitBeforeDirect = !groupedSample ? onSample?.() : undefined;
      const canPartition =
        !sample.repeatedTargets &&
        !!sample.partitions &&
        this.pagingSupported !== false &&
        process.env.GIT_REPLACE_REF_BASE === undefined;
      const needsSample =
        (groupedSample || sample.annotationNames?.length) &&
        process.env.GIT_REPLACE_REF_BASE === undefined;
      let sampled:
        ReadonlyMap<string, Ref> | Promise<ReadonlyMap<string, Ref> | undefined> | undefined;
      let omitUpstreams = false;
      if (groupedSample) {
        sampled = needsSample
          ? await (preloadedTagSample ?? this.sampleTagObjects(cwd, active, sample.annotationNames))
          : undefined;
        onSample?.(sampled);
        omitUpstreams =
          sample.manyBranches &&
          (await (precheckedNoUpstreams ?? this.noConfiguredUpstreams(cwd, active)));
      } else {
        const checkUpstreams = sample.manyBranches;
        const overlapSample = canPartition && this.pagingSupported === true;
        const needsProbe = canPartition && this.pagingSupported === undefined;
        const needsPreSample = Boolean(needsSample && !overlapSample);
        if (needsPreSample || checkUpstreams || needsProbe || (canPartition && waitBeforeDirect)) {
          const [tagSample, noUpstreams] = await Promise.all([
            needsPreSample
              ? (preloadedTagSample ?? this.sampleTagObjects(cwd, active, sample.annotationNames))
              : Promise.resolve(undefined),
            checkUpstreams
              ? (precheckedNoUpstreams ?? this.noConfiguredUpstreams(cwd, active))
              : Promise.resolve(false),
            needsProbe ? this.probePaging(cwd, active) : Promise.resolve(undefined),
            canPartition && waitBeforeDirect ? waitBeforeDirect : Promise.resolve(undefined),
          ]);
          sampled =
            needsSample && overlapSample
              ? (preloadedTagSample ?? this.sampleTagObjects(cwd, active, sample.annotationNames))
              : tagSample;
          omitUpstreams = noUpstreams;
        } else {
          sampled =
            needsSample && overlapSample
              ? (preloadedTagSample ?? this.sampleTagObjects(cwd, active, sample.annotationNames))
              : undefined;
        }
      }
      let prebuiltPacked: PrebuiltPackedRefs | undefined;
      const refs = await this.readStable(
        cwd,
        active,
        sample.repeatedTargets,
        omitUpstreams,
        sampled,
        canPartition && this.pagingSupported ? sample.partitions : undefined,
        onPartitionReady,
        onPartitionsSpawned,
        Boolean(onDirectRefsReady),
        (prebuilt) => {
          prebuiltPacked = prebuilt;
        },
      );
      if (omitUpstreams) {
        const recheck = this.noConfiguredUpstreams(cwd, active);
        onDirectRefsReady?.(refs, prebuiltPacked);
        if (!(await recheck)) return await this.readStable(cwd, active, sample.repeatedTargets);
      }
      return refs;
    } catch (error) {
      if (deadline.signal.aborted && !signal?.aborted)
        throw new GitError('TIMEOUT', 'Reference enumeration timed out');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async noConfiguredUpstreams(cwd: string, signal: AbortSignal) {
    try {
      const result = await this.run(
        ['config', '--includes', '--name-only', '--get-regexp', '^branch\\..*\\.merge$'],
        {
          cwd,
          signal,
          allowedExitCodes: [0, 1],
          maxBytes: this.maxBytes,
        },
      );
      return result.exitCode === 1 && !result.stdout.length && !result.stderr;
    } catch (error) {
      if (signal.aborted) throw error;
      return false;
    }
  }

  private async all(cwd: string, signal: AbortSignal): Promise<Ref[]> {
    const parser = new RefsParser();
    await this.run(['for-each-ref', `--format=${REF_FORMAT}`], {
      cwd,
      signal,
      maxBytes: this.maxBytes,
      onStdout: (chunk) => parser.push(chunk),
    });
    return this.peelNestedTags(cwd, signal, parser.finish());
  }

  private async peelNestedTags(cwd: string, signal: AbortSignal, refs: Ref[]) {
    // Older for-each-ref versions peel a single layer. Resolve only the remaining tags.
    const nested = refs.filter((ref) => ref.peeledType === 'tag');
    if (nested.length) await this.peelTags(cwd, signal, nested);
    return refs;
  }

  private async peelTags(
    cwd: string,
    signal: AbortSignal,
    tags: Ref[],
    ignoreReplacements = false,
  ) {
    const ids = [...new Set(tags.map((ref) => ref.peeled ?? ref.target))];
    const { stdout } = await this.run(
      [
        ...(ignoreReplacements ? ['--no-replace-objects'] : []),
        'cat-file',
        '--buffer',
        '--batch-check=%(rest) %(objectname) %(objecttype)',
      ],
      {
        cwd,
        signal,
        maxBytes: this.maxBytes,
        stdin: ids.map((id) => id + '^{} ' + id + '\n').join(''),
      },
    );
    const lines = stdout.toString('utf8').split('\n');
    const resolved = new Map<string, { peeled: string; peeledType: string }>();
    if (lines.pop() !== '' || lines.length !== ids.length)
      throw new GitError('INVALID_REFS', 'Incomplete annotated tag targets');
    for (const [index, id] of ids.entries()) {
      const match = /^(\S+) ([0-9a-f]+) (commit|tree|blob)$/.exec(lines[index]!);
      if (!match || match[1] !== id || match[2]!.length !== id.length)
        throw new GitError('INVALID_REFS', 'Invalid annotated tag target');
      resolved.set(id, { peeled: match[2]!, peeledType: match[3]! });
    }
    for (const ref of tags) Object.assign(ref, resolved.get(ref.peeled ?? ref.target)!);
  }

  private async sampleTagObjects(cwd: string, signal: AbortSignal, names?: string[]) {
    const parser = new RefsParser();
    const format = REF_FORMAT.replace('%(upstream)', '').replace('%(upstream:track)', '');
    try {
      await this.run(
        [
          '--no-replace-objects',
          'for-each-ref',
          '--count=128',
          '--format=' + format,
          ...(names ? ['--', ...names] : []),
        ],
        {
          cwd,
          signal,
          maxBytes: this.maxBytes,
          onStdout: (chunk) => parser.push(chunk),
        },
      );
      const sample = parser.finish();
      const nested = sample.filter((ref) => ref.peeledType === 'tag');
      if (nested.length) await this.peelTags(cwd, signal, nested, true);
      const finalTypes = ['commit', 'tree', 'blob'];
      if (
        sample.some((ref) =>
          ref.objectType === 'tag'
            ? !ref.peeled || !finalTypes.includes(ref.peeledType)
            : !finalTypes.includes(ref.objectType),
        )
      )
        return undefined;
      return new Map(sample.map((ref) => [ref.target, ref]));
    } catch (error) {
      if (
        signal.aborted ||
        (error instanceof GitError &&
          !['GIT_FAILED', 'OUTPUT_LIMIT', 'INVALID_REFS'].includes(error.code))
      )
        throw error;
      return undefined;
    }
  }

  private async resolveRepeatedTypes(cwd: string, signal: AbortSignal, refs: Ref[]) {
    const targets = new Set<string>();
    for (const ref of refs) {
      if (ref.name.startsWith('refs/replace/')) return false;
      targets.add(ref.target);
      if (targets.size > 4096) return false;
    }
    if (!targets.size) return true;
    const ids = [...targets];
    const result = await this.run(
      ['--no-replace-objects', 'cat-file', '--buffer', '--batch-check=%(objectname) %(objecttype)'],
      {
        cwd,
        signal,
        maxBytes: this.maxBytes,
        stdin: ids.join('\n') + '\n',
      },
    ).catch((error: unknown) => {
      if (error instanceof GitError && error.code === 'GIT_FAILED') return undefined;
      throw error;
    });
    if (!result) return false;
    const lines = result.stdout.toString('utf8').split('\n');
    if (lines.pop() !== '' || lines.length !== ids.length) return false;
    const types = new Map<string, string>();
    for (const [index, id] of ids.entries()) {
      const [oid, type, extra] = lines[index]!.split(' ');
      if (
        oid !== id ||
        extra !== undefined ||
        !type ||
        !['commit', 'blob', 'tree', 'tag'].includes(type)
      )
        return false;
      types.set(id, type);
    }
    for (const ref of refs) ref.objectType = types.get(ref.target)!;
    return true;
  }

  private async probePaging(cwd: string, signal: AbortSignal) {
    if (this.pagingSupported !== undefined) return this.pagingSupported;
    const probe = await this.run(
      ['for-each-ref', '--start-after=', '--count=1', '--format=%(refname)'],
      { cwd, signal, maxBytes: this.maxBytes, allowedExitCodes: [0, 129] },
    );
    this.pagingSupported = probe.exitCode === 0;
    return this.pagingSupported;
  }

  private async readDirectPartitions(
    cwd: string,
    signal: AbortSignal,
    format: string,
    partitions: PackedRefPartitions,
    account: (chunk: Buffer) => void,
    onPartitionReady?: (index: number, count: number, refs: readonly Ref[]) => void,
    onPartitionsSpawned?: () => void,
    capturePacked = false,
  ): Promise<{ refs: Ref[]; prebuilt?: PrebuiltPackedRefs } | undefined> {
    const { markers, counts } = partitions;
    const total = markers.length + 1;
    const markerBuffers = markers.map((marker) => Buffer.from(marker));
    const cancelled = new AbortController();
    const groupSignal = AbortSignal.any([signal, cancelled.signal]);
    const jobs = Array.from({ length: total }, async (_, index) => {
      const parser = new RefsParser('direct', capturePacked);
      let decoder: TextDecoder | undefined;
      let validUtf8 = true;
      const checkUtf8 = (chunk?: Buffer) => {
        if (!validUtf8 || (!decoder && (!chunk || isUtf8(chunk)))) return;
        decoder ??= new TextDecoder('utf-8', { fatal: true });
        try {
          decoder.decode(chunk, { stream: chunk !== undefined });
        } catch {
          validUtf8 = false;
        }
      };
      const startAfter = index === 0 ? '' : markers[index - 1]!;
      const limit = index < markers.length ? counts[index]! + PARTITION_SLACK : undefined;
      const args = [
        'for-each-ref',
        `--format=${format}`,
        `--start-after=${startAfter}`,
        ...(limit !== undefined ? [`--count=${limit}`] : []),
      ];
      await this.run(args, {
        cwd,
        signal: groupSignal,
        maxBytes: this.maxBytes,
        onStdout: (chunk) => {
          account(chunk);
          checkUtf8(chunk);
          parser.push(chunk);
        },
        onStderr: account,
      });
      checkUtf8();
      const raw = parser.finish();
      let trimmed = raw;
      let partitionOk = validUtf8;
      if (partitionOk && index > 0 && raw.length > 0) {
        if (Buffer.compare(Buffer.from(raw[0]!.name), markerBuffers[index - 1]!) <= 0)
          partitionOk = false;
      }
      if (partitionOk && index < markers.length) {
        const endBuf = markerBuffers[index]!;
        if (
          limit !== undefined &&
          raw.length >= limit &&
          Buffer.compare(Buffer.from(raw[raw.length - 1]!.name), endBuf) < 0
        ) {
          partitionOk = false;
        } else {
          let keep = raw.length;
          while (keep > 0 && Buffer.compare(Buffer.from(raw[keep - 1]!.name), endBuf) > 0) keep--;
          if (keep < raw.length) {
            trimmed = raw.slice(0, keep);
            if (capturePacked && parser.packedTokens && parser.richRefs) {
              const tokens = parser.packedTokens;
              let droppedRich = 0;
              let droppedCompact = 0;
              for (let i = keep; i < raw.length; i++) {
                if (tokens[i] === '') droppedRich++;
                else droppedCompact++;
              }
              tokens.length = keep;
              if (droppedRich) parser.richRefs.length -= droppedRich;
              parser.packedCompactCount -= droppedCompact;
            }
          }
        }
      }
      if (partitionOk && onPartitionReady && trimmed.length > 0) {
        let hasTag = false;
        for (let i = 0; i < trimmed.length; i++) {
          if (trimmed[i]!.objectType === 'tag') {
            hasTag = true;
            break;
          }
        }
        if (!hasTag) onPartitionReady(index, total, trimmed);
      }
      return {
        refs: trimmed,
        partitionOk,
        packedTokens: parser.packedTokens,
        richRefs: parser.richRefs,
        compactCount: parser.packedCompactCount,
      };
    });
    onPartitionsSpawned?.();
    let parts: {
      refs: Ref[];
      partitionOk: boolean;
      packedTokens?: string[];
      richRefs?: Ref[];
      compactCount: number;
    }[];
    try {
      parts = await Promise.all(jobs);
    } catch (error) {
      cancelled.abort();
      await Promise.allSettled(jobs);
      if (error instanceof GitError && error.code === 'GIT_FAILED' && error.exitCode === 129) {
        this.pagingSupported = false;
        return undefined;
      }
      throw error;
    }
    if (parts.some((part) => !part.partitionOk)) return undefined;
    let totalRefs = 0;
    for (let index = 0; index < parts.length; index++) totalRefs += parts[index]!.refs.length;
    const combined = new Array<Ref>(totalRefs);
    let offset = 0;
    const tokenChunks: string[][] | undefined = capturePacked ? [] : undefined;
    const richRefs: Ref[] | undefined = capturePacked ? [] : undefined;
    let compactCount = 0;
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index]!;
      const segment = part.refs;
      for (let i = 0; i < segment.length; i++) combined[offset++] = segment[i]!;
      if (tokenChunks && richRefs && part.packedTokens && part.richRefs) {
        if (part.packedTokens.length) tokenChunks.push(part.packedTokens);
        for (let i = 0; i < part.richRefs.length; i++) richRefs.push(part.richRefs[i]!);
        compactCount += part.compactCount;
      }
    }
    return {
      refs: combined,
      prebuilt:
        tokenChunks && richRefs
          ? { tokenChunks, richRefs, compactCount, refCount: totalRefs }
          : undefined,
    };
  }

  private async readStable(
    cwd: string,
    signal: AbortSignal,
    grouped = false,
    omitUpstreams = false,
    sampled?: ReadonlyMap<string, Ref> | Promise<ReadonlyMap<string, Ref> | undefined>,
    partitions?: PackedRefPartitions,
    onPartitionReady?: (index: number, count: number, refs: readonly Ref[]) => void,
    onPartitionsSpawned?: () => void,
    capturePacked = false,
    onPrebuiltPacked?: (prebuilt?: PrebuiltPackedRefs) => void,
  ): Promise<Ref[]> {
    const parser = new RefsParser('direct');
    // Independently valid chunks start and end on UTF-8 code point boundaries.
    // A split character needs streaming validation from that chunk onward.
    let decoder: TextDecoder | undefined;
    let validUtf8 = true;
    const checkUtf8 = (chunk?: Buffer) => {
      if (!validUtf8 || (!decoder && (!chunk || isUtf8(chunk)))) return;
      decoder ??= new TextDecoder('utf-8', { fatal: true });
      try {
        decoder.decode(chunk, { stream: chunk !== undefined });
      } catch {
        validUtf8 = false;
      }
    };
    let bytes = 0;
    const account = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > this.maxBytes)
        throw new GitError('OUTPUT_LIMIT', 'Git output exceeded the safety limit');
    };
    let format = grouped ? parser.gitFormat.replace('%(objecttype)', '') : parser.gitFormat;
    if (omitUpstreams) format = format.replace('%(upstream)', '').replace('%(upstream:track)', '');
    const args = ['for-each-ref', `--format=${format}`];
    const original = grouped ? createHash('sha256') : undefined;
    let partitionPrebuilt: PrebuiltPackedRefs | undefined;
    const readDirect = async (): Promise<Ref[]> => {
      let directRefs: Ref[] | undefined;
      if (!grouped && partitions && this.pagingSupported) {
        const partitioned = await this.readDirectPartitions(
          cwd,
          signal,
          format,
          partitions,
          account,
          onPartitionReady,
          onPartitionsSpawned,
          capturePacked,
        );
        if (partitioned) {
          directRefs = partitioned.refs;
          partitionPrebuilt = partitioned.prebuilt;
        } else {
          bytes = 0;
        }
      }
      if (!directRefs) {
        await this.run(args, {
          cwd,
          signal,
          maxBytes: this.maxBytes,
          onStdout: (chunk) => {
            account(chunk);
            original?.update(chunk);
            checkUtf8(chunk);
            parser.push(chunk);
          },
          onStderr: account,
        });
        directRefs = parser.finish();
        checkUtf8();
      }
      return directRefs;
    };
    const [directRefs, resolvedSample] = await Promise.all([readDirect(), sampled]);
    let refs = directRefs;
    // All mutable fields come from this final enumeration. Only immutable object
    // metadata may be filled from the earlier replacement-free Git sample.
    if (resolvedSample && validUtf8) {
      let sampleCoversAll = true;
      for (let i = 0; i < refs.length; i++) {
        const ref = refs[i]!;
        if (
          (ref.name.charCodeAt(5) === 114 && ref.name.startsWith('refs/replace/')) ||
          ((grouped || ref.objectType === 'tag') && !resolvedSample.has(ref.target))
        ) {
          sampleCoversAll = false;
          break;
        }
      }
      if (sampleCoversAll) {
        for (let i = 0; i < refs.length; i++) {
          const ref = refs[i]!;
          if (!grouped && ref.objectType !== 'tag') continue;
          const object = resolvedSample.get(ref.target)!;
          ref.objectType = object.objectType;
          ref.peeledType = object.peeledType;
          if (object.peeled) ref.peeled = object.peeled;
          bytes +=
            (grouped ? object.objectType.length : 0) +
            object.peeledType.length +
            (object.peeled?.length ?? 0);
        }
        if (bytes > this.maxBytes)
          throw new GitError('OUTPUT_LIMIT', 'Git output exceeded the safety limit');
        if (partitionPrebuilt) onPrebuiltPacked?.(partitionPrebuilt);
        return refs;
      }
    }
    if (grouped) {
      if (!(await this.resolveRepeatedTypes(cwd, signal, refs)))
        return this.readStable(cwd, signal);
      // Charge the same direct-record byte budget as the single native query.
      for (const ref of refs) bytes += ref.objectType.length;
      if (bytes > this.maxBytes)
        throw new GitError('OUTPUT_LIMIT', 'Git output exceeded the safety limit');
    }
    if (!refs.some((ref) => ref.objectType === 'tag')) {
      if (partitionPrebuilt) onPrebuiltPacked?.(partitionPrebuilt);
      return refs;
    }
    if (!validUtf8) return this.all(cwd, signal);
    const expected = refs;
    const unchanged = async () => {
      if (!original) {
        const { stdout } = await this.run(
          ['for-each-ref', '--format=' + format.replace('%(objecttype)', '')],
          { cwd, signal, maxBytes: this.maxBytes },
        );
        return sameRefStream(stdout, expected);
      }
      const observed = createHash('sha256');
      await this.run(args, {
        cwd,
        signal,
        maxBytes: this.maxBytes,
        onStdout: (chunk) => {
          observed.update(chunk);
        },
      });
      return observed.digest().equals(original.digest());
    };
    const tags = refs.filter((ref) => ref.objectType === 'tag');
    if (
      grouped &&
      tags.length > 128 &&
      new Set(tags.map((ref) => ref.target)).size * 4 <= tags.length
    ) {
      // Keep the direct records and ask Git to peel the captured objects once per ID.
      await this.peelTags(cwd, signal, tags);
      for (const tag of tags) bytes += tag.peeled!.length + tag.peeledType.length;
      if (bytes > this.maxBytes)
        throw new GitError('OUTPUT_LIMIT', 'Git output exceeded the safety limit');
      return (await unchanged()) ? refs : this.all(cwd, signal);
    }
    const cancelled = new AbortController();
    const groupSignal = AbortSignal.any([signal, cancelled.signal]);
    const readPages = async (format: string): Promise<Ref[]> => {
      const count = Math.ceil(expected.length / 3);
      const starts = [0, count, count * 2];
      const markers = starts.map((start) => (start ? expected[start - 1]!.name : ''));
      if (markers.some((marker) => Buffer.byteLength(marker) > 4096)) return this.all(cwd, signal);
      const jobs = starts.map(async (start, index) => {
        const parser = new RefsParser();
        await this.run(
          [
            'for-each-ref',
            `--format=${format}`,
            `--start-after=${markers[index]}`,
            `--count=${Math.min(count, expected.length - start)}`,
          ],
          {
            cwd,
            signal: groupSignal,
            maxBytes: this.maxBytes,
            onStdout: (chunk) => {
              account(chunk);
              parser.push(chunk);
            },
            onStderr: account,
          },
        );
        return parser.finish();
      });
      try {
        return (await Promise.all(jobs)).flat();
      } catch (error) {
        cancelled.abort();
        await Promise.allSettled(jobs); // Release the repository queue only after every child closes.
        throw error;
      }
    };
    // Exact names are valid ref names (no glob metacharacters). Git also matches
    // slash descendants, so retain only requested names and validate coverage.
    const batches: string[][] = [];
    let names: string[] = [],
      nameBytes = 0;
    for (const tag of tags) {
      const size = Buffer.byteLength(tag.name) + 1;
      if (size > 4096) return this.all(cwd, signal);
      if (names.length >= 128 || nameBytes + size > 16384) {
        batches.push(names);
        names = [];
        nameBytes = 0;
      }
      names.push(tag.name);
      nameBytes += size;
    }
    if (names.length) batches.push(names);
    // Dense annotated-tag repositories use three full pages rather than an
    // unbounded number of pattern scans. All reads share the same byte budget.
    if (batches.length > 3) {
      if (refs.length < PARALLEL_THRESHOLD) return this.all(cwd, signal);
      if (!(await this.probePaging(cwd, signal))) return this.all(cwd, signal);
      refs = await readPages(REF_FORMAT);
    } else {
      const details = new Map<string, Ref>();
      for (const names of batches) {
        const wanted = new Set(names);
        const parser = new RefsParser();
        await this.run(['for-each-ref', `--format=${REF_FORMAT}`, '--', ...names], {
          cwd,
          signal,
          maxBytes: this.maxBytes,
          onStdout: (chunk) => {
            account(chunk);
            parser.push(chunk);
          },
          onStderr: account,
        });
        for (const ref of parser.finish()) if (wanted.has(ref.name)) details.set(ref.name, ref);
      }
      if (tags.some((tag) => details.get(tag.name)?.target !== tag.target)) {
        return this.all(cwd, signal);
      }
      refs = refs.map((ref) => details.get(ref.name) ?? ref);
    }
    // Check page boundaries and the direct fields of detail rows before peeling them.
    if (
      refs.length !== expected.length ||
      refs.some((ref, index) => !sameDirectFields(ref, expected[index]!))
    ) {
      return this.all(cwd, signal);
    }
    await this.peelNestedTags(cwd, signal, refs);
    return (await unchanged()) ? refs : this.all(cwd, signal);
  }
}
