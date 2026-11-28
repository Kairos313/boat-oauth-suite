import crypto from "node:crypto";
import type { BoatSnapshotTreeEntry, BoatSnapshotTreeResponse } from "@suite/boat-core";
import type {
  DiffHunk,
  DiffLine,
  DiffResponse,
  FileChange,
  FileDiff,
  SnapshotSide,
} from "../shared/types.ts";

/** Minimal read surface the diff needs; BoatClient satisfies it, tests can fake it. */
export interface SnapshotReader {
  getTree(snapshotId: string): Promise<BoatSnapshotTreeResponse>;
  getFileText(snapshotId: string, path: string): Promise<string>;
}

/** Snapshots are immutable, so a (snapshot, path) content hash never goes stale. */
export interface FileHashCache {
  get(snapshotId: string, path: string): { size: number; sha256: string } | null;
  put(snapshotId: string, path: string, size: number, sha256: string): void;
}

export interface DiffLimits {
  /** Same-size files up to this size are read to detect content changes. */
  smallFileMaxBytes: number;
  /** Upper bound on same-size files read per request. */
  maxContentChecks: number;
  /** Per-side cap for the selected file's line diff. */
  maxDiffBytes: number;
  /** Cap on diff lines returned for the selected file. */
  maxDiffLines: number;
  /** Cap on a single rendered line. */
  maxLineLength: number;
  /** Cap on entries in the file list. */
  maxFiles: number;
  contextLines: number;
  concurrency: number;
}

export const DEFAULT_DIFF_LIMITS: DiffLimits = {
  smallFileMaxBytes: 64 * 1024,
  maxContentChecks: 150,
  maxDiffBytes: 512 * 1024,
  maxDiffLines: 4000,
  maxLineLength: 2000,
  maxFiles: 5000,
  contextLines: 3,
  concurrency: 6,
};

export class DiffError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "DiffError";
    this.status = status;
    this.code = code;
  }
}

const SNAPSHOT_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isValidSnapshotId(id: string): boolean {
  return SNAPSHOT_ID_REGEX.test(id);
}

/**
 * Rejects anything that is not a plain relative path. The diff additionally requires the path to be
 * listed in one of the two snapshot trees, so only paths Boat itself reported are ever sent upstream.
 */
export function validateSnapshotPath(raw: string): string {
  if (raw.length === 0 || raw.length > 1024) {
    throw new DiffError(400, "invalid_path", "Path must be 1-1024 characters");
  }
  if (raw.includes("\0") || raw.includes("\\") || raw.startsWith("/")) {
    throw new DiffError(400, "invalid_path", "Path must be relative to the snapshot root");
  }
  for (const segment of raw.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new DiffError(400, "invalid_path", "Path must not contain empty, '.' or '..' segments");
    }
  }
  return raw;
}

function sha256(text: string): string {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

type Op = { type: "context" | "add" | "del"; oldIdx: number; newIdx: number };

/** Edit distance budget; past it the changed region is reported as one replace block. */
const MAX_EDIT_DISTANCE = 2000;

/** Myers O(ND) line diff over interned line ids, after trimming the common prefix and suffix. */
export function diffSequences(a: readonly number[], b: readonly number[], maxD = MAX_EDIT_DISTANCE): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const ops: Op[] = [];
  for (let i = 0; i < start; i++) ops.push({ type: "context", oldIdx: i, newIdx: i });

  const n = endA - start;
  const m = endB - start;
  const middle = n === 0 || m === 0 ? null : myersMiddle(a, b, start, n, m, maxD);
  if (middle) {
    ops.push(...middle);
  } else {
    for (let i = 0; i < n; i++) ops.push({ type: "del", oldIdx: start + i, newIdx: -1 });
    for (let j = 0; j < m; j++) ops.push({ type: "add", oldIdx: -1, newIdx: start + j });
  }

  for (let i = endA, j = endB; i < a.length; i++, j++) ops.push({ type: "context", oldIdx: i, newIdx: j });
  return ops;
}

function myersMiddle(
  a: readonly number[],
  b: readonly number[],
  base: number,
  n: number,
  m: number,
  maxD: number
): Op[] | null {
  const max = Math.min(n + m, maxD);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] holds v over k in [-d-1, d+1] as it was before round d.
  const trace: Int32Array[] = [];
  let found = -1;

  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!)) x = v[off + k + 1]!;
      else x = v[off + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[base + x] === b[base + y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;

  const rev: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const vd = trace[d]!;
    const at = (k: number) => vd[k + d + 1]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      rev.push({ type: "context", oldIdx: base + x, newIdx: base + y });
    }
    if (x === prevX) {
      y--;
      rev.push({ type: "add", oldIdx: -1, newIdx: base + y });
    } else {
      x--;
      rev.push({ type: "del", oldIdx: base + x, newIdx: -1 });
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    rev.push({ type: "context", oldIdx: base + x, newIdx: base + y });
  }
  return rev.reverse();
}

interface SplitText {
  lines: string[];
  /** False when the last line has no trailing newline. */
  endsWithNewline: boolean;
}

function splitLines(text: string): SplitText {
  if (text === "") return { lines: [], endsWithNewline: true };
  const lines = text.split("\n");
  const endsWithNewline = lines[lines.length - 1] === "";
  if (endsWithNewline) lines.pop();
  return { lines, endsWithNewline };
}

function clip(line: string, max: number): string {
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

export interface LineDiffResult {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  truncated: boolean;
}

export function computeLineDiff(
  oldText: string,
  newText: string,
  opts: { contextLines: number; maxLines: number; maxLineLength: number; fullContext?: boolean }
): LineDiffResult {
  const a = splitLines(oldText);
  const b = splitLines(newText);

  // A line that differs only by its missing trailing newline must not compare equal.
  const ids = new Map<string, number>();
  const intern = (side: SplitText): number[] =>
    side.lines.map((line, i) => {
      const key = i === side.lines.length - 1 && !side.endsWithNewline ? `${line}\n\0eof` : line;
      let id = ids.get(key);
      if (id === undefined) {
        id = ids.size;
        ids.set(key, id);
      }
      return id;
    });

  const ops = diffSequences(intern(a), intern(b));
  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.type === "add") additions++;
    else if (op.type === "del") deletions++;
  }

  const toLine = (op: Op): DiffLine => {
    const isOld = op.type !== "add";
    const side = isOld ? a : b;
    const idx = isOld ? op.oldIdx : op.newIdx;
    const line: DiffLine = {
      type: op.type,
      oldNo: op.oldIdx >= 0 ? op.oldIdx + 1 : null,
      newNo: op.newIdx >= 0 ? op.newIdx + 1 : null,
      text: clip(side.lines[idx] ?? "", opts.maxLineLength),
    };
    return line;
  };

  // Mark which ops survive: every change plus `contextLines` around it (or everything in full mode).
  const keep = new Uint8Array(ops.length);
  if (opts.fullContext) {
    keep.fill(1);
  } else {
    for (let i = 0; i < ops.length; i++) {
      if (ops[i]!.type === "context") continue;
      const lo = Math.max(0, i - opts.contextLines);
      const hi = Math.min(ops.length - 1, i + opts.contextLines);
      for (let j = lo; j <= hi; j++) keep[j] = 1;
    }
  }

  const hunks: DiffHunk[] = [];
  let emitted = 0;
  let truncated = false;
  let current: DiffHunk | null = null;
  for (let i = 0; i < ops.length; i++) {
    if (!keep[i]) {
      current = null;
      continue;
    }
    if (emitted >= opts.maxLines) {
      truncated = true;
      break;
    }
    const line = toLine(ops[i]!);
    if (!current) {
      current = {
        oldStart: line.oldNo ?? nextOldNo(ops, i),
        oldLines: 0,
        newStart: line.newNo ?? nextNewNo(ops, i),
        newLines: 0,
        lines: [],
      };
      hunks.push(current);
    }
    current.lines.push(line);
    if (line.type !== "add") current.oldLines++;
    if (line.type !== "del") current.newLines++;
    emitted++;
  }

  return { hunks, additions, deletions, truncated };
}

/** Line number a hunk starts at on the old side when its first line is an insertion. */
function nextOldNo(ops: Op[], from: number): number {
  for (let i = from; i < ops.length; i++) if (ops[i]!.oldIdx >= 0) return ops[i]!.oldIdx + 1;
  for (let i = from - 1; i >= 0; i--) if (ops[i]!.oldIdx >= 0) return ops[i]!.oldIdx + 2;
  return 0;
}

function nextNewNo(ops: Op[], from: number): number {
  for (let i = from; i < ops.length; i++) if (ops[i]!.newIdx >= 0) return ops[i]!.newIdx + 1;
  for (let i = from - 1; i >= 0; i--) if (ops[i]!.newIdx >= 0) return ops[i]!.newIdx + 2;
  return 0;
}

export function formatUnifiedDiff(path: string, status: FileChange["status"], hunks: DiffHunk[]): string {
  if (hunks.length === 0) return "";
  const out: string[] = [
    `--- ${status === "added" ? "/dev/null" : `a/${path}`}`,
    `+++ ${status === "removed" ? "/dev/null" : `b/${path}`}`,
  ];
  for (const h of hunks) {
    out.push(`@@ -${h.oldLines === 0 ? 0 : h.oldStart},${h.oldLines} +${h.newLines === 0 ? 0 : h.newStart},${h.newLines} @@`);
    for (const l of h.lines) {
      out.push(`${l.type === "add" ? "+" : l.type === "del" ? "-" : " "}${l.text}`);
    }
  }
  return `${out.join("\n")}\n`;
}

function looksBinary(text: string): boolean {
  return text.slice(0, 8192).includes("\0");
}

function fileEntries(tree: BoatSnapshotTreeResponse): Map<string, BoatSnapshotTreeEntry> {
  const map = new Map<string, BoatSnapshotTreeEntry>();
  for (const entry of tree.entries ?? []) {
    if (entry.kind === "dir") continue;
    map.set(entry.path, entry);
  }
  return map;
}

function toSide(snapshotId: string, tree: BoatSnapshotTreeResponse): SnapshotSide {
  return {
    snapshotId,
    sandboxId: tree.sandboxId,
    generation: tree.generation,
    fileCount: tree.fileCount,
    totalSizeBytes: tree.totalSizeBytes,
    treeAvailable: tree.treeAvailable !== false,
    truncated: Boolean(tree.truncated),
  };
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export async function computeSnapshotDiff(
  reader: SnapshotReader,
  cache: FileHashCache | null,
  params: { from: string; to: string; path?: string | null; limits?: Partial<DiffLimits> }
): Promise<DiffResponse> {
  const limits = { ...DEFAULT_DIFF_LIMITS, ...params.limits };
  const { from, to } = params;
  if (!isValidSnapshotId(from) || !isValidSnapshotId(to)) {
    throw new DiffError(400, "invalid_snapshot_id", "from and to must be snapshot ids");
  }
  const selected = params.path ? validateSnapshotPath(params.path) : null;

  const sameSnapshot = from === to;
  const [fromTree, toTree] = sameSnapshot
    ? await reader.getTree(from).then((t) => [t, t] as const)
    : await Promise.all([reader.getTree(from), reader.getTree(to)]);

  const fromFiles = fileEntries(fromTree);
  const toFiles = fileEntries(toTree);
  if (selected && !fromFiles.has(selected) && !toFiles.has(selected)) {
    throw new DiffError(404, "path_not_in_snapshots", "Path is not a file in either snapshot");
  }

  const changes = new Map<string, FileChange>();
  const sameSize: FileChange[] = [];
  for (const p of new Set([...fromFiles.keys(), ...toFiles.keys()])) {
    const a = fromFiles.get(p);
    const b = toFiles.get(p);
    const change: FileChange = {
      path: p,
      status: "unchanged",
      kind: (b ?? a)!.kind === "symlink" ? "symlink" : "file",
      fromSize: a ? (a.size ?? null) : null,
      toSize: b ? (b.size ?? null) : null,
      contentChecked: true,
    };
    if (!a) change.status = "added";
    else if (!b) change.status = "removed";
    else if (a.kind !== b.kind || change.fromSize !== change.toSize) change.status = "modified";
    else if (!sameSnapshot && change.fromSize !== 0) {
      // The tree only carries { path, kind, size }: equal sizes do not prove equal bytes.
      change.contentChecked = false;
      sameSize.push(change);
    }
    changes.set(p, change);
  }

  // Texts of the selected file are kept so the line diff below does not fetch them twice.
  const selectedTexts = new Map<string, string>();
  const hashOf = async (snapshotId: string, path: string, size: number): Promise<string> => {
    const cached = cache?.get(snapshotId, path);
    if (cached && cached.size === size && path !== selected) return cached.sha256;
    const text = await reader.getFileText(snapshotId, path);
    if (path === selected) selectedTexts.set(snapshotId, text);
    const digest = sha256(text);
    cache?.put(snapshotId, path, size, digest);
    return digest;
  };

  const toCheck = sameSize
    .filter((c) => c.kind === "file" && c.fromSize !== null)
    .filter((c) => (c.path === selected ? c.fromSize! <= limits.maxDiffBytes : c.fromSize! <= limits.smallFileMaxBytes))
    .sort((x, y) => Number(y.path === selected) - Number(x.path === selected))
    .slice(0, limits.maxContentChecks);

  await mapLimit(toCheck, limits.concurrency, async (change) => {
    try {
      const [ha, hb] = await Promise.all([
        hashOf(from, change.path, change.fromSize!),
        hashOf(to, change.path, change.toSize!),
      ]);
      change.contentChecked = true;
      if (ha !== hb) change.status = "modified";
    } catch {
      // Unreadable file: leave it as size-equal and flagged unverified rather than failing the diff.
    }
  });

  // Diff the selected file first: reading its bytes can still flip an unverified entry to modified.
  let file: FileDiff | null = null;
  if (selected) {
    file = await diffSelectedFile(reader, changes.get(selected)!, { from, to, limits, selectedTexts });
  }

  const all = Array.from(changes.values()).sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  const summary = { added: 0, removed: 0, modified: 0, unchanged: 0, unverified: 0 };
  for (const c of all) {
    summary[c.status]++;
    if (!c.contentChecked) summary.unverified++;
  }

  let files = all;
  let filesTruncated = false;
  if (all.length > limits.maxFiles) {
    filesTruncated = true;
    const changed = all.filter((c) => c.status !== "unchanged" || c.path === selected);
    const rest = all.filter((c) => c.status === "unchanged" && c.path !== selected);
    files = [...changed, ...rest].slice(0, limits.maxFiles).sort((x, y) => (x.path < y.path ? -1 : 1));
  }

  return {
    ok: true,
    from: toSide(from, fromTree),
    to: toSide(to, toTree),
    summary,
    files,
    filesTruncated,
    file,
  };
}

async function diffSelectedFile(
  reader: SnapshotReader,
  change: FileChange,
  ctx: { from: string; to: string; limits: DiffLimits; selectedTexts: Map<string, string> }
): Promise<FileDiff> {
  const { limits } = ctx;
  const base: FileDiff = {
    path: change.path,
    status: change.status,
    binary: false,
    tooLarge: false,
    truncated: false,
    additions: 0,
    deletions: 0,
    fromSize: change.fromSize,
    toSize: change.toSize,
    hunks: [],
    unified: "",
  };

  const hasOld = change.status !== "added";
  const hasNew = change.status !== "removed";
  if ((hasOld && (change.fromSize ?? 0) > limits.maxDiffBytes) || (hasNew && (change.toSize ?? 0) > limits.maxDiffBytes)) {
    return { ...base, tooLarge: true };
  }

  const read = async (snapshotId: string): Promise<string> =>
    ctx.selectedTexts.get(snapshotId) ?? (await reader.getFileText(snapshotId, change.path));

  const sameSnapshot = ctx.from === ctx.to;
  const oldText = hasOld ? await read(ctx.from) : "";
  const newText = !hasNew ? "" : sameSnapshot ? oldText : await read(ctx.to);

  // The tree size is advisory; enforce the cap on what was actually returned.
  if (Buffer.byteLength(oldText, "utf8") > limits.maxDiffBytes || Buffer.byteLength(newText, "utf8") > limits.maxDiffBytes) {
    return { ...base, tooLarge: true };
  }
  if (hasOld && hasNew && !sameSnapshot) {
    change.contentChecked = true;
    if (change.status === "unchanged" && oldText !== newText) change.status = "modified";
    base.status = change.status;
  }
  if (looksBinary(oldText) || looksBinary(newText)) {
    return { ...base, binary: true };
  }

  const result = computeLineDiff(oldText, newText, {
    contextLines: limits.contextLines,
    maxLines: limits.maxDiffLines,
    maxLineLength: limits.maxLineLength,
    // An unchanged file has no hunks to show, so return its content for inspection.
    fullContext: change.status === "unchanged",
  });

  return {
    ...base,
    additions: result.additions,
    deletions: result.deletions,
    truncated: result.truncated,
    hunks: result.hunks,
    unified: change.status === "unchanged" ? "" : formatUnifiedDiff(change.path, change.status, result.hunks),
  };
}
