import type { Ref, Result, ServiceResult } from './index.js';

const prefixes = { local: 'refs/heads/', remote: 'refs/remotes/', tag: 'refs/tags/' } as const;

/** An ordinary commit ref needs only its object ID and canonical name on the wire. */
export function canCompactRef(ref: Ref): boolean {
  if (
    ref.objectType !== 'commit' ||
    ref.peeledType !== '' ||
    ref.peeled !== undefined ||
    ref.isHead !== false ||
    ref.upstream !== undefined
  )
    return false;
  const kind = ref.kind;
  const prefix =
    kind === 'tag'
      ? prefixes.tag
      : kind === 'local'
        ? prefixes.local
        : kind === 'remote'
          ? prefixes.remote
          : '';
  return (
    prefix !== '' &&
    ref.name.length === prefix.length + ref.shortName.length &&
    ref.name.startsWith(prefix) &&
    ref.name.endsWith(ref.shortName) &&
    ref.target.indexOf(':') === -1
  );
}

// Main checks the string representation before allowing it onto the renderer bridge.
export const objectIdPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
function isHexRange(value: string, start: number, end: number) {
  for (let i = start; i < end; i++) {
    const c = value.charCodeAt(i);
    if ((c - 48) >>> 0 > 9 && (c - 97) >>> 0 > 5) return false;
  }
  return true;
}
export function isHexOid(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const len = value.length;
  return (len === 40 || len === 64) && isHexRange(value, 0, len);
}
export function packedRefKindAt(value: string, offset = 0, end = value.length) {
  const c = value.charCodeAt(offset + 5);
  if (c === 116 && end > offset + 10 && value.startsWith(prefixes.tag, offset)) return 'tag';
  if (c === 104 && end > offset + 11 && value.startsWith(prefixes.local, offset)) return 'local';
  if (c === 114 && end > offset + 13 && value.startsWith(prefixes.remote, offset)) return 'remote';
  return undefined;
}
export function packedRefKind(name: string) {
  return packedRefKindAt(name, 0, name.length);
}
export function validCompactRef(value: string) {
  const separator = value.charCodeAt(40) === 58 ? 40 : value.charCodeAt(64) === 58 ? 64 : -1;
  return (
    separator > 0 &&
    isHexRange(value, 0, separator) &&
    packedRefKindAt(value, separator + 1, value.length) !== undefined
  );
}
/** Validate a NUL-delimited packed compact-reference string in a single zero-allocation pass. */
export function validatePackedCompactRefs(
  raw: string,
  expectedRich: number,
  expectedCount: number,
) {
  if (expectedCount < 1 || expectedRich < 0 || expectedRich > expectedCount) return false;
  const len = raw.length;
  let pos = 0;
  let count = 0;
  let rich = 0;
  let hasTarget = false;
  while (true) {
    const nul = raw.indexOf('\0', pos);
    const end = nul < 0 ? len : nul;
    if (end === pos) {
      rich++;
    } else {
      let nameStart: number;
      if (raw.charCodeAt(pos) === 114 && raw.startsWith('refs/', pos)) {
        if (!hasTarget) return false;
        nameStart = pos;
      } else {
        const sep =
          pos + 40 < end && raw.charCodeAt(pos + 40) === 58
            ? pos + 40
            : pos + 64 < end && raw.charCodeAt(pos + 64) === 58
              ? pos + 64
              : -1;
        if (sep < 0 || !isHexRange(raw, pos, sep)) return false;
        hasTarget = true;
        nameStart = sep + 1;
      }
      if (packedRefKindAt(raw, nameStart, end) === undefined) return false;
    }
    count++;
    if (nul < 0) break;
    pos = nul + 1;
  }
  return count === expectedCount && rich === expectedRich;
}

// Only full compact rows establish a target. Metadata-rich refs pass through in place.
function mapCompactRefs<T>(rows: (Ref | string)[], convert: (name: string, target: string) => T) {
  let target: string | undefined;
  const out = new Array<Ref | T>(rows.length);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (typeof row !== 'string') {
      out[i] = row;
      continue;
    }
    if (row.charCodeAt(0) === 114 && row.startsWith('refs/')) {
      if (!target) throw new Error('Missing compact reference target');
      out[i] = convert(row, target);
      continue;
    }
    const separator = row.indexOf(':');
    target = row.slice(0, separator);
    out[i] = convert(row.slice(separator + 1), target);
  }
  return out;
}

function expandRef(name: string, target: string): Ref {
  const kind = packedRefKindAt(name, 0);
  if (!kind) throw new Error('Invalid compact reference');
  return {
    name,
    shortName: name.slice(prefixes[kind].length),
    kind,
    target,
    objectType: 'commit',
    peeledType: '',
    isHead: false,
  };
}

/** Expand a main-validated snapshot at the boundary that needs ordinary refs. */
export function expandGitServiceResult(
  result: ServiceResult,
  options: { freezeCompactRefs?: boolean } = {},
): Result {
  const freezeCompact = options.freezeCompactRefs === true;
  if (result.kind === 'tagAliasSnapshot') {
    const source = result.snapshot.refs;
    const refs = new Array<Ref>(source.length);
    let previous: Ref | undefined;
    for (let i = 0; i < source.length; i++) {
      const row = source[i]!;
      if (typeof row !== 'string') {
        previous = row;
        refs[i] = row;
        continue;
      }
      if (!previous) throw new Error('Missing annotated tag');
      const ref: Ref = { ...previous, name: row, shortName: row.slice(prefixes.tag.length) };
      refs[i] = freezeCompact ? Object.freeze(ref) : ref;
    }
    return { kind: 'snapshot', snapshot: { ...result.snapshot, refs } };
  }
  if (result.kind === 'packedCompactSnapshot') {
    const { packedRefs: raw, richRefs, refCount, ...rest } = result.snapshot;
    const refs = new Array<Ref>(refCount);
    let count = 0;
    let richIndex = 0;
    let target: string | undefined;
    let pos = 0;
    const len = raw.length;
    while (true) {
      const nul = raw.indexOf('\0', pos);
      const end = nul < 0 ? len : nul;
      if (end === pos) {
        if (richIndex >= richRefs.length) throw new Error('Incomplete snapshot references');
        refs[count++] = richRefs[richIndex++]!;
      } else {
        let nameStart: number;
        if (raw.charCodeAt(pos) === 114 && raw.startsWith('refs/', pos)) {
          if (!target) throw new Error('Missing compact reference target');
          nameStart = pos;
        } else {
          const separator =
            pos + 40 < end && raw.charCodeAt(pos + 40) === 58 ? pos + 40 : raw.indexOf(':', pos);
          if (separator < 0 || separator >= end) throw new Error('Invalid compact reference');
          target = raw.slice(pos, separator);
          nameStart = separator + 1;
        }
        const kind = packedRefKindAt(raw, nameStart);
        if (!kind) throw new Error('Invalid compact reference');
        const ref: Ref = {
          name: raw.slice(nameStart, end),
          shortName: raw.slice(nameStart + prefixes[kind].length, end),
          kind,
          target,
          objectType: 'commit',
          peeledType: '',
          isHead: false,
        };
        refs[count++] = freezeCompact ? Object.freeze(ref) : ref;
      }
      if (nul < 0) break;
      pos = nul + 1;
    }
    if (richIndex !== richRefs.length || count !== refCount)
      throw new Error('Incomplete snapshot references');
    return { kind: 'snapshot', snapshot: { ...rest, refs } };
  }
  if (result.kind !== 'compactSnapshot') return result;
  const source = result.snapshot.refs;
  const refs = new Array<Ref>(source.length);
  let target: string | undefined;
  for (let i = 0; i < source.length; i++) {
    const row = source[i]!;
    if (typeof row !== 'string') {
      refs[i] = row;
      continue;
    }
    let name: string;
    if (row.charCodeAt(0) === 114 && row.startsWith('refs/')) {
      if (!target) throw new Error('Missing compact reference target');
      name = row;
    } else {
      const separator = row.indexOf(':');
      target = row.slice(0, separator);
      name = row.slice(separator + 1);
    }
    const ref = expandRef(name, target);
    // Compact records contain only primitives. Immer can skip their fields during publication.
    refs[i] = freezeCompact ? Object.freeze(ref) : ref;
  }
  return { kind: 'snapshot', snapshot: { ...result.snapshot, refs } };
}

export function unpackCompactSnapshot(
  result: Extract<ServiceResult, { kind: 'packedCompactSnapshot' }>,
): Extract<ServiceResult, { kind: 'compactSnapshot' }> {
  const { packedRefs, richRefs, refCount, ...rest } = result.snapshot;
  const tokens = packedRefs.split('\0');
  if (tokens.length !== refCount) throw new Error('Incomplete snapshot references');
  const refs = new Array<Ref | string>(refCount);
  let richIndex = 0;
  for (let i = 0; i < refCount; i++) {
    const token = tokens[i]!;
    if (token.length) {
      refs[i] = token;
    } else {
      if (richIndex >= richRefs.length) throw new Error('Incomplete snapshot references');
      refs[i] = richRefs[richIndex++]!;
    }
  }
  if (richIndex !== richRefs.length) throw new Error('Incomplete snapshot references');
  return { kind: 'compactSnapshot', snapshot: { ...rest, refs } };
}

/** Preserve the self-contained rows returned by the original snapshot-json API. */
export function serializeLegacySnapshot(result: ServiceResult): string {
  if (result.kind === 'tagAliasSnapshot') return JSON.stringify(expandGitServiceResult(result));
  if (result.kind === 'packedCompactSnapshot')
    return serializeLegacySnapshot(unpackCompactSnapshot(result));
  if (
    result.kind !== 'compactSnapshot' ||
    !result.snapshot.refs.some((row) => typeof row === 'string' && row.startsWith('refs/'))
  )
    return JSON.stringify(result);
  const refs = mapCompactRefs(result.snapshot.refs, (name, target) => target + ':' + name);
  return JSON.stringify({ ...result, snapshot: { ...result.snapshot, refs } });
}
