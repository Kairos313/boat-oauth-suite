import { type ReactNode, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  FileCode2,
  Folder,
  FolderOpen,
  Rows3,
  TriangleAlert,
} from "lucide-react";
import { buildSplitRows, intralineRange } from "../../shared/split-rows.ts";
import type {
  DiffHunk,
  DiffLine,
  DiffResponse,
  FileChange,
  FileChangeStatus,
  FileDiff,
  TimelineNode,
} from "../../shared/types.ts";
import { formatBytes, formatClock } from "../format.ts";
import { Badge, Button, EmptyState } from "./ui.tsx";

export type DiffView = "split" | "unified";

export interface DiffPanelProps {
  nodes: TimelineNode[];
  baseId: string | null;
  targetId: string | null;
  diff: DiffResponse | null;
  loading: boolean;
  error: string | null;
  selectedPath: string | null;
  view: DiffView;
  onSelectBase: (snapshotId: string) => void;
  onSelectTarget: (snapshotId: string) => void;
  onSwap: () => void;
  onDiffPrevious: () => void;
  onSelectPath: (path: string) => void;
  onViewChange: (view: DiffView) => void;
}

const STATUS_META: Record<FileChangeStatus, { letter: string; text: string; label: string }> = {
  added: { letter: "A", text: "text-emerald-400", label: "added" },
  modified: { letter: "M", text: "text-amber-300", label: "modified" },
  removed: { letter: "D", text: "text-rose-400", label: "removed" },
  unchanged: { letter: "·", text: "text-zinc-600", label: "unchanged" },
};

function nodeLabel(node: TimelineNode): string {
  const gen = node.generation !== null ? `#${node.generation}` : "saved";
  const saved = node.checkpoints.length > 0 ? ` ◆ ${node.checkpoints[0]!.name}` : "";
  return `${gen} · ${formatClock(node.at)}${saved}`;
}

export function DiffPanel(props: DiffPanelProps) {
  const { nodes, baseId, targetId, diff, selectedPath, view } = props;
  const selectable = nodes.filter((n) => n.snapshotId !== null);
  const target = selectable.find((n) => n.snapshotId === targetId);
  const canDiffPrevious = Boolean(target?.previousSnapshotId) && target?.previousSnapshotId !== baseId;
  const [showUnchanged, setShowUnchanged] = useState(false);

  const changedCount = diff ? diff.summary.added + diff.summary.modified + diff.summary.removed : 0;
  // With nothing changed, the full tree is the only useful thing to show.
  const listAll = showUnchanged || (diff !== null && changedCount === 0);
  const visibleFiles = useMemo(
    () => (diff ? diff.files.filter((f) => listAll || f.status !== "unchanged" || f.path === selectedPath) : []),
    [diff, listAll, selectedPath]
  );

  if (selectable.length === 0) {
    return (
      <EmptyState
        icon={<FileCode2 className="h-8 w-8" />}
        title="Nothing to diff yet"
        detail="Once this sandbox has a snapshot, pick a Base and a Target to see exactly what the agent changed."
      />
    );
  }

  return (
    <div data-testid="diff-panel" className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2 border-b border-zinc-800/80 bg-zinc-900/30 p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <SnapshotSelect
            label="Base"
            tone="rose"
            testId="base-select"
            value={baseId}
            nodes={selectable}
            onChange={props.onSelectBase}
          />
          <button
            type="button"
            onClick={props.onSwap}
            title="Swap Base and Target"
            aria-label="Swap Base and Target"
            data-testid="swap-diff"
            className="cursor-pointer rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-100"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <SnapshotSelect
            label="Target"
            tone="emerald"
            testId="target-select"
            value={targetId}
            nodes={selectable}
            onChange={props.onSelectTarget}
          />
          <Button
            disabled={!canDiffPrevious}
            title="Compare the Target against the snapshot taken just before it"
            data-testid="diff-vs-previous"
            onClick={props.onDiffPrevious}
            icon={<ArrowLeftRight className="h-3.5 w-3.5" />}
          >
            Diff vs Previous
          </Button>

          <div className="ml-auto inline-flex rounded-md border border-zinc-800 bg-zinc-900 p-0.5" role="group" aria-label="Diff layout">
            {(["split", "unified"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={view === mode}
                data-testid={`view-${mode}`}
                onClick={() => props.onViewChange(mode)}
                className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded px-2 text-[11px] font-semibold capitalize transition ${
                  view === mode ? "bg-sky-500/20 text-sky-200" : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                {mode === "split" ? <Columns2 className="h-3 w-3" /> : <Rows3 className="h-3 w-3" />}
                {mode}
              </button>
            ))}
          </div>
        </div>

        {diff && (
          <div data-testid="diff-summary" className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px]">
            <span className="text-emerald-400" data-testid="summary-added">+{diff.summary.added} added</span>
            <span className="text-amber-300" data-testid="summary-modified">~{diff.summary.modified} modified</span>
            <span className="text-rose-400" data-testid="summary-removed">−{diff.summary.removed} removed</span>
            <span className="text-zinc-500">{diff.summary.unchanged} unchanged</span>
            {diff.summary.unverified > 0 && (
              <span
                className="inline-flex items-center gap-1 text-amber-400/90"
                title="These files have the same size in both snapshots and were too large to read, so they are assumed unchanged. Select one to check its content."
              >
                <TriangleAlert className="h-3 w-3" />
                {diff.summary.unverified} same-size, unread
              </span>
            )}
            {(diff.from.truncated || diff.to.truncated || diff.filesTruncated) && (
              <span className="text-amber-400/90" title="Boat truncated a snapshot tree or the file list hit the display cap">
                partial file list
              </span>
            )}
          </div>
        )}
      </div>

      <div className="relative h-0.5 shrink-0 overflow-hidden bg-zinc-900">
        {props.loading && <span className="rw-sweep absolute inset-y-0 w-1/4 bg-sky-400/70" />}
      </div>

      {props.error ? (
        <EmptyState icon={<TriangleAlert className="h-7 w-7 text-rose-400" />} title="Could not load this diff" detail={props.error} />
      ) : !diff ? (
        <EmptyState title="Loading diff…" />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[minmax(200px,260px)_minmax(0,1fr)]">
          <div className="flex max-h-56 min-h-0 flex-col border-b border-zinc-800/80 md:max-h-none md:border-b-0 md:border-r">
            <div className="flex shrink-0 items-center justify-between border-b border-zinc-800/60 px-2.5 py-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Files <span className="font-mono text-zinc-600">{visibleFiles.length}</span>
              </span>
              <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-zinc-500">
                <input
                  type="checkbox"
                  checked={listAll}
                  disabled={changedCount === 0}
                  data-testid="show-unchanged"
                  onChange={(e) => setShowUnchanged(e.target.checked)}
                  className="h-3 w-3 accent-sky-500"
                />
                show unchanged
              </label>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto py-1" data-testid="file-tree">
              {visibleFiles.length === 0 ? (
                <p className="p-3 text-xs text-zinc-500">No files in either snapshot.</p>
              ) : (
                <FileTree files={visibleFiles} selectedPath={selectedPath} onSelect={props.onSelectPath} />
              )}
            </div>
          </div>

          <div className="min-h-0 overflow-auto bg-zinc-950" data-testid="code-diff">
            {changedCount === 0 && !selectedPath ? (
              <EmptyState
                icon={<Check className="h-7 w-7 text-emerald-400" />}
                title="No changes between Base and Target"
                detail="Every file is byte-identical. Pick a file on the left to read its contents at this point."
              />
            ) : !diff.file ? (
              <EmptyState title="Select a file" detail="Choose a file from the tree to see its line diff." />
            ) : (
              <FileDiffView file={diff.file} view={view} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SnapshotSelect({
  label,
  tone,
  value,
  nodes,
  onChange,
  testId,
}: {
  label: string;
  tone: "rose" | "emerald";
  value: string | null;
  nodes: TimelineNode[];
  onChange: (snapshotId: string) => void;
  testId: string;
}) {
  return (
    <label className="inline-flex h-7 items-center overflow-hidden rounded-md border border-zinc-800 bg-zinc-900 text-xs focus-within:border-sky-500/60">
      <span
        className={`flex h-full items-center border-r border-zinc-800 px-2 text-[10px] font-semibold uppercase tracking-wider ${
          tone === "rose" ? "bg-rose-500/10 text-rose-300" : "bg-emerald-500/10 text-emerald-300"
        }`}
      >
        {label}
      </span>
      <select
        value={value ?? ""}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        className="h-full max-w-[220px] cursor-pointer appearance-none truncate bg-transparent pl-2 pr-6 font-mono text-[11px] text-zinc-100 focus:outline-none"
      >
        {[...nodes].reverse().map((node) => (
          <option key={node.key} value={node.snapshotId!} className="bg-zinc-900 text-zinc-100">
            {nodeLabel(node)}
          </option>
        ))}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none -ml-5 mr-1.5 h-3 w-3 shrink-0 text-zinc-500" />
    </label>
  );
}

interface TreeDir {
  name: string;
  path: string;
  dirs: Map<string, TreeDir>;
  files: FileChange[];
  changed: number;
}

function buildTree(files: readonly FileChange[]): TreeDir {
  const root: TreeDir = { name: "", path: "", dirs: new Map(), files: [], changed: 0 };
  for (const file of files) {
    const parts = file.path.split("/");
    let dir = root;
    if (file.status !== "unchanged") root.changed++;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i]!;
      let next = dir.dirs.get(name);
      if (!next) {
        next = { name, path: parts.slice(0, i + 1).join("/"), dirs: new Map(), files: [], changed: 0 };
        dir.dirs.set(name, next);
      }
      if (file.status !== "unchanged") next.changed++;
      dir = next;
    }
    dir.files.push(file);
  }
  return root;
}

function FileTree({
  files,
  selectedPath,
  onSelect,
}: {
  files: readonly FileChange[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
}) {
  const root = useMemo(() => buildTree(files), [files]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const renderDir = (dir: TreeDir, depth: number): ReactNode => (
    <>
      {[...dir.dirs.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((child) => {
          const open = !collapsed.has(child.path);
          return (
            <div key={child.path}>
              <button
                type="button"
                onClick={() => toggle(child.path)}
                aria-expanded={open}
                style={{ paddingLeft: 8 + depth * 12 }}
                className="flex w-full cursor-pointer items-center gap-1.5 py-[3px] pr-2 text-left text-xs text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200"
              >
                {open ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
                {open ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-sky-400/70" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-sky-400/70" />
                )}
                <span className="truncate font-mono text-[11px]">{child.name}</span>
                {child.changed > 0 && (
                  <span className="ml-auto rounded bg-zinc-800 px-1 font-mono text-[9px] text-zinc-400">{child.changed}</span>
                )}
              </button>
              {open && renderDir(child, depth + 1)}
            </div>
          );
        })}
      {[...dir.files]
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((file) => {
          const meta = STATUS_META[file.status];
          const name = file.path.slice(file.path.lastIndexOf("/") + 1);
          const active = file.path === selectedPath;
          return (
            <button
              key={file.path}
              type="button"
              onClick={() => onSelect(file.path)}
              data-testid={`file-${file.path}`}
              data-status={file.status}
              aria-current={active}
              title={`${file.path} — ${meta.label}${file.contentChecked ? "" : " (same size, content not read)"}`}
              style={{ paddingLeft: 8 + depth * 12 + 15 }}
              className={`flex w-full cursor-pointer items-center gap-1.5 border-l-2 py-[3px] pr-2 text-left ${
                active
                  ? "border-sky-400 bg-sky-500/10 text-zinc-50"
                  : "border-transparent text-zinc-300 hover:bg-zinc-800/50"
              }`}
            >
              <span className={`w-3 shrink-0 text-center font-mono text-[10px] font-bold ${meta.text}`}>{meta.letter}</span>
              <span
                className={`truncate font-mono text-[11px] ${
                  file.status === "removed" ? "text-zinc-500 line-through" : file.status === "unchanged" ? "text-zinc-500" : ""
                }`}
              >
                {name}
              </span>
              {!file.contentChecked && <TriangleAlert className="ml-auto h-3 w-3 shrink-0 text-amber-400/70" />}
            </button>
          );
        })}
    </>
  );

  return <div>{renderDir(root, 0)}</div>;
}

function FileDiffView({ file, view }: { file: FileDiff; view: DiffView }) {
  const [copied, setCopied] = useState(false);
  const meta = STATUS_META[file.status];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(file.unified);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // Clipboard can be blocked (permissions, insecure origin); the patch stays visible on screen.
    }
  };

  let body: ReactNode;
  if (file.binary) {
    body = <EmptyState title="Binary file" detail="This file is not text, so there is no line diff to show." />;
  } else if (file.tooLarge) {
    body = (
      <EmptyState
        title="File too large to diff here"
        detail={`${formatBytes(file.fromSize)} → ${formatBytes(file.toSize)}. Rewind caps line diffs to keep the page responsive.`}
      />
    );
  } else if (file.hunks.length === 0) {
    body = (
      <EmptyState
        title={file.status === "unchanged" ? "Empty file" : "No line changes"}
        detail={file.status === "unchanged" ? undefined : "The file changed without any visible line difference."}
      />
    );
  } else {
    body = (
      <div className="rw-code min-w-0" data-testid={`diff-${view}`}>
        {file.hunks.map((hunk, i) => (
          <div key={`${hunk.oldStart}-${hunk.newStart}-${i}`}>
            {file.status !== "unchanged" && (
              <div className="border-y border-sky-500/15 bg-sky-500/[0.07] px-3 py-0.5 text-[11px] text-sky-300/90">
                @@ −{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
              </div>
            )}
            {view === "split" && file.status !== "unchanged" ? <SplitHunk hunk={hunk} /> : <UnifiedHunk hunk={hunk} />}
          </div>
        ))}
        {file.truncated && (
          <div className="border-t border-amber-500/20 bg-amber-500/10 px-3 py-1.5 font-sans text-[11px] text-amber-200">
            Diff cut at the display cap. {file.additions} additions and {file.deletions} deletions in total.
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-950/95 px-3 py-1.5 backdrop-blur">
        <FileCode2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
        <span className="min-w-0 truncate font-mono text-xs text-zinc-100" data-testid="diff-path">
          {file.path}
        </span>
        <Badge tone={file.status === "added" ? "emerald" : file.status === "removed" ? "rose" : file.status === "modified" ? "amber" : "zinc"}>
          {meta.label}
        </Badge>
        {file.status !== "unchanged" && (
          <span className="font-mono text-[11px]" data-testid="diff-stats">
            <span className="text-emerald-400">+{file.additions}</span>{" "}
            <span className="text-rose-400">−{file.deletions}</span>
          </span>
        )}
        <span className="font-mono text-[10px] text-zinc-600">
          {formatBytes(file.fromSize)} → {formatBytes(file.toSize)}
        </span>
        {file.unified && (
          <button
            type="button"
            onClick={() => void copy()}
            className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            {copied ? "Copied" : "Copy patch"}
          </button>
        )}
      </div>
      {body}
    </div>
  );
}

const LINE_BG: Record<DiffLine["type"], string> = {
  add: "bg-emerald-500/[0.11]",
  del: "bg-rose-500/[0.11]",
  context: "",
};
const GUTTER_BG: Record<DiffLine["type"], string> = {
  add: "bg-emerald-500/[0.18] text-emerald-300/70",
  del: "bg-rose-500/[0.18] text-rose-300/70",
  context: "text-zinc-600",
};

/** Line text with the edited middle of a replaced pair emphasized. */
function LineText({ line, counterpart }: { line: DiffLine; counterpart: DiffLine | null }) {
  const range = counterpart && line.type !== "context" ? intralineRange(line.text, counterpart.text) : null;
  if (!range) return <>{line.text || " "}</>;
  const end = line.text.length - range.suffix;
  if (end <= range.prefix) return <>{line.text || " "}</>;
  return (
    <>
      {line.text.slice(0, range.prefix)}
      <span className={line.type === "add" ? "rounded-sm bg-emerald-400/30" : "rounded-sm bg-rose-400/30"}>
        {line.text.slice(range.prefix, end)}
      </span>
      {line.text.slice(end)}
    </>
  );
}

function pairCounterparts(hunk: DiffHunk): Map<DiffLine, DiffLine> {
  const pairs = new Map<DiffLine, DiffLine>();
  for (const row of buildSplitRows(hunk.lines)) {
    if (row.left && row.right && row.left !== row.right) {
      pairs.set(row.left, row.right);
      pairs.set(row.right, row.left);
    }
  }
  return pairs;
}

function UnifiedHunk({ hunk }: { hunk: DiffHunk }) {
  const pairs = useMemo(() => pairCounterparts(hunk), [hunk]);
  return (
    <div>
      {hunk.lines.map((line, i) => (
        <div key={i} data-line-type={line.type} className={`flex ${LINE_BG[line.type]}`}>
          <span className={`w-11 shrink-0 select-none px-1.5 text-right ${GUTTER_BG[line.type]}`}>{line.oldNo ?? ""}</span>
          <span className={`w-11 shrink-0 select-none px-1.5 text-right ${GUTTER_BG[line.type]}`}>{line.newNo ?? ""}</span>
          <span
            className={`w-5 shrink-0 select-none text-center ${
              line.type === "add" ? "text-emerald-400" : line.type === "del" ? "text-rose-400" : "text-zinc-700"
            }`}
          >
            {line.type === "add" ? "+" : line.type === "del" ? "−" : ""}
          </span>
          <span
            className={`min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] pr-3 ${
              line.type === "add" ? "text-emerald-100" : line.type === "del" ? "text-rose-100" : "text-zinc-300"
            }`}
          >
            <LineText line={line} counterpart={pairs.get(line) ?? null} />
          </span>
        </div>
      ))}
    </div>
  );
}

function SplitHunk({ hunk }: { hunk: DiffHunk }) {
  const rows = useMemo(() => buildSplitRows(hunk.lines), [hunk]);
  return (
    <div>
      {rows.map((row, i) => (
        <div key={i} className="grid grid-cols-2">
          <SplitCell line={row.left} counterpart={row.right} side="old" />
          <SplitCell line={row.right} counterpart={row.left} side="new" />
        </div>
      ))}
    </div>
  );
}

function SplitCell({
  line,
  counterpart,
  side,
}: {
  line: DiffLine | null;
  counterpart: DiffLine | null;
  side: "old" | "new";
}) {
  const border = side === "old" ? "border-r border-zinc-800/80" : "";
  if (!line) {
    return <div className={`min-h-5 bg-zinc-900/40 ${border}`} />;
  }
  const no = side === "old" ? line.oldNo : line.newNo;
  return (
    <div data-line-type={line.type} data-side={side} className={`flex min-w-0 ${LINE_BG[line.type]} ${border}`}>
      <span className={`w-11 shrink-0 select-none px-1.5 text-right ${GUTTER_BG[line.type]}`}>{no ?? ""}</span>
      <span
        className={`w-4 shrink-0 select-none text-center ${
          line.type === "add" ? "text-emerald-400" : line.type === "del" ? "text-rose-400" : "text-zinc-700"
        }`}
      >
        {line.type === "add" ? "+" : line.type === "del" ? "−" : ""}
      </span>
      <span
        className={`min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] pr-2 ${
          line.type === "add" ? "text-emerald-100" : line.type === "del" ? "text-rose-100" : "text-zinc-300"
        }`}
      >
        <LineText line={line} counterpart={line === counterpart ? null : counterpart} />
      </span>
    </div>
  );
}
