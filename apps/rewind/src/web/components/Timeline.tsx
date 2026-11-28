import { ArrowLeftRight, BookmarkPlus, Circle, Diamond, GitFork, Loader2, Lock, Radio } from "lucide-react";
import type {
  CheckpointInfo,
  RewindCapabilities,
  TimelineNode,
  TimelineResponse,
  TurnInfo,
} from "../../shared/types.ts";
import { formatBytes, formatClock, formatRelative, truncate } from "../format.ts";
import { Badge, Button, EmptyState, ScopeHint } from "./ui.tsx";

export type ForkTarget = { mode: "latest" } | { mode: "checkpoint"; checkpoint: CheckpointInfo };

export interface TimelineProps {
  timeline: TimelineResponse;
  baseId: string | null;
  targetId: string | null;
  reauthHref: string;
  onFork: (target: ForkTarget) => void;
  /** Scrub to a point: target = that snapshot, base = the one before it. */
  onScrub: (node: TimelineNode) => void;
  onSetBase: (snapshotId: string) => void;
  onSetTarget: (snapshotId: string) => void;
}

export function AllowanceMeter({ timeline }: { timeline: TimelineResponse }) {
  const allowance = timeline.allowance;
  if (!allowance) return null;
  const ratio = allowance.max > 0 ? Math.min(1, allowance.used / allowance.max) : 1;
  const tone = allowance.remaining === 0 ? "bg-rose-400" : ratio > 0.8 ? "bg-amber-400" : "bg-emerald-400";
  return (
    <div
      data-testid="allowance"
      title={`${allowance.remaining} saved checkpoints left on your Boat plan`}
      className="flex items-center gap-2"
    >
      <span className="font-mono text-[11px] tabular-nums text-zinc-300">
        {allowance.used} / {allowance.max} <span className="text-zinc-500">saved</span>
      </span>
      <span className="h-1 w-12 overflow-hidden rounded-full bg-zinc-800">
        <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(4, ratio * 100)}%` }} />
      </span>
    </div>
  );
}

export function SaveCheckpointButton({
  capabilities,
  allowanceLeft,
  saving,
  onClick,
  size = "sm",
  label = "Save Checkpoint",
}: {
  capabilities: RewindCapabilities;
  allowanceLeft: number | null;
  saving: boolean;
  onClick: () => void;
  size?: "xs" | "sm";
  label?: string;
}) {
  const noRoom = allowanceLeft !== null && allowanceLeft <= 0;
  const title = !capabilities.canSaveCheckpoint
    ? `Needs ${capabilities.missing.saveCheckpoint.join(" + ")}, which was unticked at sign-in`
    : noRoom
      ? "Saved checkpoint allowance is used up"
      : "Snapshot the sandbox as it is right now into a named, forkable checkpoint";
  return (
    <Button
      variant="emerald"
      size={size}
      busy={saving}
      disabled={!capabilities.canSaveCheckpoint || noRoom}
      title={title}
      data-testid="save-checkpoint"
      onClick={onClick}
      icon={<BookmarkPlus className="h-3.5 w-3.5" />}
    >
      {label}
    </Button>
  );
}

export function Timeline(props: TimelineProps) {
  const { timeline, reauthHref } = props;
  const caps = timeline.capabilities;
  const turns = new Map(timeline.turns.map((t) => [t.id, t]));
  const newestFirst = [...timeline.nodes].reverse();
  const snapshotWarning = timeline.warnings.find((w) => w.requiredScope === "snapshot.read");

  return (
    <div data-testid="timeline" className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2 border-b border-zinc-800/80 p-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-500">
          <span className="inline-flex items-center gap-1.5">
            <Circle className="h-2.5 w-2.5 text-sky-400" />
            Auto scrub point — inspect &amp; diff
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Diamond className="h-2.5 w-2.5 fill-emerald-400 text-emerald-400" />
            Saved checkpoint — forkable
          </span>
        </div>
        {!caps.canSaveCheckpoint && (
          <ScopeHint scopes={caps.missing.saveCheckpoint} action="Saving checkpoints" reauthHref={reauthHref} />
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
        <ol className="relative space-y-1.5">
          <span aria-hidden className="absolute bottom-3 left-[9px] top-3 w-px bg-zinc-800" />

          <li data-testid="timeline-head" className="relative flex gap-2.5">
            <span className="relative z-10 mt-2 flex h-[19px] w-[19px] shrink-0 items-center justify-center rounded-full border border-sky-500/50 bg-zinc-950">
              <Radio className="h-2.5 w-2.5 text-sky-400" />
            </span>
            <div className="min-w-0 flex-1 rounded-lg border border-dashed border-zinc-700/80 bg-zinc-900/40 p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-xs font-semibold text-zinc-100">HEAD</span>
                  <Badge tone="sky">live</Badge>
                  <span className="text-[11px] text-zinc-500">{timeline.sandbox.state}</span>
                </div>
                <Button
                  size="xs"
                  disabled={!caps.canForkLatest}
                  title={
                    caps.canForkLatest
                      ? "Clone the sandbox from its latest snapshot into a new branch"
                      : "Needs sandbox.fork, which was unticked at sign-in"
                  }
                  data-testid="fork-latest"
                  onClick={() => props.onFork({ mode: "latest" })}
                  icon={<GitFork className="h-3 w-3" />}
                >
                  Fork from latest
                </Button>
              </div>
              {!caps.canForkLatest && (
                <ScopeHint
                  scopes={caps.missing.forkLatest}
                  action="Forking HEAD"
                  reauthHref={reauthHref}
                  className="mt-1.5"
                />
              )}
            </div>
          </li>

          {newestFirst.map((node) => (
            <TimelineRow key={node.key} node={node} turn={node.turnId ? turns.get(node.turnId) : undefined} {...props} />
          ))}
        </ol>

        {timeline.nodes.length === 0 && (
          <EmptyState
            title={snapshotWarning ? "Snapshots are hidden" : "No snapshots yet"}
            detail={
              snapshotWarning ? (
                <ScopeHint scopes={["snapshot.read"]} action="Listing snapshots" reauthHref={reauthHref} />
              ) : (
                "Boat takes an auto snapshot after each agent turn. Send a prompt to create the first scrub point."
              )
            }
          />
        )}
        {timeline.nodes.length > 0 && !caps.canForkCheckpoint && (
          <ScopeHint
            scopes={caps.missing.forkCheckpoint}
            action="Forking from a saved checkpoint"
            reauthHref={reauthHref}
            className="mt-3 px-1"
          />
        )}
      </div>
    </div>
  );
}

function TimelineRow({
  node,
  turn,
  ...props
}: TimelineProps & { node: TimelineNode; turn: TurnInfo | undefined }) {
  const { timeline, baseId, targetId } = props;
  const caps = timeline.capabilities;
  const saved = node.tier === "saved";
  const isBase = node.snapshotId !== null && node.snapshotId === baseId;
  const isTarget = node.snapshotId !== null && node.snapshotId === targetId;
  const selectable = node.snapshotId !== null;

  return (
    <li
      data-testid={`timeline-node-${node.generation ?? node.key}`}
      data-tier={node.tier}
      data-forkable={node.forkable}
      className="relative flex gap-2.5"
    >
      <span
        className={`relative z-10 mt-2.5 flex h-[19px] w-[19px] shrink-0 items-center justify-center bg-zinc-950 ${
          saved ? "" : "rounded-full"
        }`}
      >
        {saved ? (
          <Diamond className="h-3.5 w-3.5 fill-emerald-400 text-emerald-400" />
        ) : (
          <Circle className="h-3 w-3 text-sky-400" />
        )}
      </span>

      <div
        className={`min-w-0 flex-1 rounded-lg border p-2 transition-colors ${
          isTarget
            ? "border-sky-500/50 bg-sky-500/[0.07]"
            : isBase
              ? "border-zinc-600 bg-zinc-800/50"
              : saved
                ? "border-emerald-500/25 bg-emerald-500/[0.04] hover:border-emerald-500/40"
                : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-700"
        }`}
      >
        <button
          type="button"
          disabled={!selectable}
          onClick={() => props.onScrub(node)}
          title="Scrub here: diff this point against the one before it"
          className="block w-full cursor-pointer text-left disabled:cursor-default"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-semibold text-zinc-100">
              {node.generation !== null ? `#${node.generation}` : "—"}
            </span>
            {saved ? (
              <Badge tone="emerald" title="A saved checkpoint is pinned here, so a new sandbox can be created from it">
                Saved · forkable
              </Badge>
            ) : (
              <Badge tone="sky" title="Auto snapshots can be inspected and diffed, but Boat cannot fork them directly">
                Auto · scrub point
              </Badge>
            )}
            {node.snapshot?.kind === "base" && (
              <Badge tone="zinc" title="The sandbox's first full snapshot; later ones are incremental">
                initial
              </Badge>
            )}
            {isBase && <Badge tone="rose">Diff base</Badge>}
            {isTarget && <Badge tone="emerald">Diff target</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-zinc-500">
            <span title={new Date(node.at).toLocaleString()}>
              {formatClock(node.at)} · {formatRelative(node.at)}
            </span>
            {node.snapshot && (
              <span>
                {node.snapshot.fileCount} files · {formatBytes(node.snapshot.sizeBytes)}
              </span>
            )}
          </div>
          {turn && (
            <p className="mt-1 truncate text-[11px] text-zinc-400" title={turn.prompt}>
              <span className="text-zinc-600">turn ›</span> {truncate(turn.prompt, 90)}
            </p>
          )}
        </button>

        {node.checkpoints.map((cp) => (
          <CheckpointRow key={cp.name} checkpoint={cp} caps={caps} onFork={props.onFork} />
        ))}

        <div className="mt-2 flex flex-wrap items-center gap-1">
          {selectable && (
            <>
              <Button
                size="xs"
                disabled={isBase}
                data-testid={`set-base-${node.generation ?? node.key}`}
                onClick={() => props.onSetBase(node.snapshotId!)}
              >
                Set Base
              </Button>
              <Button
                size="xs"
                disabled={isTarget}
                data-testid={`set-target-${node.generation ?? node.key}`}
                onClick={() => props.onSetTarget(node.snapshotId!)}
              >
                Set Target
              </Button>
              {node.previousSnapshotId && node.previousSnapshotId !== node.snapshotId && (
                <Button
                  size="xs"
                  data-testid={`diff-prev-${node.generation ?? node.key}`}
                  onClick={() => props.onScrub(node)}
                  icon={<ArrowLeftRight className="h-3 w-3" />}
                >
                  Diff vs Previous
                </Button>
              )}
            </>
          )}
          {!saved && (
            <span
              className="ml-auto inline-flex items-center gap-1 text-[10px] text-zinc-600"
              title="Boat can only create sandboxes from saved checkpoints. Save a checkpoint of the current state to get a forkable point."
            >
              <Lock className="h-2.5 w-2.5" />
              not forkable
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

function CheckpointRow({
  checkpoint,
  caps,
  onFork,
}: {
  checkpoint: CheckpointInfo;
  caps: RewindCapabilities;
  onFork: (target: ForkTarget) => void;
}) {
  const statusTone =
    checkpoint.status === "ready" ? "emerald" : checkpoint.status === "saving" ? "amber" : "rose";
  const forkTitle = !caps.canForkCheckpoint
    ? `Needs ${caps.missing.forkCheckpoint.join(" + ")}, which was unticked at sign-in`
    : checkpoint.forkable
      ? "Create a new sandbox from this checkpoint"
      : `Checkpoint is ${checkpoint.status}`;
  return (
    <div
      data-testid={`checkpoint-${checkpoint.name}`}
      data-status={checkpoint.status}
      className="mt-2 flex items-center justify-between gap-2 rounded-md border border-emerald-500/20 bg-zinc-950/60 px-2 py-1.5"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate font-mono text-[11px] text-emerald-200" title={checkpoint.name}>
            {checkpoint.name}
          </span>
          <Badge tone={statusTone}>
            {checkpoint.status === "saving" && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
            {checkpoint.status}
          </Badge>
        </div>
        {(checkpoint.label || checkpoint.kind !== "manual") && (
          <p className="mt-0.5 truncate text-[10px] text-zinc-500">
            {checkpoint.label ??
              (checkpoint.kind === "external" ? "saved outside Rewind" : "rewind point before a prompt")}
          </p>
        )}
      </div>
      <Button
        size="xs"
        variant="emerald"
        disabled={!checkpoint.forkable || !caps.canForkCheckpoint}
        title={forkTitle}
        data-testid={`fork-checkpoint-${checkpoint.name}`}
        onClick={() => onFork({ mode: "checkpoint", checkpoint })}
        icon={<GitFork className="h-3 w-3" />}
      >
        Fork From Here
      </Button>
    </div>
  );
}
