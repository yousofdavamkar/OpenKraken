import { graphRefVisibility } from '@openkraken/ipc-contract';
import {
  LfsTransfers,
  type LfsLockPlan,
  type LfsPullPlan,
  type LfsUnlockPlan,
} from './lfs-transfers.js';
import { lfsState } from './lfs.js';
import { LfsSetup, type LfsSetupPlan } from './lfs-setup.js';
import type { ProviderGitTarget, ProviderRemoteAuthorization } from '@openkraken/ipc-contract';
import { createHash } from 'node:crypto';
import { access, lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import type {
  Commit,
  CommitOptions,
  CommitComparisonOptions,
  WorkingFileOptions,
  WorkingComparisonOptions,
  SaveWorkingFile,
  FileHistoryOptions,
  BlameOptions,
  BlameLine,
  CloneOptions,
  PatchOptions,
  DiscardLinesOptions,
  ReferenceOptions,
  RemoteOptions,
  PushSelection,
  PushOptions,
  DeleteRemoteSelection,
  DeleteRemotePlan,
  PullOptions,
  OperationAction,
  StartOperation,
  InteractiveRebase,
  ResetSelection,
  ResolveConflict,
  StashPushOptions,
  StashActionOptions,
  WorktreeAdd,
  WorktreeAction,
  GitFlowInitOptions,
  GitFlowStartOptions,
  GitFlowFinishOptions,
  GraphView,
  Repository,
  Ref,
  Snapshot,
} from '@openkraken/ipc-contract';
import { GitError, runGit, type RunOptions } from './runner.js';
import { rawHistoryStream, StatusParser, type PrebuiltPackedRefs } from './parsers.js';
import { samplePackedRefs, ReferenceReader, type PackedRefSample } from './reference-reader.js';
import { HistoryCache, historyCacheKey, historyMetadataFingerprint } from './history-cache.js';
import { RepositoryPreferences } from './preferences.js';
import { HistoryCursor } from './history.js';
import { Remotes, transportError } from './remotes.js';
import { predictMerge } from './merge-prediction.js';
import { commitFiles } from './commit-files.js';
import { commitSignature } from './commit-signature.js';
import { blame } from './blame.js';
import { fileHistory } from './file-history.js';
import { trackedFiles } from './tracked-files.js';
import { commitComparison } from './file-comparison.js';
import { WorkingTree } from './working-tree.js';
import { Worktrees, type WorktreePrunePlan } from './worktrees.js';
import { GitFlow, type GitFlowFinishPlan } from './gitflow.js';
import { Submodules } from './submodules.js';
import { SubmoduleUpdates, type SubmoduleUpdatePlan } from './submodule-updates.js';
import { SubmoduleSync, type SubmoduleSyncPlan } from './submodule-sync.js';
import {
  SubmoduleAdd,
  SubmoduleRemove,
  type SubmoduleAddPlan,
  type SubmoduleRemovePlan,
} from './submodule-lifecycle.js';
import type { GitEditor } from './editor-document.js';
import { RepositoryQueue } from './queue.js';

const FIRST_PAGE_SIZE = 2000;

function countNewlineBytes(buf: Buffer) {
  let count = 0;
  let pos = 0;
  const len = buf.length;
  const alignedStart = Math.min(len, (4 - (buf.byteOffset & 3)) & 3);
  while (pos < alignedStart) {
    if (buf[pos++] === 10) count++;
  }
  const wordCount = (len - pos) >>> 2;
  if (wordCount > 0) {
    const u32 = new Uint32Array(buf.buffer, buf.byteOffset + pos, wordCount);
    for (let i = 0; i < wordCount; i++) {
      let x = u32[i]! ^ 0x0a0a0a0a;
      x = (x - 0x01010101) & ~x & 0x80808080;
      if (x) count += Math.imul(x >>> 7, 0x01010101) >>> 24;
    }
    pos += wordCount << 2;
  }
  while (pos < len) {
    if (buf[pos++] === 10) count++;
  }
  return count;
}
function isValidOidLines(buf: Buffer) {
  const len = buf.length;
  if (!len) return true;
  if (buf[len - 1] !== 10) return false;
  const stride = len >= 41 && buf[40] === 10 ? 41 : len >= 65 && buf[64] === 10 ? 65 : 0;
  if (stride && len % stride === 0) {
    let aligned = true;
    for (let i = stride - 1; i < len; i += stride) {
      if (buf[i] !== 10) {
        aligned = false;
        break;
      }
    }
    if (
      aligned &&
      countNewlineBytes(buf) === len / stride &&
      !/[^0-9a-f\n]/.test(buf.toString('latin1'))
    )
      return true;
  }
  for (let pos = 0; pos < len;) {
    const nl = buf.indexOf(10, pos);
    const oidLen = nl - pos;
    if (oidLen !== 40 && oidLen !== 64) return false;
    for (let k = pos; k < nl; k++) {
      const c = buf[k]!;
      if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return false;
    }
    pos = nl + 1;
  }
  return true;
}

async function exists(path: string) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}
function addVisibleHead(
  starts: Set<string>,
  head: Repository['head'],
  view: GraphView,
  isVisible: (name: string) => boolean,
) {
  if (head.oid && !view.soloRef && (head.kind === 'detached' || isVisible(head.ref)))
    starts.add(head.oid);
}

async function captureEmptyLooseRefsStamp(commonDir: string): Promise<string | undefined> {
  try {
    if (await exists(join(commonDir, 'reftable'))) return undefined;
    const packedInfo = await stat(join(commonDir, 'packed-refs'), { bigint: true });
    if (!packedInfo.isFile()) return undefined;
    const refsDir = join(commonDir, 'refs');
    const stamps: string[] = [
      `${packedInfo.dev}/${packedInfo.ino}/${packedInfo.size}/${packedInfo.mtimeNs}/${packedInfo.ctimeNs}`,
    ];
    let dirCount = 0;
    const walk = async (dir: string, rel: string, depth: number): Promise<boolean> => {
      if (depth > 4 || ++dirCount > 16) return false;
      const info = await lstat(dir, { bigint: true });
      if (!info.isDirectory()) return false;
      stamps.push(`${rel}:${info.dev}/${info.ino}/${info.mtimeNs}/${info.ctimeNs}`);
      const entries = await readdir(dir, { withFileTypes: true });
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        if (!entry.isDirectory()) return false;
        if (
          !(await walk(join(dir, entry.name), rel ? `${rel}/${entry.name}` : entry.name, depth + 1))
        )
          return false;
      }
      return true;
    };
    if (!(await walk(refsDir, '', 0))) return undefined;
    return stamps.join('|');
  } catch {
    return undefined;
  }
}

function hasNoBranchMerge(configNullList: string): boolean {
  let pos = 0;
  const len = configNullList.length;
  while (pos < len) {
    const nul = configNullList.indexOf('\0', pos);
    const end = nul < 0 ? len : nul;
    const nl = configNullList.indexOf('\n', pos);
    const keyEnd = nl >= 0 && nl < end ? nl : end;
    if (
      keyEnd - pos >= 13 &&
      configNullList.startsWith('branch.', pos) &&
      configNullList.endsWith('.merge', keyEnd)
    )
      return false;
    if (nul < 0) break;
    pos = nul + 1;
  }
  return true;
}

function parseSparseCheckoutFromConfig(configNullList: string): boolean | undefined {
  let result: boolean | undefined = false;
  let pos = 0;
  const len = configNullList.length;
  while (pos < len) {
    const nul = configNullList.indexOf('\0', pos);
    const end = nul < 0 ? len : nul;
    const nl = configNullList.indexOf('\n', pos);
    const keyEnd = nl >= 0 && nl < end ? nl : end;
    if (keyEnd - pos === 19 && configNullList.startsWith('core.sparsecheckout', pos)) {
      if (nl < 0 || nl >= end) {
        result = true;
      } else {
        const val = configNullList.slice(nl + 1, end).toLowerCase();
        if (val === 'true' || val === 'yes' || val === 'on' || val === '1') result = true;
        else if (val === 'false' || val === 'no' || val === 'off' || val === '0' || val === '')
          result = false;
        else return undefined;
      }
    }
    if (nul < 0) break;
    pos = nul + 1;
  }
  return result;
}

class OidDedup {
  private buckets?: Int32Array;
  private mask = 0;
  private set?: Set<string>;
  private count = 0;
  private maxTable = 0;
  constructor(
    expected: number,
    private readonly ordered: string[],
  ) {
    if (expected >= 4096 && expected <= 131072) {
      let cap = 8192;
      while (cap < expected * 2) cap <<= 1;
      this.buckets = new Int32Array(cap);
      this.mask = cap - 1;
      this.maxTable = (cap * 3) >> 2;
    } else {
      this.set = new Set<string>();
    }
  }
  private hash(oid: string): number {
    if (oid.length < 5) return -1;
    const c0 = oid.charCodeAt(0);
    const c1 = oid.charCodeAt(1);
    const c2 = oid.charCodeAt(2);
    const c3 = oid.charCodeAt(3);
    const c4 = oid.charCodeAt(4);
    const n0 = c0 <= 57 ? c0 - 48 : c0 - 87;
    const n1 = c1 <= 57 ? c1 - 48 : c1 - 87;
    const n2 = c2 <= 57 ? c2 - 48 : c2 - 87;
    const n3 = c3 <= 57 ? c3 - 48 : c3 - 87;
    const n4 = c4 <= 57 ? c4 - 48 : c4 - 87;
    if ((n0 | n1 | n2 | n3 | n4) < 0 || n0 > 15 || n1 > 15 || n2 > 15 || n3 > 15 || n4 > 15)
      return -1;
    return ((n0 << 16) | (n1 << 12) | (n2 << 8) | (n3 << 4) | n4) & this.mask;
  }
  private migrateToSet() {
    const set = new Set<string>(this.ordered);
    this.buckets = undefined;
    this.set = set;
  }
  add(oid: string): boolean {
    if (this.set) {
      if (this.set.has(oid)) return false;
      this.set.add(oid);
      this.ordered.push(oid);
      return true;
    }
    const buckets = this.buckets!;
    let h = this.hash(oid);
    if (h < 0 || this.count >= this.maxTable) {
      this.migrateToSet();
      if (this.set!.has(oid)) return false;
      this.set!.add(oid);
      this.ordered.push(oid);
      return true;
    }
    const mask = this.mask;
    const ordered = this.ordered;
    while (true) {
      const idx = buckets[h]!;
      if (idx === 0) {
        ordered.push(oid);
        buckets[h] = ordered.length;
        this.count++;
        return true;
      }
      if (ordered[idx - 1] === oid) return false;
      h = (h + 1) & mask;
    }
  }
  has(oid: string): boolean {
    if (this.set) return this.set.has(oid);
    const buckets = this.buckets!;
    let h = this.hash(oid);
    if (h < 0) return false;
    const mask = this.mask;
    const ordered = this.ordered;
    while (true) {
      const idx = buckets[h]!;
      if (idx === 0) return false;
      if (ordered[idx - 1] === oid) return true;
      h = (h + 1) & mask;
    }
  }
}

interface PreparedHistoryRoots {
  refs: Snapshot['refs'];
  starts: OidDedup;
  ordered: string[];
  replacements: Ref[];
  hasStash: boolean;
  pinnedOid: string | undefined;
  unproved: string[];
  usedProofCursor: boolean;
}

function collectHistoryRoots(
  refs: Snapshot['refs'],
  view: GraphView,
  headOid: string | undefined,
  packedBuffer?: Buffer,
  packedText?: { text: string; ascii: boolean },
): PreparedHistoryRoots {
  const isVisible = graphRefVisibility(view);
  const unfiltered = !view.soloRef && view.hiddenRefs.length === 0;
  const pinnedRef = view.pinnedRef;
  const proofCursor =
    packedBuffer && headOid ? new PackedRefProofCursor(packedBuffer, packedText) : undefined;
  const unproved: string[] = [];
  const ordered: string[] = [];
  const starts = new OidDedup(refs.length, ordered);
  const replacements: Ref[] = [];
  let hasStash = false;
  let pinnedOid: string | undefined;
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i]!;
    if (ref.name.charCodeAt(5) === 114 && ref.name.startsWith('refs/replace/'))
      replacements.push(ref);
    if (!unfiltered && !isVisible(ref.name)) continue;
    if (ref.kind === 'stash') {
      hasStash = true;
      continue;
    }
    // Filter non-commit tags. Explicit OIDs on stdin avoid ref/option ambiguity.
    if (ref.objectType !== 'commit' && ref.peeledType !== 'commit') continue;
    const oid = ref.peeled ?? ref.target;
    if (starts.add(oid)) {
      if (proofCursor && oid !== headOid && !proofCursor.matches(ref.name, oid)) {
        unproved.push(oid);
      }
    }
    if (pinnedRef !== undefined && ref.name === pinnedRef) pinnedOid = oid;
  }
  return {
    refs,
    starts,
    ordered,
    replacements,
    hasStash,
    pinnedOid,
    unproved,
    usedProofCursor: !!proofCursor,
  };
}

function finalizeHistoryRoots(
  collected: PreparedHistoryRoots,
  repository: Repository,
  view: GraphView,
  worktrees: Snapshot['worktrees'],
  needsProofCursor: boolean,
) {
  const isVisible = graphRefVisibility(view);
  const unfiltered = !view.soloRef && view.hiddenRefs.length === 0;
  const head = repository.head;
  const headOid = head.oid;
  let worktreeAddedRoot = false;
  const addStart = (oid: string, checkProof = false, fromWorktree = false) => {
    if (collected.starts.add(oid)) {
      if (checkProof && oid !== headOid) collected.unproved.push(oid);
      if (fromWorktree && oid !== headOid) worktreeAddedRoot = true;
    }
  };
  if (headOid && !view.soloRef && (head.kind === 'detached' || unfiltered || isVisible(head.ref)))
    addStart(headOid);
  for (const worktree of worktrees?.entries ?? []) {
    if (worktree.current || !worktree.head) continue;
    const visible = worktree.branch ? isVisible(worktree.branch) : !view.soloRef;
    if (visible) addStart(worktree.head, needsProofCursor, true);
  }
  return worktreeAddedRoot;
}

function scanRefsForHeadProof(
  refs: Snapshot['refs'],
  repository: Repository,
  view: GraphView,
  worktrees: Snapshot['worktrees'],
) {
  const isVisible = graphRefVisibility(view);
  const unfiltered = !view.soloRef && view.hiddenRefs.length === 0;
  const pinnedRef = view.pinnedRef;
  const head = repository.head;
  const headOid = head.oid;
  let hasReplace = false;
  let hasStash = false;
  let hasHead = Boolean(
    headOid && !view.soloRef && (head.kind === 'detached' || unfiltered || isVisible(head.ref)),
  );
  let hasOtherRoot = false;
  let pinnedOid: string | undefined;
  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i]!;
    if (ref.name.charCodeAt(5) === 114 && ref.name.startsWith('refs/replace/')) {
      hasReplace = true;
      break;
    }
    if (!unfiltered && !isVisible(ref.name)) continue;
    if (ref.kind === 'stash') {
      hasStash = true;
      break;
    }
    if (ref.objectType !== 'commit' && ref.peeledType !== 'commit') continue;
    const oid = ref.peeled ?? ref.target;
    if (oid === headOid) hasHead = true;
    else hasOtherRoot = true;
    if (pinnedRef !== undefined && ref.name === pinnedRef) pinnedOid = oid;
  }
  let worktreeAddedRoot = false;
  if (!hasReplace && !hasStash) {
    for (const worktree of worktrees?.entries ?? []) {
      if (worktree.current || !worktree.head) continue;
      const visible = worktree.branch ? isVisible(worktree.branch) : !view.soloRef;
      if (visible && worktree.head !== headOid) {
        worktreeAddedRoot = true;
        break;
      }
    }
  }
  return { hasReplace, hasStash, hasHead, hasOtherRoot, worktreeAddedRoot, pinnedOid };
}

function compareBufferToRefName(buf: Buffer, start: number, end: number, name: string) {
  const bufLen = end - start;
  const nameLen = name.length;
  const minLen = bufLen < nameLen ? bufLen : nameLen;
  for (let i = 0; i < minLen; i++) {
    const b = buf[start + i]!;
    const c = name.charCodeAt(i);
    if (b >= 128 || c >= 128)
      return Buffer.compare(buf.subarray(start, end), Buffer.from(name, 'utf8'));
    if (b !== c) return b - c;
  }
  if (bufLen === nameLen) return 0;
  if (nameLen > minLen && name.charCodeAt(minLen) >= 128)
    return Buffer.compare(buf.subarray(start, end), Buffer.from(name, 'utf8'));
  return bufLen - nameLen;
}

function equalsAsciiSlice(buf: Buffer, start: number, end: number, value: string) {
  const len = value.length;
  if (end - start !== len) return false;
  for (let i = 0; i < len; i++) if (buf[start + i] !== value.charCodeAt(i)) return false;
  return true;
}

function isAsciiBuffer(buf: Buffer) {
  let pos = 0;
  const len = buf.length;
  const alignedStart = Math.min(len, (4 - (buf.byteOffset & 3)) & 3);
  while (pos < alignedStart) {
    if (buf[pos++]! >= 128) return false;
  }
  const wordCount = (len - pos) >>> 2;
  if (wordCount > 0) {
    const u32 = new Uint32Array(buf.buffer, buf.byteOffset + pos, wordCount);
    for (let i = 0; i < wordCount; i++) {
      if ((u32[i]! & 0x80808080) !== 0) return false;
    }
    pos += wordCount << 2;
  }
  while (pos < len) {
    if (buf[pos++]! >= 128) return false;
  }
  return true;
}

/** Shared lockstep reader over packed-refs so extraction and verification match byte-for-byte. */
export class PackedRefProofCursor {
  private pos = 0;
  private len: number;
  readonly text: string;
  readonly ascii: boolean;
  private parsed = false;
  nameStart = 0;
  nameEnd = 0;
  oidStart = 0;
  oidEnd = 0;
  done = false;
  constructor(
    private buf: Buffer,
    cached?: { text: string; ascii: boolean },
  ) {
    this.len = buf.length;
    this.ascii = cached ? cached.ascii : isAsciiBuffer(buf);
    this.text = cached ? cached.text : buf.toString('latin1');
    // Skip leading header comment lines (e.g. "# pack-refs with: ...").
    while (this.pos < this.len && this.buf[this.pos] === 35) {
      const nl = this.text.indexOf('\n', this.pos);
      this.pos = nl < 0 ? this.len : nl + 1;
    }
    if (this.pos >= this.len) this.done = true;
  }
  ensureParsed() {
    if (!this.parsed && !this.done) this.advance();
  }
  advance() {
    const buf = this.buf;
    const text = this.text;
    const len = this.len;
    let pos = this.pos;
    this.parsed = true;
    while (pos < len) {
      let nl = text.indexOf('\n', pos);
      if (nl < 0) nl = len;
      const first = buf[pos];
      if (first === 35 || first === 94 || nl - pos <= 46) {
        pos = nl + 1;
        continue;
      }
      const sp =
        buf[pos + 40] === 32 ? pos + 40 : nl - pos > 70 && buf[pos + 64] === 32 ? pos + 64 : -1;
      if (sp < 0) {
        pos = nl + 1;
        continue;
      }
      const ns = sp + 1;
      const nameLen = nl - ns;
      if (
        nameLen <= 5 ||
        buf[ns] !== 114 ||
        buf[ns + 1] !== 101 ||
        buf[ns + 2] !== 102 ||
        buf[ns + 3] !== 115 ||
        buf[ns + 4] !== 47
      ) {
        pos = nl + 1;
        continue;
      }
      // Exclude stash and replace namespaces so reachability matches prepareHistory.
      const c5 = buf[ns + 5];
      if (
        (c5 === 115 && nameLen === 10 && text.startsWith('refs/stash', ns)) ||
        (c5 === 114 && nameLen > 13 && text.startsWith('refs/replace/', ns))
      ) {
        pos = nl + 1;
        continue;
      }
      if (nl + 1 < len && buf[nl + 1] === 94) {
        let nextNl = text.indexOf('\n', nl + 1);
        if (nextNl < 0) nextNl = len;
        const peelStart = nl + 2;
        const peelLen = nextNl - peelStart;
        if (peelLen === 40 || peelLen === 64) {
          this.nameStart = ns;
          this.nameEnd = nl;
          this.oidStart = peelStart;
          this.oidEnd = nextNl;
          this.pos = nextNl + 1;
          return;
        }
        pos = nextNl + 1;
        continue;
      }
      this.nameStart = ns;
      this.nameEnd = nl;
      this.oidStart = pos;
      this.oidEnd = sp;
      this.pos = nl + 1;
      return;
    }
    this.pos = len;
    this.done = true;
  }
  matches(name: string, oid: string) {
    if (this.done) return false;
    // Fast path for pure-ASCII unpeeled packed-ref lines in exact lockstep order.
    if (!this.parsed && this.ascii) {
      const pos = this.pos;
      const oidLen = oid.length;
      const nameLen = name.length;
      const lineEnd = pos + oidLen + 1 + nameLen;
      const c5 = name.charCodeAt(5);
      if (
        (oidLen === 40 || oidLen === 64) &&
        nameLen > 5 &&
        lineEnd <= this.len &&
        this.buf[pos + oidLen] === 32 &&
        (lineEnd === this.len || this.buf[lineEnd] === 10) &&
        (lineEnd + 1 >= this.len || this.buf[lineEnd + 1] !== 94) &&
        name.startsWith('refs/') &&
        !(c5 === 115 && nameLen === 10 && name === 'refs/stash') &&
        !(c5 === 114 && nameLen > 13 && name.startsWith('refs/replace/')) &&
        this.text.startsWith(oid, pos) &&
        this.text.startsWith(name, pos + oidLen + 1)
      ) {
        this.pos = lineEnd < this.len ? lineEnd + 1 : this.len;
        if (this.pos >= this.len) this.done = true;
        return true;
      }
    }
    this.ensureParsed();
    while (!this.done) {
      const cmp = compareBufferToRefName(this.buf, this.nameStart, this.nameEnd, name);
      if (cmp < 0) {
        this.advance();
        continue;
      }
      if (cmp > 0) return false;
      const ok = equalsAsciiSlice(this.buf, this.oidStart, this.oidEnd, oid);
      this.parsed = false;
      if (this.pos >= this.len) this.done = true;
      return ok;
    }
    return false;
  }
}

export function extractPackedProofInput(
  packedBuffer: Buffer,
  headOid: string,
  cached?: { text: string; ascii: boolean },
): Buffer | undefined {
  const cursor = new PackedRefProofCursor(packedBuffer, cached);
  cursor.ensureParsed();
  if (cursor.done) return undefined;
  const out = Buffer.allocUnsafe(headOid.length + 2 + packedBuffer.length);
  let outPos = out.write('^' + headOid + '\n', 0, 'latin1');
  let count = 0;
  while (!cursor.done) {
    for (let i = cursor.oidStart; i < cursor.oidEnd; i++) out[outPos++] = packedBuffer[i]!;
    out[outPos++] = 10;
    count++;
    cursor.advance();
  }
  return count > 0 ? out.subarray(0, outPos) : undefined;
}

type SnapshotObserver = {
  status: (chunk: Buffer) => void;
  refs?: (refs: Snapshot['refs']) => void;
  prepareRefs?: (refs: Snapshot['refs'], prebuilt?: PrebuiltPackedRefs) => void;
  preparePartition?: (index: number, count: number, refs: readonly Ref[]) => void;
};

export class RepositoryService {
  private repositories = new Map<string, Repository>();
  private queues = new Map<string, RepositoryQueue>();
  private histories = new Map<string, HistoryCursor>();
  private snapshotQueue = new RepositoryQueue(1);
  private lfsPullPlans = new Map<string, LfsPullPlan>();
  private lfsLockPlans = new Map<string, LfsLockPlan>();
  private lfsUnlockPlans = new Map<string, LfsUnlockPlan>();
  private lfsSetupPlans = new Map<string, LfsSetupPlan>();
  private submoduleUpdates = new Map<string, SubmoduleUpdatePlan>();
  private submoduleSyncPlans = new Map<string, SubmoduleSyncPlan>();
  private submoduleAddPlans = new Map<string, SubmoduleAddPlan>();
  private submoduleRemovePlans = new Map<string, SubmoduleRemovePlan>();
  private worktreePrunes = new Map<string, WorktreePrunePlan>();
  private gitFlowPlans = new Map<string, GitFlowFinishPlan>();
  private processPool = new RepositoryQueue(Math.min(12, Math.max(6, availableParallelism())));
  private preferences: RepositoryPreferences;
  private referenceReader: ReferenceReader;
  private dataDir?: string;
  private editorHelper?: string;
  private gitVersion?: string;
  private cache?: HistoryCache;
  private pendingCache?: Promise<void>;
  private cacheToken = 0;
  private recentConfig?: { repoId: string; output: string; noBranchMerge: boolean; at: number };
  private pendingOpenPreload?: {
    repoId: string;
    stop: AbortController;
    probeStop: AbortController;
    timer: ReturnType<typeof setTimeout>;
    ready: Promise<{
      view: GraphView;
      liveHint: { preferLive: boolean; cacheAbsent: boolean };
      hasGrafts: boolean;
      packedRefs: PackedRefSample;
      beforeEmptyLooseStampPromise?: Promise<string | undefined>;
      prefetch?: Promise<HistoryCursor | undefined>;
      speculativeHead: boolean;
      tagSamplePromise?: Promise<ReadonlyMap<string, Ref> | undefined>;
      allRefsProofPromise?: Promise<boolean>;
    }>;
    getPrefetch: () => Promise<HistoryCursor | undefined> | undefined;
    getAllRefsProof: () => Promise<boolean> | undefined;
  };
  private async discardOpenPreload() {
    const preload = this.pendingOpenPreload;
    if (!preload) return;
    this.pendingOpenPreload = undefined;
    clearTimeout(preload.timer);
    preload.stop.abort();
    preload.probeStop.abort();
    const cursor = await preload.getPrefetch()?.catch(() => undefined);
    await cursor?.close();
    await Promise.allSettled([preload.ready, preload.getAllRefsProof()]);
  }
  private takeOpenPreload(repoId: string) {
    const preload = this.pendingOpenPreload;
    if (!preload || preload.repoId !== repoId) return undefined;
    this.pendingOpenPreload = undefined;
    clearTimeout(preload.timer);
    return preload;
  }
  constructor(
    private git: string,
    options: {
      dataDir?: string;
      editorHelper?: string;
      gitVersion?: string;
      pagingSupported?: boolean;
    } = {},
  ) {
    this.preferences = new RepositoryPreferences(options.dataDir);
    this.dataDir = options.dataDir;
    this.editorHelper = options.editorHelper;
    this.gitVersion = options.gitVersion;
    this.referenceReader = new ReferenceReader((args, runOptions) => this.run(args, runOptions), {
      pagingSupported: options.pagingSupported,
    });
  }
  private run(args: string[], options: RunOptions) {
    return this.processPool.run(
      options.readOnly === false,
      () => runGit(this.git, args, options),
      options.signal,
    );
  }
  private queue(key: string) {
    let q = this.queues.get(key);
    if (!q) {
      q = new RepositoryQueue();
      this.queues.set(key, q);
    }
    return q;
  }
  private async text(
    cwd: string,
    args: string[],
    signal?: AbortSignal,
    allowedExitCodes?: number[],
  ) {
    const result = await this.run(args, { cwd, signal, allowedExitCodes });
    // POSIX permits a carriage return as the last byte of a repository path.
    return result.stdout
      .toString('utf8')
      .replace(process.platform === 'win32' ? /\r?\n$/ : /\n$/, '');
  }
  async clone(
    input: string,
    options: CloneOptions,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderGitTarget,
  ) {
    const path = await realpath(input);
    return this.queue(path).run(
      true,
      async () => {
        if ((await readdir(path)).length)
          throw new GitError(
            'CLONE_DESTINATION_NOT_EMPTY',
            'Choose an empty folder for this clone',
          );
        const manager = new Remotes(
          (args, settings) => this.run(args, { ...settings, cwd: path }),
          onProgress,
          authentication,
        );
        await manager.clone(options, signal, provider);
        return this.open(path, signal);
      },
      signal,
    );
  }
  async open(
    input: string,
    signal?: AbortSignal,
    options?: { preloadSnapshot?: boolean; skipConfigList?: boolean },
  ): Promise<Repository> {
    if (this.pendingOpenPreload) void this.discardOpenPreload();
    const cwd = await realpath(input);
    const revParsePromise = this.text(
      cwd,
      [
        'rev-parse',
        '--path-format=absolute',
        '--absolute-git-dir',
        '--git-common-dir',
        '--is-bare-repository',
        '--is-shallow-repository',
        '--verify',
        '--quiet',
        'HEAD',
      ],
      signal,
      [0, 1],
    );
    const headRefPromise = this.text(cwd, ['symbolic-ref', '-q', 'HEAD'], signal, [0, 1]);
    const configListPromise = options?.skipConfigList
      ? undefined
      : this.text(cwd, ['config', '--null', '--list'], signal, [0, 1]);
    const sparsePromise = options?.skipConfigList
      ? this.text(cwd, ['config', '--bool', '--get', 'core.sparseCheckout'], signal, [0, 1])
      : undefined;
    const stateMarkers: [string, Repository['state']][] = [
      ['rebase-merge/interactive', 'rebasing-interactive'],
      ['rebase-merge', 'rebasing'],
      ['rebase-apply/applying', 'applying-mailbox'],
      ['rebase-apply', 'rebasing'],
      ['MERGE_HEAD', 'merging'],
      ['CHERRY_PICK_HEAD', 'cherry-picking'],
      ['REVERT_HEAD', 'reverting'],
      ['BISECT_LOG', 'bisecting'],
    ];
    let startedPreload: typeof this.pendingOpenPreload | undefined;
    const revDetailsPromise = revParsePromise.then(async (description) => {
      const metadata = description.split(process.platform === 'win32' ? /\r?\n/ : '\n');
      // An unborn HEAD leaves the two paths and booleans intact, without a trailing object ID.
      const headOid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(metadata.at(-1) ?? '')
        ? metadata.pop()!
        : '';
      let [gitDir, commonDir] = metadata;
      const [bare, shallow] = metadata.slice(-2);
      // rev-parse separates values with newlines even when a path contains one.
      // Keep the common fast path, but read paths individually when ambiguous.
      if (metadata.length > 4)
        [gitDir, commonDir] = await Promise.all([
          this.text(cwd, ['rev-parse', '--path-format=absolute', '--absolute-git-dir'], signal),
          this.text(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'], signal),
        ]);
      if (
        !gitDir ||
        !commonDir ||
        metadata.length < 4 ||
        !['true', 'false'].includes(bare!) ||
        !['true', 'false'].includes(shallow!)
      )
        throw new GitError('INVALID_REPOSITORY', 'Cannot read repository metadata');
      const [canonicalGitDir, canonicalCommonDir, path, ...present] = await Promise.all([
        realpath(gitDir),
        commonDir === gitDir ? Promise.resolve('') : realpath(commonDir),
        bare === 'true'
          ? Promise.resolve('')
          : this.text(cwd, ['rev-parse', '--show-toplevel'], signal).then((top) => realpath(top)),
        ...stateMarkers.map(([marker]) => exists(join(gitDir, marker))),
      ]);
      const resolvedCommonDir = commonDir === gitDir ? canonicalGitDir : canonicalCommonDir;
      const resolvedPath = bare === 'true' ? canonicalGitDir : path;
      const repoId = createHash('sha256').update(resolvedPath).digest('hex');
      if (options?.preloadSnapshot && !signal?.aborted) {
        const preloadStop = new AbortController();
        const preloadProbeStop = new AbortController();
        const preloadSignal = preloadStop.signal;
        const isShallow = shallow === 'true';
        let prefetch: Promise<HistoryCursor | undefined> | undefined;
        let speculativeHead = false;
        let beforeEmptyLooseStampPromise: Promise<string | undefined> | undefined;
        let tagSamplePromise: Promise<ReadonlyMap<string, Ref> | undefined> | undefined;
        let allRefsProofPromise: Promise<boolean> | undefined;
        const ready = (async () => {
          const [view, liveHint, hasGrafts] = await Promise.all([
            this.preferences.load(repoId),
            this.preferLiveHistoryPath(resolvedCommonDir, canonicalGitDir, repoId, headRefPromise),
            exists(join(resolvedCommonDir, 'info/grafts')),
          ]);
          const maxDirectPartitions =
            liveHint.preferLive && !hasGrafts
              ? Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2) - 3))
              : Math.min(5, Math.max(4, Math.floor(availableParallelism() / 2)));
          const canSpeculate =
            liveHint.preferLive &&
            !hasGrafts &&
            !isShallow &&
            !!headOid &&
            !view.soloRef &&
            view.hiddenRefs.length === 0 &&
            process.env.GIT_REPLACE_REF_BASE === undefined &&
            process.env.GIT_SHALLOW_FILE === undefined &&
            process.env.GIT_GRAFT_FILE === undefined;
          const packedRefs = await samplePackedRefs(
            resolvedCommonDir,
            maxDirectPartitions,
            canSpeculate
              ? (prefixSample) => {
                  if (
                    !preloadSignal.aborted &&
                    !preloadProbeStop.signal.aborted &&
                    !prefixSample.repeatedTargets &&
                    (prefixSample.estimatedRows ?? 0) >= 12000
                  ) {
                    beforeEmptyLooseStampPromise = captureEmptyLooseRefsStamp(resolvedCommonDir);
                    speculativeHead = true;
                    prefetch = Promise.resolve(
                      new HistoryCursor(
                        this.git,
                        resolvedPath,
                        [headOid],
                        [],
                        undefined,
                        FIRST_PAGE_SIZE,
                      ),
                    );
                    allRefsProofPromise = beforeEmptyLooseStampPromise.then((stamp) =>
                      stamp !== undefined && !preloadSignal.aborted
                        ? this.runAllRefsHeadProof(resolvedPath, headOid, preloadSignal)
                        : false,
                    );
                  }
                }
              : undefined,
          );
          if (
            !preloadSignal.aborted &&
            !packedRefs.repeatedTargets &&
            packedRefs.annotationNames?.length &&
            process.env.GIT_REPLACE_REF_BASE === undefined
          ) {
            tagSamplePromise = this.referenceReader.preloadTagSample(
              resolvedPath,
              preloadSignal,
              packedRefs.annotationNames,
            );
          }
          return {
            view,
            liveHint,
            hasGrafts,
            packedRefs,
            beforeEmptyLooseStampPromise,
            prefetch,
            speculativeHead,
            tagSamplePromise,
            allRefsProofPromise,
          };
        })();
        ready.catch(() => {});
        const timer = setTimeout(() => {
          if (this.pendingOpenPreload === startedPreload) void this.discardOpenPreload();
        }, 500);
        timer.unref();
        startedPreload = {
          repoId,
          stop: preloadStop,
          probeStop: preloadProbeStop,
          timer,
          ready,
          getPrefetch: () => prefetch,
          getAllRefsProof: () => allRefsProofPromise,
        };
      }
      return {
        repoId,
        resolvedPath,
        canonicalGitDir,
        resolvedCommonDir,
        bare,
        shallow,
        headOid,
        present,
      };
    });
    let details: Awaited<typeof revDetailsPromise>;
    let headRef: string;
    let configList: string;
    let directSparse: string | undefined;
    try {
      [details, headRef, configList, directSparse] = await Promise.all([
        revDetailsPromise,
        headRefPromise,
        configListPromise ?? Promise.resolve(''),
        sparsePromise ?? Promise.resolve(undefined),
      ]);
    } catch (error) {
      if (startedPreload) {
        clearTimeout(startedPreload.timer);
        startedPreload.stop.abort();
        startedPreload.probeStop.abort();
        await startedPreload.getPrefetch()?.then(
          (cursor) => cursor?.close(),
          () => {},
        );
        await startedPreload.ready.catch(() => undefined);
      }
      throw error;
    }
    const {
      repoId,
      resolvedPath,
      canonicalGitDir,
      resolvedCommonDir,
      bare,
      shallow,
      headOid,
      present,
    } = details;
    const parsedSparse =
      directSparse !== undefined ? undefined : parseSparseCheckoutFromConfig(configList);
    let sparse: string;
    try {
      sparse =
        directSparse !== undefined
          ? directSparse
          : parsedSparse !== undefined
            ? parsedSparse
              ? 'true'
              : 'false'
            : await this.text(
                cwd,
                ['config', '--bool', '--get', 'core.sparseCheckout'],
                signal,
                [0, 1],
              );
    } catch (error) {
      if (startedPreload) {
        clearTimeout(startedPreload.timer);
        startedPreload.stop.abort();
        startedPreload.probeStop.abort();
        await startedPreload.getPrefetch()?.then(
          (cursor) => cursor?.close(),
          () => {},
        );
        await startedPreload.ready.catch(() => undefined);
      }
      throw error;
    }
    let state: Repository['state'] = 'clean';
    for (let i = 0; i < stateMarkers.length; i++)
      if (present[i]) {
        state = stateMarkers[i]![1];
        break;
      }
    if (!headRef && !headOid) {
      if (startedPreload) {
        clearTimeout(startedPreload.timer);
        startedPreload.stop.abort();
        startedPreload.probeStop.abort();
        await startedPreload.getPrefetch()?.then(
          (cursor) => cursor?.close(),
          () => {},
        );
        await startedPreload.ready.catch(() => undefined);
      }
      throw new GitError('INVALID_HEAD', 'Repository HEAD cannot be resolved');
    }
    const repository: Repository = {
      id: repoId,
      path: resolvedPath,
      gitDir: canonicalGitDir,
      commonDir: resolvedCommonDir,
      isBare: bare === 'true',
      isShallow: shallow === 'true',
      isSparse: sparse === 'true',
      head: headRef
        ? { kind: 'branch', ref: headRef, ...(headOid ? { oid: headOid } : {}) }
        : { kind: 'detached', oid: headOid },
      state,
    };
    this.repositories.set(repository.id, repository);
    if (configList.length) {
      this.recentConfig = {
        repoId: repository.id,
        output: configList,
        noBranchMerge: hasNoBranchMerge(configList),
        at: performance.now(),
      };
    }
    if (startedPreload) this.pendingOpenPreload = startedPreload;
    return repository;
  }
  async init(path: string, branch = 'main', signal?: AbortSignal) {
    const canonical = await realpath(path);
    await this.queue(canonical).run(
      true,
      async () => {
        if ((await exists(join(canonical, '.git'))) || (await exists(join(canonical, 'HEAD'))))
          throw new GitError(
            'ALREADY_EXISTS',
            'The selected folder already contains repository metadata',
          );
        await this.run(['check-ref-format', '--branch', branch], {
          cwd: canonical,
          signal,
        });
        await this.run(['init', `--initial-branch=${branch}`, '--', canonical], {
          cwd: canonical,
          signal,
          readOnly: false,
        });
      },
      signal,
    );
    return this.open(canonical, signal);
  }
  async discover(path: string, signal?: AbortSignal, depth = 2) {
    const found = new Set<string>();
    let visited = 0;
    const walk = async (folder: string, remaining: number): Promise<void> => {
      if (signal?.aborted) throw new GitError('CANCELLED', 'Operation cancelled');
      if (++visited > 5000)
        throw new GitError('DISCOVERY_LIMIT', 'Folder scan exceeded 5,000 directories');
      const hasGit = await exists(join(folder, '.git'));
      const isBare =
        !hasGit && (await exists(join(folder, 'HEAD'))) && (await exists(join(folder, 'objects')));
      if (hasGit || isBare) {
        try {
          found.add((await this.open(folder, signal)).path);
        } catch (error) {
          if (signal?.aborted) throw error;
        }
        if (isBare) return;
      }
      if (!remaining) return;
      let entries;
      try {
        entries = await readdir(folder, { withFileTypes: true });
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (remaining < depth && (code === 'EACCES' || code === 'EPERM' || code === 'ENOENT'))
          return;
        throw error;
      }
      for (const entry of entries)
        if (
          entry.isDirectory() &&
          !['.git', 'node_modules', 'vendor', 'dist', '.cache'].includes(entry.name)
        )
          await walk(join(folder, entry.name), remaining - 1);
    };
    await walk(await realpath(path), depth);
    return [...found].sort();
  }
  async snapshot(
    id: string,
    signal?: AbortSignal,
    refresh = true,
    requestedView?: GraphView,
  ): Promise<Snapshot> {
    return this.readSnapshot(id, signal, refresh, requestedView);
  }

  async observeInitialSnapshot(
    id: string,
    signal?: AbortSignal,
    observeRefs?: (refs: Snapshot['refs']) => void,
    prepareRefs?: (refs: Snapshot['refs'], prebuilt?: PrebuiltPackedRefs) => void,
    preparePartition?: (index: number, count: number, refs: readonly Ref[]) => void,
  ) {
    const status = createHash('sha256');
    const snapshot = await this.readSnapshot(id, signal, false, undefined, {
      status: (chunk) => status.update(chunk),
      refs: observeRefs,
      prepareRefs,
      preparePartition,
    });
    return { snapshot, statusHash: status.digest('hex') };
  }

  private readSnapshot(
    id: string,
    signal: AbortSignal | undefined,
    refresh: boolean,
    requestedView?: GraphView,
    observe?: SnapshotObserver,
  ): Promise<Snapshot> {
    const start = performance.now();
    return this.snapshotQueue.run(
      false,
      () => this.prepareSnapshot(id, signal, refresh, requestedView, start, observe),
      signal,
    );
  }
  private async prepareSnapshot(
    id: string,
    signal: AbortSignal | undefined,
    refresh: boolean,
    requestedView: GraphView | undefined,
    start: number,
    observe?: SnapshotObserver,
  ): Promise<Snapshot> {
    const known = this.repositories.get(id);
    if (!known) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(known.commonDir).run(
      false,
      async () => {
        this.cache?.stopReadingTails();
        const stop = new AbortController();
        const readSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
        const dataDir = this.dataDir;
        const cacheEligible =
          !!dataDir &&
          process.env.GIT_GRAFT_FILE === undefined &&
          process.env.GIT_SHALLOW_FILE === undefined &&
          process.env.GIT_REPLACE_REF_BASE === undefined &&
          process.env.GIT_NO_REPLACE_OBJECTS === undefined;
        const preload = !refresh && !requestedView ? this.takeOpenPreload(known.id) : undefined;
        const onReadAbort = preload ? () => preload.stop.abort() : undefined;
        if (preload && onReadAbort) {
          if (readSignal.aborted) preload.stop.abort();
          else readSignal.addEventListener('abort', onReadAbort, { once: true });
        }
        const probeStop = preload ? preload.probeStop : new AbortController();
        const repository = refresh
          ? await this.open(known.path, signal, { skipConfigList: true })
          : known;
        const recentHint =
          !refresh &&
          this.recentConfig?.repoId === repository.id &&
          performance.now() - this.recentConfig.at < 250
            ? this.recentConfig
            : undefined;
        if (recentHint) this.recentConfig = undefined;
        let precheckedNoUpstreams: Promise<boolean> | undefined = recentHint
          ? Promise.resolve(recentHint.noBranchMerge)
          : undefined;
        let sharedConfigList: Promise<string> | undefined = recentHint
          ? Promise.resolve(recentHint.output)
          : undefined;
        let view: GraphView;
        let liveHint: { preferLive: boolean; cacheAbsent: boolean };
        let hasGrafts: boolean;
        let packedRefs: PackedRefSample;
        let beforeEmptyLooseStampPromise: Promise<string | undefined> | undefined;
        let prefetch: Promise<HistoryCursor | undefined> | undefined;
        let speculativeHead = false;
        let preloadedTagSample: Promise<ReadonlyMap<string, Ref> | undefined> | undefined;
        let preloadedAllRefsProof: Promise<boolean> | undefined;
        const startSpeculativeHead = () => {
          speculativeHead = true;
        };
        if (preload) {
          try {
            const loaded = await preload.ready;
            view = loaded.view;
            liveHint = loaded.liveHint;
            hasGrafts = loaded.hasGrafts;
            packedRefs = loaded.packedRefs;
            beforeEmptyLooseStampPromise = loaded.beforeEmptyLooseStampPromise;
            prefetch = loaded.prefetch;
            speculativeHead = loaded.speculativeHead;
            preloadedTagSample = loaded.tagSamplePromise;
            preloadedAllRefsProof = loaded.allRefsProofPromise;
          } catch (error) {
            stop.abort();
            preload.stop.abort();
            preload.probeStop.abort();
            if (onReadAbort) readSignal.removeEventListener('abort', onReadAbort);
            await Promise.allSettled([
              precheckedNoUpstreams,
              sharedConfigList,
              preload.getPrefetch()?.then((cursor) => cursor?.close()),
              preload.getAllRefsProof(),
            ]);
            throw error;
          }
        } else {
          [view, liveHint, hasGrafts] = await Promise.all([
            requestedView ?? this.preferences.load(id),
            !refresh
              ? this.preferLiveHistory(known)
              : Promise.resolve({ preferLive: false, cacheAbsent: false }),
            !refresh ? exists(join(known.commonDir, 'info/grafts')) : Promise.resolve(false),
          ]);
          // Reserve physical cores for concurrent speculative history + reachability proof + Node
          // event loop on fresh opens, and use up to 5 partitions on warm opens.
          const maxDirectPartitions =
            liveHint.preferLive && !hasGrafts
              ? Math.min(4, Math.max(2, Math.floor(availableParallelism() / 2) - 3))
              : Math.min(5, Math.max(4, Math.floor(availableParallelism() / 2)));
          try {
            packedRefs = await samplePackedRefs(
              repository.commonDir,
              maxDirectPartitions,
              liveHint.preferLive && !hasGrafts
                ? (prefixSample) => {
                    if (
                      !repository.isShallow &&
                      repository.head.oid &&
                      !prefixSample.repeatedTargets &&
                      (prefixSample.estimatedRows ?? 0) >= 12000
                    ) {
                      beforeEmptyLooseStampPromise = captureEmptyLooseRefsStamp(
                        repository.commonDir,
                      );
                      prefetch = this.prefetchHistory(
                        repository,
                        view,
                        prefixSample,
                        AbortSignal.any([readSignal, probeStop.signal]),
                        undefined,
                        undefined,
                        startSpeculativeHead,
                      ).catch(() => undefined);
                    }
                  }
                : undefined,
              () => {
                if (!precheckedNoUpstreams) {
                  if (cacheEligible) {
                    sharedConfigList ??= this.text(
                      repository.path,
                      ['config', '--null', '--list'],
                      readSignal,
                    );
                    precheckedNoUpstreams = sharedConfigList.then(hasNoBranchMerge, () => false);
                  } else {
                    precheckedNoUpstreams = this.referenceReader.checkNoConfiguredUpstreams(
                      repository.path,
                      readSignal,
                    );
                  }
                }
                return precheckedNoUpstreams;
              },
            );
          } catch (error) {
            stop.abort();
            await Promise.allSettled([
              precheckedNoUpstreams,
              sharedConfigList,
              beforeEmptyLooseStampPromise,
              prefetch?.then((cursor) => cursor?.close()),
            ]);
            throw error;
          }
        }
        const { preferLive, cacheAbsent } = liveHint;
        if (
          !prefetch &&
          preferLive &&
          !hasGrafts &&
          !packedRefs.repeatedTargets &&
          (packedRefs.estimatedRows ?? 0) >= 12000
        ) {
          prefetch = this.prefetchHistory(
            repository,
            view,
            packedRefs,
            AbortSignal.any([readSignal, probeStop.signal]),
            undefined,
            undefined,
            startSpeculativeHead,
          ).catch(() => undefined);
        }
        const packedRows = packedRefs.packedRows;
        const usePackedProof =
          speculativeHead &&
          !hasGrafts &&
          !repository.isShallow &&
          !!repository.head.oid &&
          packedRows !== undefined;
        const beforeEmptyLooseStamp = usePackedProof
          ? await (beforeEmptyLooseStampPromise ?? captureEmptyLooseRefsStamp(repository.commonDir))
          : undefined;
        const packedProofStop = new AbortController();
        let packedProof: Promise<boolean> | undefined =
          usePackedProof && beforeEmptyLooseStamp !== undefined ? preloadedAllRefsProof : undefined;
        let allRefsProofMode = Boolean(packedProof);
        const packedProofState: {
          buffer?: Buffer;
          textCache?: { text: string; ascii: boolean };
        } = {};
        const onPartitionsSpawned =
          usePackedProof && !packedProof
            ? () => {
                if (packedProof) return;
                const headOid = repository.head.oid!;
                const proofSignal = AbortSignal.any([readSignal, packedProofStop.signal]);
                if (proofSignal.aborted) return;
                if (beforeEmptyLooseStamp !== undefined) {
                  allRefsProofMode = true;
                  packedProof = this.runAllRefsHeadProof(repository.path, headOid, proofSignal);
                  return;
                }
                packedProof = (async () => {
                  try {
                    const filePath = join(repository.commonDir, 'packed-refs');
                    const info = await stat(filePath);
                    if (!info.isFile() || info.size > 8 * 1024 * 1024 || proofSignal.aborted)
                      return false;
                    const buf = await readFile(filePath);
                    if (proofSignal.aborted) return false;
                    const cache = { ascii: isAsciiBuffer(buf), text: buf.toString('latin1') };
                    const stdin = extractPackedProofInput(buf, headOid, cache);
                    if (!stdin) return false;
                    packedProofState.buffer = buf;
                    packedProofState.textCache = cache;
                    return await this.runPackedHeadProof(
                      repository.path,
                      headOid,
                      stdin,
                      proofSignal,
                    );
                  } catch {
                    return false;
                  }
                })();
              }
            : undefined;
        let preparedRoots: PreparedHistoryRoots | undefined;
        const onDirectRefsReady = (refs: Ref[], prebuilt?: PrebuiltPackedRefs) => {
          observe?.prepareRefs?.(refs, prebuilt);
          // On fresh opens with no prior disk cache and active all-refs proof, defer
          // root deduplication and cache key hashing off the first-paint critical path.
          if (
            cacheAbsent &&
            !this.cache &&
            !this.pendingCache &&
            speculativeHead &&
            allRefsProofMode
          )
            return;
          if (refs.length >= 4096) {
            preparedRoots = collectHistoryRoots(
              refs,
              view,
              repository.head.oid,
              packedProof && !allRefsProofMode ? packedProofState.buffer : undefined,
              packedProofState.textCache,
            );
          }
        };
        const refRead = this.referenceReader.read(
          repository.path,
          readSignal,
          packedRefs,
          (objects) => {
            if (!preferLive || hasGrafts || prefetch) return;
            prefetch = this.prefetchHistory(
              repository,
              view,
              packedRefs,
              AbortSignal.any([readSignal, probeStop.signal]),
              objects,
              undefined,
              startSpeculativeHead,
            ).catch(() => undefined);
          },
          precheckedNoUpstreams,
          onDirectRefsReady,
          observe?.preparePartition,
          onPartitionsSpawned,
          preloadedTagSample,
        );
        const worktreeRead = exists(join(repository.commonDir, 'worktrees')).then((present) =>
          present ? this.worktreeManager(id).manager.list(readSignal) : undefined,
        );
        const statusRead = this.readSnapshotStatus(repository, readSignal, observe?.status);
        const cacheReads = this.cacheFingerprintReads(repository, readSignal, sharedConfigList);
        const cacheFlush = this.pendingCache
          ? this.pendingCache.then(() => this.cache?.flushBeforeSnapshot(readSignal))
          : this.cache?.flushBeforeSnapshot(readSignal);
        // Start disk-cache prefix decoding after Git child processes have spawned so
        // native ref enumeration overlaps with Node's JSON parsing and checksum pass.
        const earlyPrefix =
          !refresh && !preferLive && !this.cache && !this.pendingCache && cacheEligible && dataDir
            ? HistoryCache.prefetchPrefix(dataDir, repository.id, readSignal)
            : undefined;
        const graphRead = Promise.all([refRead, worktreeRead, Promise.all(cacheReads)]).then(
          async ([refs, worktrees, cacheInputs]) => {
            // The normal snapshot can start now. Only reuse a walk already in progress.
            probeStop.abort();
            return this.prepareHistory(
              repository,
              view,
              refs,
              worktrees,
              cacheInputs,
              cacheFlush,
              readSignal,
              prefetch,
              earlyPrefix,
              speculativeHead,
              observe?.refs,
              packedProof
                ? {
                    promise: packedProof,
                    state: packedProofState,
                    stop: packedProofStop,
                    allRefsStamp: allRefsProofMode ? beforeEmptyLooseStamp : undefined,
                    packedRows: allRefsProofMode ? packedRows : undefined,
                  }
                : undefined,
              preparedRoots,
              cacheAbsent && !this.cache && !this.pendingCache,
            );
          },
        );
        let graph: Awaited<typeof graphRead>;
        let status: Snapshot['status'];
        try {
          [graph, status] = await Promise.all([graphRead, statusRead, cacheFlush]);
          if (requestedView) await this.preferences.save(id, requestedView);
          if (signal?.aborted) throw new GitError('CANCELLED', 'Snapshot loading cancelled');
        } catch (error) {
          stop.abort();
          packedProofStop.abort();
          const [candidate] = await Promise.allSettled([
            graphRead,
            statusRead,
            refRead,
            worktreeRead,
            precheckedNoUpstreams,
            packedProof,
            preloadedAllRefsProof,
            preloadedTagSample,
            ...cacheReads,
            cacheFlush,
          ]);
          if (candidate.status === 'fulfilled') await candidate.value.history.close();
          else await (await prefetch)?.close();
          throw error;
        } finally {
          if (onReadAbort) readSignal.removeEventListener('abort', onReadAbort);
        }
        const { history, cache, deferredCache, page, refs, worktrees, pinnedOid } = graph;
        // Commit the prepared snapshot only after all fallible reads complete.
        // Keep the displayed cursor and its cache usable on failure/cancellation.
        for (const cursor of this.histories.values()) await cursor.close();
        if (this.pendingCache) await this.pendingCache;
        await this.cache?.flush();
        this.histories.clear();
        this.histories.set(id, history);
        this.cacheToken++;
        const activeToken = this.cacheToken;
        this.cache = cache;
        this.pendingCache = undefined;
        if (deferredCache && this.dataDir) {
          const cacheDataDir = this.dataDir;
          this.pendingCache = new Promise<void>((resolve) => {
            setImmediate(() => {
              try {
                if (this.cacheToken !== activeToken) return;
                const collected = collectHistoryRoots(
                  deferredCache.refs,
                  deferredCache.view,
                  deferredCache.repository.head.oid,
                );
                finalizeHistoryRoots(
                  collected,
                  deferredCache.repository,
                  deferredCache.view,
                  deferredCache.worktrees,
                  false,
                );
                const key = historyCacheKey(
                  deferredCache.cacheInputs,
                  collected.ordered,
                  [],
                  collected.replacements,
                );
                const created = new HistoryCache(cacheDataDir, deferredCache.repository.id, key);
                this.cache = created;
                created.record(0, deferredCache.page.commits, deferredCache.page.hasMore);
              } finally {
                resolve();
              }
            });
          });
        } else {
          cache?.record(0, page.commits, page.hasMore);
        }
        return {
          repository,
          view,
          worktrees,
          pinnedOid,
          refs,
          status,
          commits: page.commits,
          hasMore: page.hasMore,
          cursor: history.id,
          elapsedMs: performance.now() - start,
        };
      },
      signal,
    );
  }
  private async readSnapshotStatus(
    repository: Repository,
    signal: AbortSignal,
    observeStatus?: (chunk: Buffer) => void,
  ) {
    const parser = new StatusParser();
    if (!repository.isBare) {
      await this.run(
        ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all', '--renames'],
        {
          cwd: repository.path,
          signal,
          onStdout: (chunk) => {
            parser.push(chunk);
            observeStatus?.(chunk);
          },
        },
      );
    }
    return parser.finish();
  }
  private cacheFingerprintReads(
    repository: Repository,
    signal: AbortSignal,
    configList?: Promise<string>,
  ) {
    if (
      !this.dataDir ||
      process.env.GIT_GRAFT_FILE !== undefined ||
      process.env.GIT_SHALLOW_FILE !== undefined ||
      process.env.GIT_REPLACE_REF_BASE !== undefined ||
      process.env.GIT_NO_REPLACE_OBJECTS !== undefined
    )
      return [];
    return [
      this.gitVersion
        ? Promise.resolve(this.gitVersion)
        : this.text(repository.path, ['--version'], signal),
      configList ?? this.text(repository.path, ['config', '--null', '--list'], signal),
      ...['shallow', 'info/grafts', 'objects/info/alternates'].map((p) =>
        historyMetadataFingerprint(join(repository.commonDir, p), signal),
      ),
      ...['objects/info/commit-graph', 'objects/info/commit-graphs/commit-graph-chain'].map((p) =>
        stat(join(repository.commonDir, p))
          .then((s) => (s.isFile() ? `${s.size}:${s.mtimeMs}` : undefined))
          .catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? '' : undefined)),
      ),
    ];
  }
  // These filesystem hints only schedule work. The cache key and the ordered
  // roots from Git still determine which history the service can publish.
  private async preferLiveHistoryPath(
    commonDir: string,
    gitDir: string,
    repoId: string,
    headRefPromise: Promise<string>,
  ): Promise<{ preferLive: boolean; cacheAbsent: boolean }> {
    const packed = await stat(join(commonDir, 'packed-refs')).catch(() => undefined);
    if (!packed || packed.size < 512 * 1024) return { preferLive: false, cacheAbsent: false };
    if (!this.dataDir) return { preferLive: true, cacheAbsent: true };
    const savedAt = await HistoryCache.prefixModifiedAt(this.dataDir, repoId);
    if (savedAt === undefined) return { preferLive: true, cacheAbsent: true };
    if (packed.mtimeMs > savedAt) return { preferLive: true, cacheAbsent: false };
    const headRef = await headRefPromise.catch(() => '');
    const paths = [join(gitDir, 'HEAD')];
    if (headRef.startsWith('refs/heads/')) paths.push(join(commonDir, headRef));
    const heads = await Promise.all(paths.map((path) => stat(path).catch(() => undefined)));
    return {
      preferLive: heads.some((info) => info && info.mtimeMs > savedAt),
      cacheAbsent: false,
    };
  }
  private async preferLiveHistory(
    repository: Repository,
  ): Promise<{ preferLive: boolean; cacheAbsent: boolean }> {
    const packed = await stat(join(repository.commonDir, 'packed-refs')).catch(() => undefined);
    if (!packed || packed.size < 512 * 1024) return { preferLive: false, cacheAbsent: false };
    if (!this.dataDir) return { preferLive: true, cacheAbsent: true };
    const savedAt = await HistoryCache.prefixModifiedAt(this.dataDir, repository.id);
    if (savedAt === undefined) return { preferLive: true, cacheAbsent: true };
    if (packed.mtimeMs > savedAt) return { preferLive: true, cacheAbsent: false };
    const paths = [join(repository.gitDir, 'HEAD')];
    const head = repository.head;
    if (head.kind === 'branch' && head.ref.startsWith('refs/heads/'))
      paths.push(join(repository.commonDir, head.ref));
    const heads = await Promise.all(paths.map((path) => stat(path).catch(() => undefined)));
    return {
      preferLive: heads.some((info) => info && info.mtimeMs > savedAt),
      cacheAbsent: false,
    };
  }
  private async prefetchHistory(
    repository: Repository,
    view: GraphView,
    sample: PackedRefSample,
    signal: AbortSignal,
    objects?: ReadonlyMap<string, Ref>,
    onRootsReady?: () => void,
    onSpeculativeHead?: () => void,
  ) {
    if (
      (sample.repeatedTargets && !view.soloRef && view.hiddenRefs.length > 0) ||
      repository.isShallow ||
      process.env.GIT_REPLACE_REF_BASE !== undefined ||
      process.env.GIT_SHALLOW_FILE !== undefined ||
      process.env.GIT_GRAFT_FILE !== undefined
    )
      return;
    if (signal.aborted) return;
    const head = repository.head;
    const unfiltered = !view.soloRef && view.hiddenRefs.length === 0;
    // Only the native snapshot can confirm that no loose or later packed ref adds a root.
    if (
      head.oid &&
      ((head.kind === 'branch' && view.soloRef === head.ref) ||
        (unfiltered && sample.singleTarget === head.oid))
    ) {
      onRootsReady?.();
      return new HistoryCursor(
        this.git,
        repository.path,
        [head.oid],
        [],
        undefined,
        FIRST_PAGE_SIZE,
      );
    }
    const isVisible = graphRefVisibility(view);
    if (unfiltered && !objects) {
      // On large distinct-ref repositories, speculatively walk HEAD while for-each-ref
      // runs, then prove via Git rev-list directly on the authoritative snapshot roots
      // whether every commit root is an ancestor of HEAD.
      if (head.oid && !sample.repeatedTargets && (sample.estimatedRows ?? 0) >= 12000) {
        onSpeculativeHead?.();
        onRootsReady?.();
        return new HistoryCursor(
          this.git,
          repository.path,
          [head.oid],
          [],
          undefined,
          FIRST_PAGE_SIZE,
        );
      }
      const { stdout } = await this.run(['rev-parse', '--all'], {
        cwd: repository.path,
        signal,
        maxBytes: 8 * 1024 * 1024,
      });
      if (signal.aborted || !isValidOidLines(stdout)) return;
      const cursor = new HistoryCursor(
        this.git,
        repository.path,
        [],
        [],
        undefined,
        FIRST_PAGE_SIZE,
        stdout,
        head.oid,
      );
      onRootsReady?.();
      return cursor;
    }
    const starts = new Set<string>();
    if (unfiltered && objects) {
      for (const ref of objects.values()) {
        if (ref.objectType === 'commit') starts.add(ref.target);
        else if (ref.peeledType === 'commit' && ref.peeled) starts.add(ref.peeled);
      }
    } else {
      const args = [
        'for-each-ref',
        '--format=%(objectname) %(refname)',
        ...(view.soloRef ? ['--', view.soloRef] : []),
      ];
      const { stdout } = await this.run(args, {
        cwd: repository.path,
        signal,
        maxBytes: 8 * 1024 * 1024,
      });
      if (signal.aborted) return;
      const lines = stdout.toString('utf8').split('\n');
      if (lines.pop() !== '') return;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        const separator = line.indexOf(' ');
        if (separator === -1) return;
        if (!isVisible(line.slice(separator + 1))) continue;
        const oid = line.slice(0, separator);
        const len = oid.length;
        if (len !== 40 && len !== 64) return;
        for (let k = 0; k < len; k++) {
          const c = oid.charCodeAt(k);
          if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return;
        }
        starts.add(oid);
      }
    }
    addVisibleHead(starts, head, view, isVisible);
    const cursor = new HistoryCursor(
      this.git,
      repository.path,
      [...starts],
      [],
      undefined,
      FIRST_PAGE_SIZE,
    );
    onRootsReady?.();
    return cursor;
  }
  /** Run zero-JS native reachability proof across all refs when loose refs are absent. */
  private async runAllRefsHeadProof(
    cwd: string,
    headOid: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (signal.aborted) return false;
    const stop = new AbortController();
    const checkSignal = AbortSignal.any([signal, stop.signal]);
    let sawOutput = false;
    try {
      await this.run(
        [
          '--no-replace-objects',
          'rev-list',
          '--max-count=1',
          '--exclude=refs/stash',
          '--exclude=refs/replace/*',
          '--all',
          '^' + headOid,
        ],
        {
          cwd,
          signal: checkSignal,
          maxBytes: 4096,
          onStdout: (chunk) => {
            if (chunk.length > 0) {
              sawOutput = true;
              stop.abort();
            }
          },
        },
      );
      return !signal.aborted && !sawOutput;
    } catch {
      return false;
    }
  }
  /** Run native reachability proof on a pre-extracted packed-refs stdin buffer (2-way parallel when large). */
  private async runPackedHeadProof(
    cwd: string,
    headOid: string,
    stdin: Buffer,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (signal.aborted) return false;
    const stop = new AbortController();
    const checkSignal = AbortSignal.any([signal, stop.signal]);
    let sawOutput = false;
    const headLineLen = headOid.length + 2;
    const runPart = (payload: Buffer | readonly Buffer[]) =>
      this.run(['--no-replace-objects', 'rev-list', '--max-count=1', '--stdin'], {
        cwd,
        signal: checkSignal,
        maxBytes: 4096,
        stdin: payload,
        onStdout: (chunk) => {
          if (chunk.length > 0) {
            sawOutput = true;
            stop.abort();
          }
        },
      }).catch((error) => {
        stop.abort();
        throw error;
      });
    const parts: (Buffer | readonly Buffer[])[] = [];
    // On POSIX, runner.ts feeds large stdin via an unlinked file descriptor without
    // pipe stalls, so 1 worker avoids oversubscribing cores with parallel for-each-ref.
    // On Windows (pipe stdin), split across 2 workers to prevent pipe starvation.
    if (process.platform === 'win32' && stdin.length > 160000 && availableParallelism() >= 3) {
      const nl = stdin.indexOf(10, Math.floor((headLineLen + stdin.length) / 2));
      if (nl > headLineLen && nl + 1 < stdin.length) {
        parts.push(stdin.subarray(0, nl + 1));
        parts.push([stdin.subarray(0, headLineLen), stdin.subarray(nl + 1)]);
      }
    }
    if (!parts.length) parts.push(stdin);
    const settled = await Promise.allSettled(parts.map((part) => runPart(part)));
    return !signal.aborted && !sawOutput && settled.every((item) => item.status === 'fulfilled');
  }
  /** Ask Git directly whether every commit root is an ancestor of headOid. */
  private async proveHeadDominated(
    cwd: string,
    headOid: string,
    ordered: readonly string[],
    signal: AbortSignal,
  ): Promise<boolean> {
    if (signal.aborted) return false;
    const workers = ordered.length >= 4000 && availableParallelism() >= 3 ? 2 : 1;
    const stop = new AbortController();
    const checkSignal = AbortSignal.any([signal, stop.signal]);
    let sawOutput = false;
    const runChunk = async (start: number, end: number) => {
      const stdin =
        start === 0 && end === ordered.length
          ? '^' + headOid + '\n' + ordered.join('\n') + '\n'
          : '^' + headOid + '\n' + ordered.slice(start, end).join('\n') + '\n';
      await this.run(['--no-replace-objects', 'rev-list', '--max-count=1', '--stdin'], {
        cwd,
        signal: checkSignal,
        maxBytes: 4096,
        stdin,
        onStdout: (chunk) => {
          if (chunk.length > 0) {
            sawOutput = true;
            stop.abort();
          }
        },
      });
    };
    const checks: Promise<void>[] = [];
    for (let i = 0; i < workers; i++) {
      const start = Math.floor((ordered.length * i) / workers);
      const end = Math.floor((ordered.length * (i + 1)) / workers);
      checks.push(
        runChunk(start, end).catch((error) => {
          stop.abort();
          throw error;
        }),
      );
    }
    const settled = await Promise.allSettled(checks);
    return !signal.aborted && !sawOutput && settled.every((item) => item.status === 'fulfilled');
  }
  private async prepareHistory(
    repository: Repository,
    view: GraphView,
    refs: Snapshot['refs'],
    worktrees: Snapshot['worktrees'],
    cacheInputs: (string | undefined)[],
    cacheFlush: Promise<void> | undefined,
    signal: AbortSignal,
    candidatePromise?: Promise<HistoryCursor | undefined>,
    earlyPrefix?: ReturnType<typeof HistoryCache.prefetchPrefix>,
    speculativeHead = false,
    observeRefs?: (refs: Snapshot['refs']) => void,
    packedProof?: {
      promise: Promise<boolean>;
      state: { buffer?: Buffer; textCache?: { text: string; ascii: boolean } };
      stop: AbortController;
      allRefsStamp?: string;
      packedRows?: number;
    },
    preparedRoots?: PreparedHistoryRoots,
    cacheAbsent = false,
  ) {
    const observeEarly = !speculativeHead || !!packedProof;
    if (observeEarly && !signal.aborted) observeRefs?.(refs);
    const head = repository.head;
    const headOid = head.oid;
    const useAllRefsProof = Boolean(packedProof?.allRefsStamp !== undefined);
    // Fast path for fresh opens with no disk cache yet: prove HEAD dominance without
    // building a 50k deduplication table or SHA-256 cache key on the first-paint critical path.
    if (
      cacheAbsent &&
      speculativeHead &&
      headOid &&
      packedProof &&
      useAllRefsProof &&
      refs.length === packedProof.packedRows &&
      candidatePromise
    ) {
      const scan = scanRefsForHeadProof(refs, repository, view, worktrees);
      if (
        !scan.hasReplace &&
        !scan.hasStash &&
        !scan.worktreeAddedRoot &&
        scan.hasHead &&
        scan.hasOtherRoot
      ) {
        await cacheFlush;
        if (signal.aborted) {
          packedProof.stop.abort();
          await packedProof.promise;
          throw new GitError('CANCELLED', 'Snapshot loading cancelled');
        }
        const [candidate, hasShallow, hasGraftsNow, packedOk] = await Promise.all([
          candidatePromise,
          exists(join(repository.commonDir, 'shallow')),
          exists(join(repository.commonDir, 'info/grafts')),
          packedProof.promise,
        ]);
        if (signal.aborted) {
          await candidate?.close();
          throw new GitError('CANCELLED', 'Snapshot loading cancelled');
        }
        const stampOk =
          packedOk &&
          !hasShallow &&
          !hasGraftsNow &&
          candidate !== undefined &&
          candidate.starts.length === 1 &&
          candidate.starts[0] === headOid &&
          (await captureEmptyLooseRefsStamp(repository.commonDir)) === packedProof.allRefsStamp;
        if (stampOk) {
          try {
            const page = await candidate.page(0, FIRST_PAGE_SIZE, signal);
            const canCache =
              Boolean(this.dataDir) && cacheInputs.length > 0 && !cacheInputs.includes(undefined);
            return {
              history: candidate,
              cache: undefined as HistoryCache | undefined,
              deferredCache: canCache
                ? { repository, view, refs, worktrees, cacheInputs, page }
                : undefined,
              page,
              refs,
              worktrees,
              pinnedOid: scan.pinnedOid,
            };
          } catch (error) {
            if (signal.aborted) throw error;
          }
        }
      }
    }
    // Keep missing ref preferences: a deleted solo ref must not silently reveal all history.
    const packedBuffer = packedProof?.state.buffer;
    const packedTextCache = packedProof?.state.textCache;
    const needsProofCursor = Boolean(packedProof && !useAllRefsProof && packedBuffer && headOid);
    const collected =
      preparedRoots &&
      preparedRoots.refs === refs &&
      preparedRoots.usedProofCursor === needsProofCursor
        ? preparedRoots
        : collectHistoryRoots(
            refs,
            view,
            headOid,
            needsProofCursor ? packedBuffer : undefined,
            packedTextCache,
          );
    const worktreeAddedRoot = finalizeHistoryRoots(
      collected,
      repository,
      view,
      worktrees,
      needsProofCursor,
    );
    const { starts, ordered, replacements, hasStash, pinnedOid, unproved } = collected;
    // Walk stash bases with normal history, but hide index/untracked parents.
    let stashCommits: Commit[] = [];
    if (hasStash) {
      packedProof?.stop.abort();
      const { parser: stashes, formatArgs } = rawHistoryStream('log');
      await this.run(['log', '-g', '--max-count=200', ...formatArgs, 'refs/stash'], {
        cwd: repository.path,
        signal,
        onStdout: (b) => stashes.push(b),
      });
      stashCommits = stashes
        .finish()
        .map((c) => ({ ...c, parents: c.parents.slice(0, 1), isStash: true }));
      for (const stash of stashCommits) if (stash.parents[0]) starts.add(stash.parents[0]);
    }
    // The previous cache may be writing this prefix or trimming other repositories.
    await cacheFlush;
    if (signal.aborted) {
      packedProof?.stop.abort();
      await packedProof?.promise;
      throw new GitError('CANCELLED', 'Snapshot loading cancelled');
    }
    const proofStop = new AbortController();
    const proofSignal = AbortSignal.any([signal, proofStop.signal]);
    const canProveHead =
      speculativeHead &&
      !!headOid &&
      !hasStash &&
      !replacements.length &&
      ordered.length > 1 &&
      starts.has(headOid);
    if (!canProveHead) packedProof?.stop.abort();
    // Resolve reachability using the overlapped proof (zero-JS all-refs proof when
    // packed-refs & empty loose-refs dir stamps stay unchanged, or lockstep-verified
    // packed-refs stdin proof + any unproved loose/mutated OIDs).
    const proofPromise = canProveHead
      ? packedProof
        ? packedProof.promise.then(async (packedOk) => {
            if (!packedOk || proofStop.signal.aborted || signal.aborted) return false;
            if (useAllRefsProof) {
              if (
                !worktreeAddedRoot &&
                refs.length === packedProof.packedRows &&
                (await captureEmptyLooseRefsStamp(repository.commonDir)) ===
                  packedProof.allRefsStamp
              ) {
                return true;
              }
              return this.proveHeadDominated(repository.path, headOid, ordered, proofSignal);
            }
            if (!needsProofCursor) {
              // If the async packed-refs read completed after prepareHistory started,
              // lockstep-verify the already-finished proof against refs now.
              if (packedProof.state.buffer) {
                const late = collectHistoryRoots(
                  refs,
                  view,
                  headOid,
                  packedProof.state.buffer,
                  packedProof.state.textCache,
                );
                finalizeHistoryRoots(late, repository, view, worktrees, true);
                if (late.unproved.length === 0) return true;
                if (late.unproved.length <= 2000)
                  return this.proveHeadDominated(
                    repository.path,
                    headOid,
                    late.unproved,
                    proofSignal,
                  );
              }
              return this.proveHeadDominated(repository.path, headOid, ordered, proofSignal);
            }
            if (unproved.length === 0) return true;
            if (unproved.length <= 2000)
              return this.proveHeadDominated(repository.path, headOid, unproved, proofSignal);
            return this.proveHeadDominated(repository.path, headOid, ordered, proofSignal);
          })
        : this.proveHeadDominated(repository.path, headOid, ordered, proofSignal)
      : packedProof
        ? packedProof.promise.then(() => false)
        : Promise.resolve(false);
    if (!observeEarly && !signal.aborted) observeRefs?.(refs);
    let cache: HistoryCache | undefined;
    if (this.dataDir && cacheInputs.length && !cacheInputs.includes(undefined)) {
      const key = historyCacheKey(
        cacheInputs,
        ordered,
        stashCommits.map((c) => c.oid),
        replacements,
      );
      cache = new HistoryCache(this.dataDir, repository.id, key);
    }
    const cacheLoad = cache?.load(signal, earlyPrefix).then((loaded) => {
      if (loaded) {
        proofStop.abort();
        packedProof?.stop.abort();
      }
      return loaded;
    });
    const [seed, candidate, hasShallow, hasGraftsNow, headDominated] = await Promise.all([
      cacheLoad,
      candidatePromise,
      candidatePromise ? exists(join(repository.commonDir, 'shallow')) : Promise.resolve(false),
      candidatePromise ? exists(join(repository.commonDir, 'info/grafts')) : Promise.resolve(false),
      proofPromise,
    ]);
    if (signal.aborted) {
      await candidate?.close();
      throw new GitError('CANCELLED', 'Snapshot loading cancelled');
    }
    if (candidate) {
      if (
        !seed &&
        !hasStash &&
        !replacements.length &&
        !hasShallow &&
        !hasGraftsNow &&
        (candidate.confirmRoots(ordered, refs) ||
          (headDominated && candidate.starts.length === 1 && candidate.starts[0] === headOid))
      ) {
        try {
          const page = await candidate.page(0, FIRST_PAGE_SIZE, signal);
          return {
            history: candidate,
            cache,
            deferredCache: undefined,
            page,
            refs,
            worktrees,
            pinnedOid,
          };
        } catch (error) {
          if (signal.aborted) throw error;
        }
      }
      await candidate.close();
    }
    const history = new HistoryCursor(this.git, repository.path, ordered, stashCommits, seed);
    try {
      const page = await history.page(0, FIRST_PAGE_SIZE, signal);
      return {
        history,
        cache,
        deferredCache: undefined,
        page,
        refs,
        worktrees,
        pinnedOid,
      };
    } catch (error) {
      await history.close();
      throw error;
    }
  }
  private history(id: string, cursor: string) {
    const history = this.histories.get(id);
    if (!history || history.id !== cursor)
      throw new GitError('STALE_CURSOR', 'History changed; refresh to restart');
    return history;
  }
  async page(id: string, cursor: string, offset: number, count: number, signal?: AbortSignal) {
    const history = this.history(id, cursor);
    const result = await history.page(offset, count, signal);
    if (this.pendingCache) {
      const activeToken = this.cacheToken;
      this.pendingCache = this.pendingCache.then(() => {
        if (this.cacheToken === activeToken)
          this.cache?.record(offset, result.commits, result.hasMore);
      });
    } else {
      this.cache?.record(offset, result.commits, result.hasMore);
    }
    return result;
  }
  private async resolveSearchCommit(path: string, prefix: string, signal?: AbortSignal) {
    const object = await this.text(path, ['rev-parse', `--disambiguate=${prefix}`], signal);
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(object) || !object.startsWith(prefix)) return '';
    return this.text(
      path,
      ['rev-parse', '--verify', '--quiet', '--end-of-options', `${object}^{commit}`],
      signal,
      [0, 1],
    );
  }
  private async searchMessagesAndAuthors(
    path: string,
    starts: readonly string[],
    query: string,
    signal?: AbortSignal,
  ) {
    const stop = new AbortController();
    const scanSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    const roots = starts.join('\n') + '\n';
    const find = async (filter: string) => {
      const { parser, formatArgs } = rawHistoryStream('log');
      if (starts.length)
        await this.run(
          [
            'log',
            '--date-order',
            '--max-count=101',
            '--regexp-ignore-case',
            '--fixed-strings',
            filter,
            ...formatArgs,
            '--stdin',
          ],
          {
            cwd: path,
            signal: scanSignal,
            timeoutMs: 120_000,
            stdin: roots,
            onStdout: (b) => parser.push(b),
          },
        );
      return parser.finish();
    };
    const scans = [find(`--grep=${query}`), find(`--author=${query}`)] as const;
    try {
      return await Promise.all(scans);
    } catch (error) {
      stop.abort();
      await Promise.allSettled(scans);
      throw error;
    }
  }
  async search(id: string, cursor: string, query: string, signal?: AbortSignal) {
    const history = this.history(id, cursor);
    const repo = this.repositories.get(id)!;
    const [messages, authors] = await this.searchMessagesAndAuthors(
      repo.path,
      history.starts,
      query,
      signal,
    );
    const queryLower = query.toLocaleLowerCase();
    const stashes = history.stashes.filter((c) =>
      [c.body, c.author.name, c.author.email].some((value) =>
        value.toLocaleLowerCase().includes(queryLower),
      ),
    );
    const matches = new Map([...stashes, ...messages, ...authors].map((c) => [c.oid, c]));
    let exact: Commit | undefined;
    if ((history.starts.length || history.stashes.length) && /^[0-9a-f]{7,64}$/i.test(query)) {
      const resolved = await this.resolveSearchCommit(repo.path, query.toLowerCase(), signal);
      exact = matches.get(resolved);
      if (exact?.isStash) exact = undefined;
      let reachable = history.starts.includes(resolved);
      if (resolved && !exact && !reachable && history.starts.length) {
        // Subtract all visible history. An empty range puts the commit in this view.
        const remaining = await this.run(['rev-list', '--max-count=1', '--stdin'], {
          cwd: repo.path,
          signal,
          stdin: resolved + '\n^' + history.starts.join('\n^') + '\n',
        });
        reachable = remaining.stdout.length === 0;
      }
      if (reachable && !exact) {
        const { parser, formatArgs } = rawHistoryStream('log');
        await this.run(['log', '-1', ...formatArgs, resolved, '--'], {
          cwd: repo.path,
          signal,
          onStdout: (b) => parser.push(b),
        });
        [exact] = parser.finish();
      }
      exact ??= history.stashes.find((stash) => stash.oid === resolved);
    }
    this.history(id, cursor);
    if (exact) matches.delete(exact.oid);
    const commits = [...matches.values()].sort((a, b) => b.committer.time - a.committer.time);
    if (exact) commits.unshift(exact);
    return { cursor, commits: commits.slice(0, 100), truncated: commits.length > 100 };
  }
  private workingTrees = new Map<string, WorkingTree>();
  private working(id: string) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    if (!this.dataDir)
      throw new GitError(
        'PROFILE_REQUIRED',
        'A profile directory is required for recoverable working-tree operations',
      );
    let work = this.workingTrees.get(id);
    if (!work) {
      work = new WorkingTree(this.git, repo, this.dataDir, this.editorHelper);
      this.workingTrees.set(id, work);
    }
    return work;
  }
  private remoteManager(
    id: string,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderRemoteAuthorization,
  ) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return {
      repo,
      manager: new Remotes(
        (args, options) => this.run(args, { ...options, cwd: repo.path }),
        onProgress,
        authentication,
        provider,
      ),
    };
  }
  remotes(id: string, signal?: AbortSignal) {
    const { repo, manager } = this.remoteManager(id);
    return this.queue(repo.commonDir).run(false, () => manager.state(signal), signal);
  }
  providerRemoteTarget(
    id: string,
    name: string,
    direction: 'fetch' | 'push',
    signal?: AbortSignal,
  ) {
    const { repo, manager } = this.remoteManager(id);
    return this.queue(repo.commonDir).run(
      false,
      () => manager.providerTarget(name, direction, signal),
      signal,
    );
  }
  deleteRemotePreview(
    id: string,
    selection: DeleteRemoteSelection,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderRemoteAuthorization,
  ) {
    const { repo, manager } = this.remoteManager(id, onProgress, authentication, provider);
    return this.queue(repo.commonDir).run(
      false,
      () => manager.deletePreview(selection, signal),
      signal,
    );
  }
  deleteRemote(
    id: string,
    plan: DeleteRemotePlan,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderRemoteAuthorization,
  ) {
    const { repo, manager } = this.remoteManager(id, onProgress, authentication, provider);
    return this.queue(repo.commonDir).run(true, () => manager.delete(plan, signal), signal);
  }
  pushPreview(
    id: string,
    selection: PushSelection,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderRemoteAuthorization,
  ) {
    const { repo, manager } = this.remoteManager(id, onProgress, authentication, provider);
    return this.queue(repo.commonDir).run(
      false,
      () => manager.pushPreview(selection, signal),
      signal,
    );
  }
  push(
    id: string,
    options: PushOptions,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderRemoteAuthorization,
  ) {
    const { repo, manager } = this.remoteManager(id, onProgress, authentication, provider);
    return this.queue(repo.commonDir).run(true, () => manager.push(options, signal), signal);
  }
  conflictPreview(id: string, pathBytes: string, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      false,
      () => work.conflictPreview(pathBytes, signal),
      signal,
    );
  }
  resolveConflict(id: string, options: ResolveConflict, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.resolveConflict(options, signal),
      signal,
    );
  }
  mergePrediction(id: string, head: string, target: string, signal?: AbortSignal) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () =>
        predictMerge(
          (args, options) => this.run(args, { cwd: repo.path, ...options }),
          head,
          target,
          signal,
        ),
      signal,
    );
  }
  commitFiles(id: string, oid: string, parent?: string, signal?: AbortSignal) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () =>
        commitFiles(
          (args, options) => this.run(args, { cwd: repo.path, ...options }),
          oid,
          parent,
          signal,
        ),
      signal,
    );
  }
  commitSignature(id: string, oid: string, signal?: AbortSignal) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () =>
        commitSignature(
          (args, options) => this.run(args, { cwd: repo.path, ...options }),
          oid,
          signal,
        ),
      signal,
    );
  }
  commitComparison(id: string, options: CommitComparisonOptions, signal?: AbortSignal) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () =>
        commitComparison(
          (args, options) => this.run(args, { cwd: repo.path, ...options }),
          options,
          signal,
        ),
      signal,
    );
  }
  fileHistory(id: string, options: FileHistoryOptions, signal?: AbortSignal) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () =>
        fileHistory(
          (args, settings) => this.run(args, { cwd: repo.path, ...settings }),
          options,
          signal,
        ),
      signal,
    );
  }
  trackedFiles(id: string, signal?: AbortSignal) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () =>
        trackedFiles(
          (args, settings) => this.run(args, { cwd: repo.path, ...settings }),
          { isBare: repo.isBare, headOid: repo.head.oid },
          signal,
        ),
      signal,
    );
  }
  blame(
    id: string,
    options: BlameOptions,
    signal: AbortSignal | undefined,
    onLines: (lines: BlameLine[]) => void,
  ) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () =>
        blame(
          (args, settings) => this.run(args, { cwd: repo.path, ...settings }),
          options,
          signal,
          onLines,
        ),
      signal,
    );
  }
  resetPreview(id: string, selection: ResetSelection, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      false,
      () => work.resetPreview(selection, signal),
      signal,
    );
  }
  reset(id: string, selection: ResetSelection, token: string, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.reset(selection, token, signal),
      signal,
    );
  }
  startOperation(
    id: string,
    options: StartOperation,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
  ) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.startOperation(options, signal, onProgress),
      signal,
    );
  }
  interactiveRebasePreview(id: string, base: string, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      false,
      () => work.interactiveRebasePreview(base, signal),
      signal,
    );
  }
  interactiveRebase(
    id: string,
    options: InteractiveRebase,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    edit?: GitEditor,
  ) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.interactiveRebase(options, signal, onProgress, edit),
      signal,
    );
  }
  operationAction(
    id: string,
    options: OperationAction,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    edit?: GitEditor,
  ) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.operationAction(options, signal, onProgress, edit),
      signal,
    );
  }
  operationState(id: string, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(false, () => work.operationState(signal), signal);
  }
  providerPullPreview(id: string, options: PullOptions, signal?: AbortSignal) {
    const work = this.working(id);
    const { repo, manager } = this.remoteManager(id);
    return this.queue(repo.commonDir).run(
      false,
      async () => {
        const context = await work.pullContext(options, signal);
        if (context.remote === '.')
          throw new GitError(
            'PROVIDER_PULL_LOCAL',
            'This upstream is local. Use Git credential helpers for this pull.',
          );
        const target = await manager.providerTarget(context.remote, 'fetch', signal);
        if (JSON.stringify(await work.pullContext(options, signal)) !== JSON.stringify(context))
          throw new GitError(
            'STALE_PULL',
            'The branch or upstream changed during review. Review the pull again.',
          );
        return { target, upstream: context.upstream };
      },
      signal,
    );
  }
  pull(
    id: string,
    options: PullOptions,
    signal?: AbortSignal,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderRemoteAuthorization,
  ) {
    const work = this.working(id);
    const { repo, manager } = this.remoteManager(id, onProgress, authentication, provider);
    return this.queue(repo.commonDir).run(
      true,
      async () => {
        const context = await work.pullContext(options, signal);
        if (provider && context.remote === '.')
          throw new GitError(
            'PROVIDER_PULL_LOCAL',
            'This upstream is local. Use Git credential helpers for this pull.',
          );
        if (context.remote !== '.') await manager.fetch(context.remote, signal);
        return work
          .integratePull(options, context, signal, onProgress, authentication, provider)
          .catch((error: unknown) => {
            if (error instanceof GitError) throw transportError(error);
            throw error;
          });
      },
      signal,
    );
  }
  fetch(
    id: string,
    name: string,
    signal?: AbortSignal,
    background = false,
    onProgress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    provider?: ProviderRemoteAuthorization,
  ) {
    const { repo, manager } = this.remoteManager(id, onProgress, authentication, provider);
    return this.queue(repo.commonDir).run(
      true,
      () => manager.fetch(name, signal, background),
      signal,
    );
  }
  remote(id: string, options: RemoteOptions, signal?: AbortSignal) {
    const { repo, manager } = this.remoteManager(id);
    return this.queue(repo.commonDir).run(true, () => manager.change(options, signal), signal);
  }
  stashAction(id: string, options: StashActionOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.stashAction(options, signal),
      signal,
    );
  }
  stashes(id: string, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(false, () => work.stashes(signal), signal);
  }
  private worktreeManager(id: string) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return {
      repo,
      manager: new Worktrees(repo, (args, options) => this.run(args, options), this.worktreePrunes),
    };
  }
  private gitFlowManager(id: string) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return {
      repo,
      manager: new GitFlow(
        repo,
        (args, options) => this.run(args, options ?? {}),
        this.gitFlowPlans,
      ),
    };
  }
  gitFlowState(id: string, signal?: AbortSignal) {
    const { repo, manager } = this.gitFlowManager(id);
    return this.queue(repo.commonDir).run(false, () => manager.state(signal), signal);
  }
  gitFlowInit(id: string, options: GitFlowInitOptions, signal?: AbortSignal) {
    const { repo, manager } = this.gitFlowManager(id);
    return this.queue(repo.commonDir).run(true, () => manager.init(options, signal), signal);
  }
  gitFlowStart(id: string, options: GitFlowStartOptions, signal?: AbortSignal) {
    const { repo, manager } = this.gitFlowManager(id);
    return this.queue(repo.commonDir).run(true, () => manager.start(options, signal), signal);
  }
  gitFlowFinishPreview(id: string, options: GitFlowFinishOptions, signal?: AbortSignal) {
    const { repo, manager } = this.gitFlowManager(id);
    return this.queue(repo.commonDir).run(
      false,
      () => manager.previewFinish(options, signal),
      signal,
    );
  }
  gitFlowFinish(id: string, token: string, signal?: AbortSignal) {
    const { repo, manager } = this.gitFlowManager(id);
    return this.queue(repo.commonDir).run(true, () => manager.finish(token, signal), signal);
  }
  private submoduleManager(id: string) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return { repo, manager: new Submodules(repo, (args, options) => this.run(args, options)) };
  }
  lfsState(id: string, signal?: AbortSignal) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return this.queue(repo.commonDir).run(
      false,
      () => lfsState((args, options) => this.run(args, { ...options, cwd: repo.path }), signal),
      signal,
    );
  }
  private lfsTransfers(id: string) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return {
      repo,
      manager: new LfsTransfers(
        repo,
        (args, options) => this.run(args, { ...options, cwd: repo.path }),
        this.lfsPullPlans,
        this.lfsLockPlans,
        this.lfsUnlockPlans,
      ),
    };
  }
  private lfsInstaller(id: string) {
    const repo = this.repositories.get(id);
    if (!repo) throw new GitError('UNKNOWN_REPOSITORY', 'Open this repository first');
    return {
      repo,
      manager: new LfsSetup(
        repo,
        (args, options) => this.run(args, { ...options, cwd: repo.path }),
        this.lfsSetupPlans,
      ),
    };
  }
  lfsSetupPreview(id: string, skipSmudge: boolean, signal?: AbortSignal) {
    const { repo, manager } = this.lfsInstaller(id);
    return this.queue(repo.commonDir).run(false, () => manager.preview(skipSmudge, signal), signal);
  }
  lfsSetup(id: string, token: string, signal?: AbortSignal) {
    const { repo, manager } = this.lfsInstaller(id);
    return this.queue(repo.commonDir).run(true, () => manager.install(token, signal), signal);
  }
  lfsLocks(id: string, remote: string, signal?: AbortSignal, authentication?: NodeJS.ProcessEnv) {
    const { repo, manager } = this.lfsTransfers(id);
    // Serialize native LFS network commands and any local metadata they may write.
    return this.queue(repo.commonDir).run(
      true,
      () => manager.locks(remote, signal, authentication),
      signal,
    );
  }
  lfsLockPreview(id: string, remote: string, path: string, signal?: AbortSignal) {
    const { repo, manager } = this.lfsTransfers(id);
    return this.queue(repo.commonDir).run(
      false,
      () => manager.lockPreview(remote, path, signal),
      signal,
    );
  }
  lfsLock(id: string, token: string, signal?: AbortSignal, authentication?: NodeJS.ProcessEnv) {
    const { repo, manager } = this.lfsTransfers(id);
    return this.queue(repo.commonDir).run(
      true,
      () => manager.lock(token, signal, authentication),
      signal,
    );
  }
  lfsUnlockPreview(
    id: string,
    remote: string,
    target: { path?: string; lockId?: string },
    signal?: AbortSignal,
  ) {
    const { repo, manager } = this.lfsTransfers(id);
    return this.queue(repo.commonDir).run(
      false,
      () => manager.unlockPreview(remote, target, signal),
      signal,
    );
  }
  lfsUnlock(
    id: string,
    token: string,
    force: boolean,
    signal?: AbortSignal,
    authentication?: NodeJS.ProcessEnv,
  ) {
    const { repo, manager } = this.lfsTransfers(id);
    return this.queue(repo.commonDir).run(
      true,
      () => manager.unlock(token, force, signal, authentication),
      signal,
    );
  }
  lfsPullPreview(id: string, remote: string, signal?: AbortSignal) {
    const { repo, manager } = this.lfsTransfers(id);
    return this.queue(repo.commonDir).run(false, () => manager.preview(remote, signal), signal);
  }
  lfsPull(
    id: string,
    token: string,
    signal?: AbortSignal,
    progress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
    allowLocal = false,
  ) {
    const { repo, manager } = this.lfsTransfers(id);
    return this.queue(repo.commonDir).run(
      true,
      () => manager.pull(token, signal, progress, authentication, allowLocal),
      signal,
    );
  }
  submodules(id: string, signal?: AbortSignal) {
    const { repo, manager } = this.submoduleManager(id);
    return this.queue(repo.commonDir).run(false, () => manager.list(signal), signal);
  }
  submoduleAddPreview(
    id: string,
    input: { url: string; path: string; branch?: string },
    signal?: AbortSignal,
  ) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleAdd(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleAddPlans,
    );
    return this.queue(repo.commonDir).run(false, () => manager.preview(input, signal), signal);
  }
  addSubmodule(
    id: string,
    token: string,
    allowLocal: boolean,
    signal?: AbortSignal,
    progress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
  ) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleAdd(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleAddPlans,
    );
    return this.queue(repo.commonDir).run(
      true,
      () => manager.add(token, allowLocal, signal, progress, authentication),
      signal,
    );
  }
  submoduleRemovePreview(id: string, submoduleId: string, revision: string, signal?: AbortSignal) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleRemove(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleRemovePlans,
    );
    return this.queue(repo.commonDir).run(
      false,
      () => manager.preview(submoduleId, revision, signal),
      signal,
    );
  }
  removeSubmodule(id: string, token: string, signal?: AbortSignal) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleRemove(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleRemovePlans,
    );
    return this.queue(repo.commonDir).run(true, () => manager.remove(token, signal), signal);
  }
  submoduleSyncPreview(id: string, signal?: AbortSignal) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleSync(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleSyncPlans,
    );
    return this.queue(repo.commonDir).run(false, () => manager.preview(signal), signal);
  }
  syncSubmodules(id: string, token: string, signal?: AbortSignal) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleSync(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleSyncPlans,
    );
    return this.queue(repo.commonDir).run(true, () => manager.sync(token, signal), signal);
  }
  submoduleUpdatePreview(id: string, signal?: AbortSignal) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleUpdates(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleUpdates,
    );
    return this.queue(repo.commonDir).run(false, () => manager.preview(signal), signal);
  }
  updateSubmodules(
    id: string,
    token: string,
    allowLocal: boolean,
    signal?: AbortSignal,
    progress?: (text: string) => void,
    authentication?: NodeJS.ProcessEnv,
  ) {
    const { repo } = this.submoduleManager(id);
    const manager = new SubmoduleUpdates(
      repo,
      (args, options) => this.run(args, options),
      this.submoduleUpdates,
    );
    return this.queue(repo.commonDir).run(
      true,
      () => manager.update(token, allowLocal, signal, progress, authentication),
      signal,
    );
  }
  openSubmodule(id: string, submoduleId: string, revision: string, signal?: AbortSignal) {
    const { repo, manager } = this.submoduleManager(id);
    return this.queue(repo.commonDir).run(
      false,
      async () => {
        const selected = await manager.select(submoduleId, revision, signal);
        const opened = await this.open(selected.path, signal);
        if (opened.path !== selected.path || opened.gitDir !== selected.gitDir)
          throw new GitError('SUBMODULE_REPLACED', 'Submodule checkout changed before opening');
        return opened;
      },
      signal,
    );
  }
  worktrees(id: string, signal?: AbortSignal) {
    const { repo, manager } = this.worktreeManager(id);
    return this.queue(repo.commonDir).run(false, () => manager.list(signal), signal);
  }
  addWorktree(id: string, path: string, options: WorktreeAdd, signal?: AbortSignal) {
    const { repo, manager } = this.worktreeManager(id);
    return this.queue(repo.commonDir).run(true, () => manager.add(path, options, signal), signal);
  }
  worktreeAction(id: string, options: WorktreeAction, signal?: AbortSignal) {
    const { repo, manager } = this.worktreeManager(id);
    return this.queue(repo.commonDir).run(true, () => manager.action(options, signal), signal);
  }
  worktreePrunePreview(id: string, signal?: AbortSignal) {
    const { repo, manager } = this.worktreeManager(id);
    return this.queue(repo.commonDir).run(false, () => manager.previewPrune(signal), signal);
  }
  pruneWorktrees(id: string, token: string, signal?: AbortSignal) {
    const { repo, manager } = this.worktreeManager(id);
    return this.queue(repo.commonDir).run(true, () => manager.prune(token, signal), signal);
  }
  openWorktree(id: string, worktreeId: string, revision: string, signal?: AbortSignal) {
    const { repo, manager } = this.worktreeManager(id);
    return this.queue(repo.commonDir).run(
      false,
      async () => {
        const entry = await manager.select(worktreeId, revision, signal);
        const opened = await this.open(entry.path, signal);
        if (opened.commonDir !== repo.commonDir)
          throw new GitError('WORKTREE_REPLACED', 'This folder belongs to another repository');
        return opened;
      },
      signal,
    );
  }
  stashPush(id: string, options: StashPushOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(true, () => work.stashPush(options, signal), signal);
  }
  reference(id: string, options: ReferenceOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(true, () => work.reference(options, signal), signal);
  }
  workingState(id: string, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(false, () => work.state(signal), signal);
  }
  files(id: string, action: 'stage' | 'unstage', paths: string[], signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.files(action, paths, signal),
      signal,
    );
  }
  workingComparison(id: string, options: WorkingComparisonOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      false,
      () => work.workingComparison(options, signal),
      signal,
    );
  }
  workingFile(id: string, options: WorkingFileOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      false,
      () => work.workingFile(options, signal),
      signal,
    );
  }
  saveWorkingFile(id: string, options: SaveWorkingFile, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.saveWorkingFile(options, signal),
      signal,
    );
  }
  diff(id: string, pathBytes: string, side: 'worktree' | 'index', signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      false,
      () => work.diff(pathBytes, side, signal),
      signal,
    );
  }
  patch(id: string, options: PatchOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(true, () => work.patch(options, signal), signal);
  }
  discardLines(id: string, options: DiscardLinesOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.discardLines(options, signal),
      signal,
    );
  }
  discardPreview(id: string, paths: string[], signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      false,
      () => work.discardPreview(paths, signal),
      signal,
    );
  }
  discard(id: string, paths: string[], token: string, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(
      true,
      () => work.discard(paths, token, signal),
      signal,
    );
  }
  commit(id: string, options: CommitOptions, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(true, () => work.commit(options, signal), signal);
  }
  undo(id: string, redo = false, signal?: AbortSignal) {
    const work = this.working(id);
    return this.queue(work.repo.commonDir).run(true, () => work.undo(redo, signal), signal);
  }
  async dispose() {
    await this.discardOpenPreload();
    this.cache?.stopReadingTails();
    this.worktreePrunes.clear();
    this.gitFlowPlans.clear();
    this.submoduleUpdates.clear();
    this.submoduleSyncPlans.clear();
    this.submoduleAddPlans.clear();
    this.submoduleRemovePlans.clear();
    this.lfsPullPlans.clear();
    this.lfsLockPlans.clear();
    this.lfsUnlockPlans.clear();
    this.lfsSetupPlans.clear();
    await Promise.all([...this.histories.values()].map((cursor) => cursor.close()));
    this.histories.clear();
    if (this.pendingCache) await this.pendingCache;
    await this.cache?.flush();
  }
}
