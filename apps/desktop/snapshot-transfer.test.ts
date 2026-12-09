import { expect, test } from 'vitest';
import { SnapshotTransfer } from './src/snapshot-transfer.js';
import {
  encodeAliasedTagRefs,
  encodePackedSnapshotRefs,
  decodeSnapshotBodies,
  encodeSnapshotBodies,
  expandGitServiceResult,
  prepareSnapshotBodies,
  serializeLegacySnapshot,
  requestSchema,
  serviceRequestSchema,
  snapshotPartSchema,
  type Ref,
} from '@openkraken/ipc-contract';

const id = '00000000-0000-4000-8000-000000000001';
const transferId = '00000000-0000-4000-8000-000000000002';
const other = '00000000-0000-4000-8000-000000000003';
const oid = 'a'.repeat(40);
const tag = {
  name: 'refs/tags/v1',
  shortName: 'v1',
  kind: 'tag',
  target: oid,
  objectType: 'tag',
  peeled: 'b'.repeat(40),
  peeledType: 'commit',
  isHead: false,
};
const refs = [
  oid + ':refs/heads/main',
  ...Array.from({ length: 9998 }, (_, i) => 'refs/tags/t' + i),
  { ...tag, unknown: true },
];
const first = { id, transferId, snapshotPart: 'refs', refs };
const snapshot = {
  cursor: id,
  commits: [],
  hasMore: false,
  elapsedMs: 1,
  view: { hiddenRefs: [] },
  status: { entries: [], ahead: 0, behind: 0 },
  repository: {
    id: 'b'.repeat(64),
    path: '/repo',
    gitDir: '/repo',
    commonDir: '/repo',
    isBare: true,
    isShallow: false,
    isSparse: false,
    head: { kind: 'branch', ref: 'refs/heads/main', oid },
    state: 'clean',
  },
};
const last = { id, transferId, snapshotPart: 'complete', snapshot, refCount: refs.length };

test('main returns one validated snapshot for the matching request and opening', () => {
  const transfer = new SnapshotTransfer(id, transferId);
  expect(transfer.receive({ ...first, id: other })).toBeUndefined();
  expect(transfer.receive({ ...first, transferId: other })).toBeUndefined();
  expect(transfer.receive(first)).toBeUndefined();
  expect(transfer.receive({ ...last, transferId: other })).toBeUndefined();
  const result = transfer.receive(last);
  expect(result?.kind).toBe('compactSnapshot');
  if (result?.kind !== 'compactSnapshot') throw Error('Missing snapshot');
  expect(result.snapshot.refs).toEqual([...refs.slice(0, -1), tag]);
  expect(result.snapshot.cursor).toBe(id);
});

test('validated annotated aliases survive the renderer bridge and expand in their original order', () => {
  const source: Ref[] = Array.from({ length: 10000 }, (_, i) => ({
    ...tag,
    kind: 'tag',
    name: 'refs/tags/发布/' + i,
    shortName: '发布/' + i,
  }));
  source[2] = { ...source[2]!, peeledType: 'tree' };
  source[4] = {
    ...source[4]!,
    upstream: { ref: 'refs/heads/main', ahead: 1, behind: 2, gone: false },
  };
  source[6] = { ...source[6]!, target: 'c'.repeat(64), peeled: 'd'.repeat(64), peeledType: 'blob' };
  source[7] = { ...source[6]!, name: source[7]!.name, shortName: source[7]!.shortName };
  expect(encodeAliasedTagRefs(source.slice(0, 9999))).toBeUndefined();
  const rows = encodeAliasedTagRefs(source)!;
  expect(rows.slice(0, 8)).toEqual([
    source[0],
    source[1]!.name,
    source[2],
    source[3],
    source[4],
    source[5],
    source[6],
    source[7]!.name,
  ]);
  const transfer = new SnapshotTransfer(id, transferId);
  const message = { ...first, snapshotPart: 'tagAliases', refs: rows };
  transfer.receive(message);
  const result = transfer.receive(last);
  if (!result) throw Error('Missing snapshot');
  const split = encodeSnapshotBodies(result);
  if (typeof split === 'string') throw Error('Missing commit bodies');
  expect(JSON.parse(split.metadata).snapshot.refs).toStrictEqual(rows);
  const decoded = expandGitServiceResult(decodeSnapshotBodies(split), { freezeCompactRefs: true });
  if (decoded.kind !== 'snapshot') throw Error('Missing decoded snapshot');
  expect(decoded.snapshot.refs).toStrictEqual(source);
  expect(Object.isFrozen(decoded.snapshot.refs[1])).toBe(true);
  expect(expandGitServiceResult(result)).toEqual(decoded);
  expect(JSON.parse(serializeLegacySnapshot(result))).toEqual(decoded);
});

test('tag aliases require a matching opener and share the transfer identity and duplicate checks', () => {
  const partial = {
    ...first,
    snapshotPart: 'tagAliases',
    refs: [tag, ...Array<string>(9999).fill('refs/tags/two')],
  };
  for (const rows of [
    ['refs/tags/two'],
    [tag, 'refs/heads/main'],
    [tag, 'refs/tags/'],
    [{ ...tag, isHead: true }, 'refs/tags/two'],
    [{ ...tag, target: 'bad' }, 'refs/tags/two'],
    [tag, { ...tag, kind: 'other' }, 'refs/tags/two'],
  ]) {
    const transfer = new SnapshotTransfer(id, transferId);
    const message = { ...partial, refs: rows };
    expect(snapshotPartSchema.safeParse(message).success).toBe(false);
    transfer.receive(message);
    expect(transfer.receive(last)).toMatchObject({ kind: 'error', code: 'INVALID_SNAPSHOT' });
  }
  for (const duplicate of [
    [first, partial],
    [partial, first],
  ]) {
    const transfer = new SnapshotTransfer(id, transferId);
    for (const message of duplicate) transfer.receive(message);
    expect(transfer.receive(last)).toMatchObject({ kind: 'error', code: 'INVALID_SNAPSHOT' });
  }
});

test('missing, duplicate, malformed or inconsistent parts fail without publishing a partial snapshot', () => {
  const invalid = { kind: 'error', code: 'INVALID_SNAPSHOT' };
  for (const parts of [
    [last],
    [first, first, last],
    [{ ...first, refs: refs.slice(1) }, last],
    [{ ...first, refs: [tag] }, last],
    [first, { ...last, refCount: refs.length + 1 }],
    [first, { ...last, snapshot: { ...snapshot, commits: [{}] } }],
    [first, { ...last, snapshot: { ...snapshot, refs: [] } }],
  ]) {
    const receiver = new SnapshotTransfer(id, transferId);
    for (const part of parts.slice(0, -1)) expect(receiver.receive(part)).toBeUndefined();
    expect(receiver.receive(parts.at(-1)!)).toMatchObject(invalid);
  }
});

test('a retried request ID can only receive parts from the new opening', () => {
  const retry = new SnapshotTransfer(id, other);
  expect(retry.receive(first)).toBeUndefined();
  expect(retry.receive(last)).toBeUndefined();
  expect(retry.receive({ ...first, transferId: other })).toBeUndefined();
  expect(retry.receive(last)).toBeUndefined();
  expect(retry.receive({ ...last, transferId: other })?.kind).toBe('compactSnapshot');
});

test('only main can add the transfer identity to an open request', () => {
  expect(requestSchema.safeParse({ id, method: 'open', transferId }).success).toBe(false);
  expect(
    serviceRequestSchema.safeParse({ id, method: 'open', transferId, path: '/repo' }).success,
  ).toBe(true);
  expect(
    serviceRequestSchema.safeParse({ id, method: 'open', transferId: 'bad', path: '/repo' })
      .success,
  ).toBe(false);
});

test('packedRefs staged transfer validates strictly, strips unknown richRef fields, and round-trips', () => {
  const source: Ref[] = Array.from({ length: 16000 }, (_, i) => ({
    name: i === 0 ? 'refs/heads/main' : `refs/tags/t-${String(i).padStart(5, '0')}`,
    shortName: i === 0 ? 'main' : `t-${String(i).padStart(5, '0')}`,
    kind: i === 0 ? 'local' : 'tag',
    target: (i % 16).toString(16).repeat(40),
    objectType: 'commit',
    peeledType: '',
    isHead: i === 0,
  }));
  source[5] = { ...tag, kind: 'tag', name: 'refs/tags/annotated-5', shortName: 'annotated-5' };
  const packed = encodePackedSnapshotRefs(source)!;
  const part = {
    id,
    transferId,
    snapshotPart: 'packedRefs' as const,
    packedRefs: packed.packedRefs,
    richRefs: packed.richRefs.map((r) => Object.assign({}, r, { extra: 'strip' })),
    refCount: packed.refCount,
  };
  const complete = { ...last, refCount: source.length };
  const transfer = new SnapshotTransfer(id, transferId);
  expect(transfer.receive({ ...part, transferId: other })).toBeUndefined();
  expect(transfer.receive(part)).toBeUndefined();
  const result = transfer.receive(complete);
  expect(result?.kind).toBe('packedCompactSnapshot');
  if (result?.kind !== 'packedCompactSnapshot') throw new Error('Expected packedCompactSnapshot');
  expect(result.snapshot.richRefs.every((r) => !('extra' in r))).toBe(true);
  expect(expandGitServiceResult(result)).toMatchObject({
    kind: 'snapshot',
    snapshot: { refs: source },
  });
  expect(expandGitServiceResult(JSON.parse(serializeLegacySnapshot(result)))).toMatchObject({
    kind: 'snapshot',
    snapshot: { refs: source },
  });
  const bodies = encodeSnapshotBodies(result);
  const prepared = prepareSnapshotBodies(bodies);
  if (prepared.kind !== 'snapshot') throw new Error('Expected prepared snapshot');
  expect(prepared.expandRefs()).toStrictEqual(source);

  // Rejects refCount mismatch, malformed packedRefs, extra top-level keys, or duplicate parts.
  for (const bad of [
    [part, { ...complete, refCount: source.length - 1 }],
    [
      { ...part, packedRefs: 'refs/tags/no-target', refCount: 1, richRefs: [] },
      { ...complete, refCount: 1 },
    ],
    [{ ...part, extraField: true }, complete],
    [part, part, complete],
    [first, part, complete],
  ]) {
    const receiver = new SnapshotTransfer(id, transferId);
    for (const msg of bad.slice(0, -1)) expect(receiver.receive(msg)).toBeUndefined();
    expect(receiver.receive(bad.at(-1)!)).toMatchObject({
      kind: 'error',
      code: 'INVALID_SNAPSHOT',
    });
  }
});
