import { StringDecoder } from 'node:string_decoder';
import type { Commit, Ref, Status, StatusEntry } from '@openkraken/ipc-contract';

/** Buffer fields until NUL, not strings: UTF-8 codepoints can straddle chunks. */
export class NulDecoder {
  private chunks: Buffer[] = [];
  private size = 0;
  constructor(
    private accept: (field: Buffer) => void,
    private maxFieldBytes = 2 * 1024 * 1024,
  ) {}
  push(chunk: Buffer) {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 0) continue;
      this.append(chunk.subarray(start, i));
      this.accept(Buffer.concat(this.chunks, this.size));
      this.chunks = [];
      this.size = 0;
      start = i + 1;
    }
    this.append(chunk.subarray(start));
  }
  private append(chunk: Buffer) {
    this.size += chunk.length;
    if (this.size > this.maxFieldBytes) throw new Error('NUL field exceeds limit');
    if (chunk.length) this.chunks.push(chunk);
  }
  finish(allowFinalNewline = false) {
    if (allowFinalNewline && Buffer.concat(this.chunks, this.size).equals(Buffer.from('\n'))) {
      this.chunks = [];
      this.size = 0;
    }
    if (this.size) throw new Error('Truncated NUL record');
  }
}
/** UTF-8 records with byte limits; decode each read once instead of each field. */
class TextNulFields {
  private utf8 = new StringDecoder('utf8');
  private pending = '';
  private size = 0;
  constructor(private maxFieldBytes = 2 * 1024 * 1024) {}
  push(chunk: Buffer) {
    const first = chunk.indexOf(0);
    if (first < 0) {
      this.size += chunk.length;
      if (this.size > this.maxFieldBytes) throw new Error('NUL field exceeds limit');
    } else {
      if (this.size + first > this.maxFieldBytes) throw new Error('NUL field exceeds limit');
      // Ordinary process reads fit below the field limit. Larger caller-supplied
      // chunks need each intervening field checked as well as the final tail.
      let start = first + 1;
      while (chunk.length - start > this.maxFieldBytes) {
        const end = chunk.indexOf(0, start);
        if (end < 0 || end - start > this.maxFieldBytes) throw new Error('NUL field exceeds limit');
        start = end + 1;
      }
      this.size = chunk.length - chunk.lastIndexOf(0) - 1;
    }
    const fields = this.utf8.write(chunk).split('\0');
    fields[0] = this.pending + fields[0]!;
    this.pending = fields.pop()!;
    return fields;
  }
  finish(allowFinalNewline = false) {
    if (allowFinalNewline && this.size === 1 && this.pending === '\n') {
      this.pending = '';
      this.size = 0;
    }
    if (this.size) throw new Error('Truncated NUL record');
  }
}
export class TextNulDecoder {
  private fields: TextNulFields;
  constructor(
    private accept: (field: string) => void,
    maxFieldBytes?: number,
  ) {
    this.fields = new TextNulFields(maxFieldBytes);
  }
  push(chunk: Buffer) {
    for (const field of this.fields.push(chunk)) this.accept(field);
  }
  finish(allowFinalNewline = false) {
    this.fields.finish(allowFinalNewline);
  }
}
function fieldsAndPath(record: Buffer, count: number): { fields: string[]; path: Buffer } {
  let start = 0;
  const fields: string[] = [];
  for (let i = 0; i < count; i++) {
    const end = record.indexOf(32, start);
    if (end < 0) throw new Error('Malformed status record');
    fields.push(record.subarray(start, end).toString());
    start = end + 1;
  }
  if (start >= record.length) throw new Error('Missing status path');
  return { fields, path: record.subarray(start) };
}
export class StatusParser {
  readonly value: Status = { entries: [], ahead: 0, behind: 0 };
  private rename: StatusEntry | undefined;
  private decoder = new NulDecoder((record) => {
    if (this.rename) {
      this.rename.origPath = record.toString('utf8');
      this.rename.origPathBytes = record.toString('base64');
      this.rename = undefined;
      return;
    }
    const text = record.toString('utf8');
    if (text.startsWith('# ')) {
      if (text.startsWith('# branch.upstream ')) this.value.upstream = text.slice(18);
      if (text.startsWith('# branch.ab ')) {
        const match = /^# branch.ab \+(\d+) -(\d+)$/.exec(text);
        if (!match) throw new Error('Malformed branch counts');
        this.value.ahead = Number(match[1]);
        this.value.behind = Number(match[2]);
      }
      return;
    }
    const type = text[0];
    if (!['1', '2', 'u', '?', '!'].includes(type ?? '')) throw new Error('Unknown status record');
    const { fields, path } = fieldsAndPath(
      record,
      type === '1' ? 8 : type === '2' ? 9 : type === 'u' ? 10 : 1,
    );
    const xy = fields[1] ?? (type === '!' ? '!!' : '??');
    const entry: StatusEntry = {
      path: path.toString('utf8'),
      pathBytes: path.toString('base64'),
      index: xy[0]!,
      worktree: xy[1]!,
      submodule: fields[2] ?? 'N...',
      kind:
        type === '1'
          ? 'ordinary'
          : type === '2'
            ? 'rename'
            : type === 'u'
              ? 'conflict'
              : type === '?'
                ? 'untracked'
                : 'ignored',
    };
    if (type === 'u') entry.stages = { base: fields[7]!, ours: fields[8]!, theirs: fields[9]! };
    this.value.entries.push(entry);
    if (type === '2') this.rename = entry;
  });
  push(chunk: Buffer) {
    this.decoder.push(chunk);
  }
  finish(): Status {
    this.decoder.finish();
    if (this.rename) throw new Error('Missing rename source');
    return this.value;
  }
}
export const REF_FORMAT =
  '%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)%00%(upstream)%00%(upstream:track)%00%(HEAD)%00';
// Existing callers can feed this unpeeled, eight-field stream to the default parser.
export const REF_DIRECT_FORMAT =
  '%(refname)%00%(objectname)%00%(objecttype)%00%00%00%(upstream)%00%(upstream:track)%00%(HEAD)%00';
const directRefFormat =
  '%(refname)%00%(objectname)%00%(objecttype)%00%(upstream)%00%(upstream:track)%00%(HEAD)%00';
function isHexOid(value: string) {
  const len = value.length;
  if (len !== 40 && len !== 64) return false;
  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if ((c - 48) >>> 0 > 9 && (c - 97) >>> 0 > 5) return false;
  }
  return true;
}
const oid = (value: string) => {
  if (!isHexOid(value)) throw new Error('Invalid object ID');
  return value;
};
function internObjectType(text: string, start: number, end: number) {
  const len = end - start;
  if (len === 0) return '';
  if (len === 6 && text.startsWith('commit', start)) return 'commit';
  if (len === 3 && text.startsWith('tag', start)) return 'tag';
  if (len === 4) {
    if (text.startsWith('tree', start)) return 'tree';
    if (text.startsWith('blob', start)) return 'blob';
  }
  return text.slice(start, end);
}
const MAX_REF_FIELD_BYTES = 2 * 1024 * 1024;

export interface PrebuiltPackedRefs {
  tokenChunks: string[][];
  richRefs: Ref[];
  compactCount: number;
  refCount: number;
}

export class RefsParser {
  // Git emits the same IDs for consecutive aliases. Retain the validated strings
  // separately from the mutable records handed to the reference reader.
  private lastTarget?: string;
  private lastPeeled?: string;
  private lastPackedTarget?: string;
  readonly value: Ref[] = [];
  readonly packedTokens?: string[];
  readonly richRefs?: Ref[];
  packedCompactCount = 0;
  private utf8 = new StringDecoder('utf8');
  private pending = '';
  private fieldBytes = 0;
  private readonly width: 6 | 8;
  constructor(format: 'full' | 'direct' = 'full', capturePacked = false) {
    this.width = format === 'direct' ? 6 : 8;
    if (capturePacked && this.width === 6) {
      this.packedTokens = [];
      this.richRefs = [];
    }
  }
  get gitFormat() {
    return this.width === 6 ? directRefFormat : REF_FORMAT;
  }
  private appendRecord(
    text: string,
    nameRawStart: number,
    nameEnd: number,
    targetStart: number,
    targetEnd: number,
    typeStart: number,
    typeEnd: number,
    peeledStart: number,
    peeledEnd: number,
    peeledTypeStart: number,
    peeledTypeEnd: number,
    upstreamStart: number,
    upstreamEnd: number,
    trackStart: number,
    trackEnd: number,
    headStart: number,
    headEnd: number,
  ) {
    const nameStart =
      nameRawStart < nameEnd && text.charCodeAt(nameRawStart) === 10
        ? nameRawStart + 1
        : nameRawStart;
    if (nameEnd - nameStart < 5 || !text.startsWith('refs/', nameStart))
      throw new Error('Invalid ref name');
    const name = text.slice(nameStart, nameEnd);
    const c5 = name.charCodeAt(5);
    let kind: Ref['kind'];
    let shortName: string;
    if (c5 === 104 && name.startsWith('refs/heads/')) {
      kind = 'local';
      shortName = name.slice(11);
    } else if (c5 === 116 && name.startsWith('refs/tags/')) {
      kind = 'tag';
      shortName = name.slice(10);
    } else if (c5 === 114 && name.startsWith('refs/remotes/')) {
      kind = 'remote';
      shortName = name.slice(13);
    } else if (name === 'refs/stash') {
      kind = 'stash';
      shortName = name;
    } else {
      kind = 'other';
      shortName = name;
    }
    const target = text.slice(targetStart, targetEnd);
    if (target !== this.lastTarget) this.lastTarget = oid(target);
    const ref: Ref = {
      name,
      target: this.lastTarget,
      objectType: internObjectType(text, typeStart, typeEnd),
      peeledType: this.width === 8 ? internObjectType(text, peeledTypeStart, peeledTypeEnd) : '',
      shortName,
      kind,
      isHead: headEnd - headStart === 1 && text.charCodeAt(headStart) === 42,
    };
    if (this.width === 8 && peeledEnd > peeledStart) {
      const peeled = text.slice(peeledStart, peeledEnd);
      if (peeled !== this.lastPeeled) this.lastPeeled = oid(peeled);
      ref.peeled = this.lastPeeled;
    }
    if (upstreamEnd > upstreamStart) {
      const track = trackEnd > trackStart ? text.slice(trackStart, trackEnd) : '';
      ref.upstream = {
        ref: text.slice(upstreamStart, upstreamEnd),
        ahead: track ? Number(/ahead (\d+)/.exec(track)?.[1] ?? 0) : 0,
        behind: track ? Number(/behind (\d+)/.exec(track)?.[1] ?? 0) : 0,
        gone: track === '[gone]',
      };
    }
    this.value.push(ref);
  }
  push(chunk: Buffer) {
    const first = chunk.indexOf(0);
    if (first < 0) {
      this.fieldBytes += chunk.length;
      if (this.fieldBytes > MAX_REF_FIELD_BYTES) throw new Error('NUL field exceeds limit');
    } else {
      if (this.fieldBytes + first > MAX_REF_FIELD_BYTES) throw new Error('NUL field exceeds limit');
      let start = first + 1;
      while (chunk.length - start > MAX_REF_FIELD_BYTES) {
        const end = chunk.indexOf(0, start);
        if (end < 0 || end - start > MAX_REF_FIELD_BYTES)
          throw new Error('NUL field exceeds limit');
        start = end + 1;
      }
      this.fieldBytes = chunk.length - chunk.lastIndexOf(0) - 1;
    }
    const decoded = this.utf8.write(chunk);
    if (!decoded) return;
    const text = this.pending ? this.pending + decoded : decoded;
    const len = text.length;
    let pos = 0;
    if (this.width === 6) {
      const value = this.value;
      const packedTokens = this.packedTokens;
      const richRefs = this.richRefs;
      while (pos < len) {
        const p0 = text.indexOf('\0', pos);
        if (p0 < 0) break;
        const p1 = text.indexOf('\0', p0 + 1);
        if (p1 < 0) break;
        const p2 = text.startsWith('commit\0', p1 + 1) ? p1 + 7 : text.indexOf('\0', p1 + 1);
        if (p2 < 0) break;
        const p3 =
          p2 + 1 < len && text.charCodeAt(p2 + 1) === 0 ? p2 + 1 : text.indexOf('\0', p2 + 1);
        if (p3 < 0) break;
        const p4 =
          p3 + 1 < len && text.charCodeAt(p3 + 1) === 0 ? p3 + 1 : text.indexOf('\0', p3 + 1);
        if (p4 < 0) break;
        const p5 =
          p4 + 2 < len && text.charCodeAt(p4 + 2) === 0 && text.charCodeAt(p4 + 1) !== 0
            ? p4 + 2
            : text.indexOf('\0', p4 + 1);
        if (p5 < 0) break;
        const nameStart = pos < p0 && text.charCodeAt(pos) === 10 ? pos + 1 : pos;
        if (p0 - nameStart < 5 || !text.startsWith('refs/', nameStart))
          throw new Error('Invalid ref name');
        const name = text.slice(nameStart, p0);
        const c5 = text.charCodeAt(nameStart + 5);
        let kind: Ref['kind'];
        let shortName: string;
        if (c5 === 116 && text.startsWith('refs/tags/', nameStart)) {
          kind = 'tag';
          shortName = text.slice(nameStart + 10, p0);
        } else if (c5 === 104 && text.startsWith('refs/heads/', nameStart)) {
          kind = 'local';
          shortName = text.slice(nameStart + 11, p0);
        } else if (c5 === 114 && text.startsWith('refs/remotes/', nameStart)) {
          kind = 'remote';
          shortName = text.slice(nameStart + 13, p0);
        } else if (name === 'refs/stash') {
          kind = 'stash';
          shortName = name;
        } else {
          kind = 'other';
          shortName = name;
        }
        const target = text.slice(p0 + 1, p1);
        if (target !== this.lastTarget) this.lastTarget = oid(target);
        const objectType = internObjectType(text, p1 + 1, p2);
        const isHead = p5 - p4 === 2 && text.charCodeAt(p4 + 1) === 42;
        const hasUpstream = p3 > p2 + 1;
        const ref: Ref = {
          name,
          target: this.lastTarget,
          objectType,
          peeledType: '',
          shortName,
          kind,
          isHead,
        };
        if (hasUpstream) {
          const track = p4 > p3 + 1 ? text.slice(p3 + 1, p4) : '';
          ref.upstream = {
            ref: text.slice(p2 + 1, p3),
            ahead: track ? Number(/ahead (\d+)/.exec(track)?.[1] ?? 0) : 0,
            behind: track ? Number(/behind (\d+)/.exec(track)?.[1] ?? 0) : 0,
            gone: track === '[gone]',
          };
        }
        value.push(ref);
        if (packedTokens) {
          if (
            objectType === 'commit' &&
            !isHead &&
            !hasUpstream &&
            (kind === 'tag' || kind === 'local' || kind === 'remote')
          ) {
            this.packedCompactCount++;
            if (this.lastTarget === this.lastPackedTarget) {
              packedTokens.push(name);
            } else {
              this.lastPackedTarget = this.lastTarget;
              packedTokens.push(this.lastTarget + ':' + name);
            }
          } else {
            packedTokens.push('');
            richRefs!.push(ref);
          }
        }
        pos = p5 + 1;
      }
    } else {
      while (pos < len) {
        const p0 = text.indexOf('\0', pos);
        if (p0 < 0) break;
        const p1 = text.indexOf('\0', p0 + 1);
        if (p1 < 0) break;
        const p2 = text.indexOf('\0', p1 + 1);
        if (p2 < 0) break;
        const p3 = text.indexOf('\0', p2 + 1);
        if (p3 < 0) break;
        const p4 = text.indexOf('\0', p3 + 1);
        if (p4 < 0) break;
        const p5 = text.indexOf('\0', p4 + 1);
        if (p5 < 0) break;
        const p6 = text.indexOf('\0', p5 + 1);
        if (p6 < 0) break;
        const p7 = text.indexOf('\0', p6 + 1);
        if (p7 < 0) break;
        this.appendRecord(
          text,
          pos,
          p0,
          p0 + 1,
          p1,
          p1 + 1,
          p2,
          p2 + 1,
          p3,
          p3 + 1,
          p4,
          p4 + 1,
          p5,
          p5 + 1,
          p6,
          p6 + 1,
          p7,
        );
        pos = p7 + 1;
      }
    }
    this.pending = pos < len ? text.slice(pos) : '';
  }
  finish() {
    if (this.fieldBytes === 1 && this.pending.endsWith('\n')) {
      if (this.pending.length === 1) {
        this.pending = '';
        this.fieldBytes = 0;
      } else if (this.pending.charCodeAt(this.pending.length - 2) === 0) {
        this.fieldBytes = 0;
      }
    }
    if (this.fieldBytes) throw new Error('Truncated NUL record');
    if (this.pending.length) throw new Error('Truncated ref');
    return this.value;
  }
}
// Fixed field count is essential: empty parent lists or bodies are valid fields.
const historyDetails = '%an%x00%ae%x00%at%x00%ai%x00%cn%x00%ce%x00%ct%x00%ci%x00%B%x00%x00';
export const HISTORY_FORMAT = '%H%x00%P%x00' + historyDetails;
// rev-list --parents supplies "commit <oid> <parents>\n" before this custom format.
export const HISTORY_WALK_FORMAT = '%x00%x00' + historyDetails;
// Git's raw dates contain epoch seconds and the recorded UTC offset, even
// when applying that offset would place the local calendar date before 1970.
export function rawHistoryStream(source: 'walk' | 'log', accept?: (commit: Commit) => void) {
  const ids = source === 'walk' ? '%x00%x00' : '%H%x00%P%x00';
  const details = '%an%x00%ae%x00%ad%x00%cn%x00%ce%x00%cd%x00%B%x00%x00';
  return {
    parser: new HistoryParser(accept, 'raw'),
    formatArgs: ['--date=raw', `--format=${ids}${details}`],
  };
}
function isHexSlice(value: string, start: number, end: number) {
  for (let i = start; i < end; i++) {
    const c = value.charCodeAt(i);
    if ((c - 48) >>> 0 > 9 && (c - 97) >>> 0 > 5) return false;
  }
  return true;
}
function parseEpochSeconds(value: string, start: number, end: number) {
  if (start >= end) throw new Error('Invalid commit timestamp');
  let i = start;
  let neg = false;
  if (value.charCodeAt(i) === 45) {
    neg = true;
    i++;
    if (i >= end) throw new Error('Invalid commit timestamp');
  }
  let n = 0;
  for (; i < end; i++) {
    const d = value.charCodeAt(i) - 48;
    if (d >>> 0 > 9) throw new Error('Invalid commit timestamp');
    n = n * 10 + d;
  }
  return neg ? (n === 0 ? 0 : -n) : n;
}
function parseTzOffset(date: string) {
  const len = date.length;
  if (len < 5) throw new Error('Invalid commit timestamp');
  const sign = date.charCodeAt(len - 5);
  if (sign !== 43 && sign !== 45) throw new Error('Invalid commit timestamp');
  const h0 = date.charCodeAt(len - 4) - 48;
  const h1 = date.charCodeAt(len - 3) - 48;
  const m0 = date.charCodeAt(len - 2) - 48;
  const m1 = date.charCodeAt(len - 1) - 48;
  if ((h0 | h1 | m0 | m1) < 0 || h0 > 9 || h1 > 9 || m0 > 9 || m1 > 9)
    throw new Error('Invalid commit timestamp');
  const minutes = (h0 * 10 + h1) * 60 + (m0 * 10 + m1);
  return sign === 45 ? -minutes : minutes;
}
function signature(name: string, email: string, time: string, date: string) {
  return {
    name,
    email,
    time: parseEpochSeconds(time, 0, time.length),
    tzOffsetMin: parseTzOffset(date),
  };
}
export class HistoryParser {
  private readonly signatureWidth: number;
  constructor(
    private accept?: (commit: Commit) => void,
    dateFormat: 'iso' | 'raw' = 'iso',
  ) {
    this.signatureWidth = dateFormat === 'raw' ? 3 : 4;
  }
  private readSignature(fields: string[], start: number) {
    const name = fields[start]!,
      email = fields[start + 1]!,
      value = fields[start + 2]!;
    if (this.signatureWidth === 4) return signature(name, email, value, fields[start + 3]!);
    const separator = value.length - 6;
    if (separator < 1 || value.charCodeAt(separator) !== 32)
      throw new Error('Invalid commit timestamp');
    return {
      name,
      email,
      time: parseEpochSeconds(value, 0, separator),
      tzOffsetMin: parseTzOffset(value),
    };
  }
  readonly value: Commit[] = [];
  private pendingFields: string[] = [];
  private decoder = new TextNulFields();
  private append(fields: string[], offset: number) {
    const first = fields[offset]!;
    const hStart = first.length > 0 && first.charCodeAt(0) === 10 ? 1 : 0;
    let id: string;
    let parentList: string[];
    if (first.startsWith('commit ', hStart)) {
      // A trailing formatted OID identifies the original stream, whose parents
      // occupy the second field. The compact walk gets both from Git's header.
      const nl = first.indexOf('\n', hStart + 7);
      if (nl < 0) throw new Error('Malformed history header');
      const trailingStart = nl + 1;
      const hasTrailing = trailingStart < first.length;
      if (hasTrailing && !isHexSlice(first, trailingStart, first.length))
        throw new Error('Malformed history header');
      const secondField = fields[offset + 1]!;
      if (!hasTrailing && secondField) throw new Error('Malformed history header');
      let tokStart = hStart + 7;
      let sp = first.indexOf(' ', tokStart);
      const firstEnd = sp >= 0 && sp < nl ? sp : nl;
      if (firstEnd <= tokStart || !isHexSlice(first, tokStart, firstEnd))
        throw new Error('Malformed history header');
      const headerOid = first.slice(tokStart, firstEnd);
      if (hasTrailing) {
        // Validate remaining space-separated tokens on the commit header line.
        let p = firstEnd;
        while (p < nl) {
          tokStart = p + 1;
          sp = first.indexOf(' ', tokStart);
          const tokEnd = sp >= 0 && sp < nl ? sp : nl;
          if (tokEnd <= tokStart || !isHexSlice(first, tokStart, tokEnd))
            throw new Error('Malformed history header');
          p = tokEnd;
        }
        id = oid(first.slice(trailingStart));
        parentList = secondField ? secondField.split(' ').map(oid) : [];
      } else {
        id = oid(headerOid);
        parentList = [];
        let p = firstEnd;
        while (p < nl) {
          tokStart = p + 1;
          sp = first.indexOf(' ', tokStart);
          const tokEnd = sp >= 0 && sp < nl ? sp : nl;
          if (tokEnd <= tokStart || !isHexSlice(first, tokStart, tokEnd))
            throw new Error('Malformed history header');
          const tokLen = tokEnd - tokStart;
          if (tokLen !== 40 && tokLen !== 64) throw new Error('Invalid object ID');
          parentList.push(first.slice(tokStart, tokEnd));
          p = tokEnd;
        }
      }
    } else {
      id = oid(hStart ? first.slice(1) : first);
      const parents = fields[offset + 1]!;
      parentList = parents ? parents.split(' ').map(oid) : [];
    }
    const author = offset + 2;
    const committer = author + this.signatureWidth;
    const bodyOffset = committer + this.signatureWidth;
    if (fields[bodyOffset + 1] !== '') throw new Error('Malformed history record');
    const body = fields[bodyOffset]!;
    const newline = body.indexOf('\n');
    const commit: Commit = {
      oid: id,
      parents: parentList,
      author: this.readSignature(fields, author),
      committer: this.readSignature(fields, committer),
      summary: newline < 0 ? body : body.slice(0, newline),
      body,
      isStash: false,
    };
    if (this.accept) this.accept(commit);
    else this.value.push(commit);
  }
  push(chunk: Buffer) {
    const batch = this.decoder.push(chunk);
    const fields = this.pendingFields.length ? this.pendingFields.concat(batch) : batch;
    let offset = 0;
    const width = 4 + 2 * this.signatureWidth;
    for (; offset + width <= fields.length; offset += width) this.append(fields, offset);
    this.pendingFields = fields.slice(offset);
  }
  finish() {
    this.decoder.finish(true);
    if (this.pendingFields.length) throw new Error('Truncated commit');
    return this.value;
  }
}
