import type { Commit, Ref, Result, ServiceResult, Snapshot } from './index.js';
import { expandGitServiceResult } from './compact-refs.js';

type Page = Extract<Result, { kind: 'page' }>;
type Metadata = Omit<Page, 'commits'> & { commits: Omit<Commit, 'body'>[] };
export interface HistoryPageTransfer {
  kind: 'page';
  metadata: string;
  bodies: string[];
}

export type HistoryPageReply = HistoryPageTransfer | Exclude<Result, Page>;

function separateBodies(source: Commit[]) {
  const bodies = new Array<string>(source.length);
  const commits = new Array<Omit<Commit, 'body'>>(source.length);
  for (let i = 0; i < source.length; i++) {
    const commit = source[i]!;
    bodies[i] = commit.body;
    commits[i] = {
      oid: commit.oid,
      parents: commit.parents,
      author: commit.author,
      committer: commit.committer,
      summary: commit.summary,
      isStash: commit.isStash,
    };
  }
  return { bodies, commits };
}

/** Called by main only after validating the Git service reply. */
export function encodeHistoryPage(page: Page): HistoryPageTransfer {
  const { bodies, commits } = separateBodies(page.commits);
  return {
    kind: 'page',
    metadata: JSON.stringify({ ...page, commits } satisfies Metadata),
    bodies,
  };
}

export function decodeHistoryPage(reply: HistoryPageReply): Result {
  if (reply.kind !== 'page') return reply;
  const page: Metadata = JSON.parse(reply.metadata);
  if (page.commits.length !== reply.bodies.length) throw new Error('Incomplete history page');
  const commits = page.commits.map((commit, index) => ({ ...commit, body: reply.bodies[index]! }));
  return { ...page, commits };
}

const COMPACT_REFS_SPLIT_THRESHOLD = 10000;

export interface SnapshotBodies {
  metadata: string;
  bodies: string[];
  compactRefs?: string;
  refCount?: number;
}

/** Split the initial commit messages (and large compact refs) after main validates the snapshot. */
export function encodeSnapshotBodies(result: ServiceResult): SnapshotBodies | string {
  if (result.kind === 'packedCompactSnapshot') {
    const { packedRefs, richRefs, refCount, commits: rawCommits, ...rest } = result.snapshot;
    const { commits, bodies } = separateBodies(rawCommits);
    return {
      metadata: JSON.stringify({
        kind: 'compactSnapshot',
        snapshot: { ...rest, commits, refs: richRefs },
      }),
      bodies,
      compactRefs: packedRefs,
      refCount,
    };
  }
  if (
    result.kind !== 'snapshot' &&
    result.kind !== 'compactSnapshot' &&
    result.kind !== 'tagAliasSnapshot'
  )
    return JSON.stringify(result);
  const { commits, bodies } = separateBodies(result.snapshot.commits);
  if (
    result.kind === 'compactSnapshot' &&
    result.snapshot.refs.length >= COMPACT_REFS_SPLIT_THRESHOLD
  ) {
    const sourceRefs = result.snapshot.refs;
    const tokens = new Array<string>(sourceRefs.length);
    const richRefs: Ref[] = [];
    let canPack = true;
    for (let i = 0; i < sourceRefs.length; i++) {
      const row = sourceRefs[i]!;
      if (typeof row === 'string') {
        if (!row.length || row.includes('\0')) {
          canPack = false;
          break;
        }
        tokens[i] = row;
      } else {
        tokens[i] = '';
        richRefs.push(row);
      }
    }
    if (canPack) {
      return {
        metadata: JSON.stringify({
          ...result,
          snapshot: { ...result.snapshot, commits, refs: richRefs },
        }),
        bodies,
        compactRefs: tokens.join('\0'),
        refCount: sourceRefs.length,
      };
    }
  }
  return {
    metadata: JSON.stringify({ ...result, snapshot: { ...result.snapshot, commits } }),
    bodies,
  };
}

export function decodeSnapshotBodies(reply: SnapshotBodies | string): ServiceResult {
  if (typeof reply === 'string') return JSON.parse(reply);
  const result: Extract<
    ServiceResult,
    { kind: 'snapshot' | 'compactSnapshot' | 'tagAliasSnapshot' }
  > = JSON.parse(reply.metadata);
  const commits = result.snapshot.commits;
  if (commits.length !== reply.bodies.length) throw new Error('Incomplete snapshot commit bodies');
  for (let i = 0; i < commits.length; i++) commits[i]!.body = reply.bodies[i]!;
  if (reply.compactRefs !== undefined) {
    if (result.kind !== 'compactSnapshot') throw new Error('Incomplete snapshot references');
    const tokens = reply.compactRefs.split('\0');
    const richRefs = result.snapshot.refs;
    const refs = new Array<Ref | string>(tokens.length);
    let richIndex = 0;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.length) {
        refs[i] = token;
      } else {
        if (richIndex >= richRefs.length) throw new Error('Incomplete snapshot references');
        refs[i] = richRefs[richIndex++]!;
      }
    }
    if (richIndex !== richRefs.length) throw new Error('Incomplete snapshot references');
    result.snapshot.refs = refs;
  }
  return result;
}

export type PreparedSnapshotBodies =
  | { kind: 'ready'; result: Result }
  | {
      kind: 'snapshot';
      snapshot: Omit<Snapshot, 'refs'>;
      expandRefs: (options?: {
        freezeRichRef?: (ref: Ref) => void;
        freezeRefsArray?: boolean;
        onRef?: (ref: Ref, targetOid: string) => void;
      }) => Ref[];
    };

function expandPackedCompactRefs(
  raw: string,
  richRefs: Ref[],
  expectedCount: number | undefined,
  options: {
    freezeRichRef?: (ref: Ref) => void;
    freezeRefsArray?: boolean;
    onRef?: (ref: Ref, targetOid: string) => void;
  } = {},
): Ref[] {
  const refs: Ref[] = expectedCount !== undefined ? new Array<Ref>(expectedCount) : [];
  const onRef = options.onRef;
  let count = 0;
  let richIndex = 0;
  let target: string | undefined;
  let pos = 0;
  const len = raw.length;
  while (true) {
    const nul = raw.indexOf('\0', pos);
    const end = nul < 0 ? len : nul;
    let ref: Ref;
    let targetOid: string;
    if (end === pos) {
      if (richIndex >= richRefs.length) throw new Error('Incomplete snapshot references');
      ref = richRefs[richIndex++]!;
      options.freezeRichRef?.(ref);
      targetOid = ref.peeled ?? ref.target;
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
      let kind: 'tag' | 'local' | 'remote';
      let pLen: number;
      const c5 = raw.charCodeAt(nameStart + 5);
      if (c5 === 116 && end > nameStart + 10 && raw.startsWith('refs/tags/', nameStart)) {
        kind = 'tag';
        pLen = 10;
      } else if (c5 === 104 && end > nameStart + 11 && raw.startsWith('refs/heads/', nameStart)) {
        kind = 'local';
        pLen = 11;
      } else if (c5 === 114 && end > nameStart + 13 && raw.startsWith('refs/remotes/', nameStart)) {
        kind = 'remote';
        pLen = 13;
      } else {
        throw new Error('Invalid compact reference');
      }
      ref = {
        name: raw.slice(nameStart, end),
        shortName: raw.slice(nameStart + pLen, end),
        kind,
        target,
        objectType: 'commit',
        peeledType: '',
        isHead: false,
      };
      targetOid = target;
    }
    if (expectedCount !== undefined) {
      if (count >= expectedCount) throw new Error('Incomplete snapshot references');
      refs[count++] = ref;
    } else {
      refs.push(ref);
      count++;
    }
    if (onRef) onRef(ref, targetOid);
    if (nul < 0) break;
    pos = nul + 1;
  }
  if (richIndex !== richRefs.length || (expectedCount !== undefined && count !== expectedCount))
    throw new Error('Incomplete snapshot references');
  if (options.freezeRefsArray) Object.freeze(refs);
  return refs;
}

/** Parse snapshot metadata and attach commit bodies first so ref expansion can overlap with graph layout. */
export function prepareSnapshotBodies(reply: SnapshotBodies | string): PreparedSnapshotBodies {
  if (typeof reply !== 'string' && reply.compactRefs !== undefined) {
    const parsed: Extract<
      ServiceResult,
      { kind: 'snapshot' | 'compactSnapshot' | 'tagAliasSnapshot' }
    > = JSON.parse(reply.metadata);
    const commits = parsed.snapshot.commits;
    if (commits.length !== reply.bodies.length)
      throw new Error('Incomplete snapshot commit bodies');
    for (let i = 0; i < commits.length; i++) commits[i]!.body = reply.bodies[i]!;
    if (parsed.kind !== 'compactSnapshot') throw new Error('Incomplete snapshot references');
    const { refs: richRefs, ...snapshot } = parsed.snapshot;
    return {
      kind: 'snapshot',
      snapshot,
      expandRefs: (options) =>
        expandPackedCompactRefs(reply.compactRefs!, richRefs as Ref[], reply.refCount, options),
    };
  }
  const decoded = decodeSnapshotBodies(reply);
  if (decoded.kind === 'compactSnapshot' || decoded.kind === 'tagAliasSnapshot') {
    const { refs: source, ...snapshot } = decoded.snapshot;
    return {
      kind: 'snapshot',
      snapshot,
      expandRefs: (options = {}) => {
        const expanded = expandGitServiceResult(decoded);
        if (expanded.kind !== 'snapshot') throw new Error('Incomplete snapshot references');
        const refs = expanded.snapshot.refs;
        if (options.freezeRichRef || options.onRef) {
          for (let i = 0; i < source.length; i++) {
            const ref = refs[i]!;
            if (options.freezeRichRef && typeof source[i] !== 'string') options.freezeRichRef(ref);
            options.onRef?.(ref, ref.peeled ?? ref.target);
          }
        }
        if (options.freezeRefsArray) Object.freeze(refs);
        return refs;
      },
    };
  }
  if (decoded.kind === 'packedCompactSnapshot') {
    const { packedRefs, richRefs, refCount, ...rest } = decoded.snapshot;
    return {
      kind: 'snapshot',
      snapshot: rest,
      expandRefs: (options) => expandPackedCompactRefs(packedRefs, richRefs, refCount, options),
    };
  }
  return { kind: 'ready', result: decoded };
}

/** Decode and expand a split snapshot directly into ordinary refs without intermediate token arrays. */
export function expandSnapshotBodies(
  reply: SnapshotBodies | string,
  options: {
    onParsed?: () => void;
    freezeRichRef?: (ref: Ref) => void;
    freezeRefsArray?: boolean;
  } = {},
): Result {
  const prepared = prepareSnapshotBodies(reply);
  options.onParsed?.();
  if (prepared.kind === 'ready') return prepared.result;
  return {
    kind: 'snapshot',
    snapshot: { ...prepared.snapshot, refs: prepared.expandRefs(options) },
  };
}
