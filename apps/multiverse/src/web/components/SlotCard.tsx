import { useEffect, useRef, useState } from "react";
import { type BoatEvent, HARNESS_CATALOG, type SessionInfo } from "@suite/boat-core";
import { DesktopStreamFrame, EventTimeline } from "@suite/ui";
import { Activity, Crown, FolderTree, Loader2, Monitor, Square, Timer } from "lucide-react";
import type { RunView, SlotTreeResponse, SlotView } from "../../shared/types.ts";
import { api, ApiError } from "../api.ts";
import { shortId, withAlpha } from "../runState.ts";
import { ConfirmButton, ElapsedTimer, ErrorNote, HarnessBadge, SlotStatusPill } from "./bits.tsx";

function feedPlaceholder(slot: SlotView, canReadEvents: boolean): string {
  if (slot.status === "forking") return "Forking a sandbox for this harness…";
  if (slot.status === "pending") return "Waiting to start…";
  if (slot.status === "error") return "This harness did not start.";
  if (!canReadEvents) return "The sandbox.read permission was not granted, so the live feed is unavailable.";
  if (slot.reaped) return "This sandbox was deleted before any activity was recorded.";
  return "Waiting for agent activity…";
}

function FileTreePanel({ runId, slot }: { runId: string; slot: SlotView }) {
  const [tree, setTree] = useState<SlotTreeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setTree(await api.tree(runId, slot.id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not load the file tree.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Reload when the turn ends, because that is when a new snapshot appears.
  }, [runId, slot.id, slot.status]);

  const files = tree?.entries.filter((e) => e.kind !== "dir") ?? [];
  const changes = tree?.diff ?? null;
  const changeStyle = { added: "text-emerald-300", modified: "text-amber-300", removed: "text-rose-300" };
  const changeMark = { added: "+", modified: "~", removed: "−" };

  return (
    <div data-testid="file-tree" className="rounded-xl border border-zinc-800 bg-zinc-950 text-xs">
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-800 text-zinc-300">
        <span className="inline-flex items-center gap-1.5 font-medium">
          <FolderTree className="w-3.5 h-3.5 text-violet-400" />
          {tree?.snapshotId ? `Snapshot #${tree.generation} · ${tree.fileCount} files` : "Snapshot files"}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="text-zinc-400 hover:text-white cursor-pointer disabled:opacity-50"
        >
          {loading ? "Loading…" : "Reload"}
        </button>
      </div>
      <div className="p-3 space-y-2 max-h-56 overflow-y-auto">
        {error && <div className="text-rose-300">{error}</div>}
        {tree && !tree.snapshotId && <div className="text-zinc-500">{tree.reason ?? "No snapshot yet."}</div>}
        {tree?.shared && (
          <div className="text-emerald-300/80">
            Every harness in this run shares these files, so the changes below are all of theirs combined.
          </div>
        )}
        {changes && changes.length > 0 && (
          <div>
            <div className="text-zinc-500 mb-1">Changed since the run started ({changes.length})</div>
            <ul className="font-mono space-y-0.5">
              {changes.map((d) => (
                <li key={`${d.change}:${d.path}`} data-change={d.change} className={changeStyle[d.change]}>
                  {changeMark[d.change]} {d.path}
                </li>
              ))}
            </ul>
          </div>
        )}
        {changes && changes.length === 0 && tree?.snapshotId && (
          <div className="text-zinc-500">
            No file changes in the latest snapshot yet. Snapshots are taken when a turn finishes.
          </div>
        )}
        {tree?.snapshotId && (
          <details>
            <summary className="text-zinc-500 cursor-pointer hover:text-zinc-300">
              All files ({files.length}){tree.truncated ? ", list truncated" : ""}
            </summary>
            <ul className="font-mono text-zinc-400 mt-1 space-y-0.5">
              {files.map((f) => (
                <li key={f.path} className="flex justify-between gap-3">
                  <span className="truncate">{f.path}</span>
                  {f.size !== undefined && <span className="text-zinc-600 shrink-0">{f.size} B</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

export function SlotCard({
  run,
  slot,
  events,
  session,
  clockOffsetMs,
  onRunChanged,
  onCrown,
  crownBusy,
}: {
  run: RunView;
  slot: SlotView;
  events: BoatEvent[];
  session: SessionInfo;
  clockOffsetMs: number;
  onRunChanged: (run: RunView) => void;
  onCrown: (slot: SlotView) => void;
  crownBusy: boolean;
}) {
  const info = HARNESS_CATALOG[slot.provider];
  const [showDesktop, setShowDesktop] = useState(false);
  const [showTree, setShowTree] = useState(false);
  const [interrupting, setInterrupting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasSandbox = Boolean(slot.sandboxId) && !slot.reaped;
  const caps = session.capabilities;

  // Close panels that can no longer load anything.
  useEffect(() => {
    if (!hasSandbox) {
      setShowDesktop(false);
      setShowTree(false);
    }
  }, [hasSandbox]);

  // Follow the feed while the reader is at the bottom; leave them alone if they scrolled up.
  const feedRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = feedRef.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [events]);

  const interrupt = async () => {
    setInterrupting(true);
    setError(null);
    try {
      onRunChanged((await api.interrupt(run.id, slot.id)).run);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not interrupt this harness.");
    } finally {
      setInterrupting(false);
    }
  };

  const isFork = run.mode === "fork";
  const losers = run.slots.filter((s) => s.id !== slot.id && s.forkedSandboxId && !s.reaped).length;
  const crowned = Boolean(run.winnerSlotId);
  let crownBlocked: string | null = null;
  if (run.status === "launching") crownBlocked = "Wait for every harness to start";
  else if (slot.reaped) crownBlocked = "This sandbox was deleted";
  else if (isFork && !slot.forkedSandboxId) crownBlocked = "This harness never got a sandbox";
  else if (crowned && !slot.isWinner) crownBlocked = "This run already has a winner";

  const toolBtn =
    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";
  const toolOff = "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800";
  const toolOn = "border-violet-500/60 bg-violet-500/15 text-violet-100";

  return (
    <article
      data-testid={`slot-card-${slot.provider}`}
      data-slot-id={slot.id}
      data-status={slot.displayStatus}
      aria-label={`${info.label} lane`}
      className={`rounded-2xl border bg-zinc-900/70 overflow-hidden flex flex-col min-w-0 transition ${
        slot.isWinner && !slot.reaped ? "ring-2 ring-fuchsia-400/70" : ""
      } ${slot.reaped ? "opacity-60" : ""}`}
      style={{ borderColor: withAlpha(info.accent, slot.reaped ? 0.2 : 0.45) }}
    >
      <div className="h-1.5" style={{ backgroundColor: info.accent, opacity: slot.reaped ? 0.3 : 1 }} />

      <header className="p-4 pb-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-[11px] text-zinc-500">#{slot.idx + 1}</span>
            <HarnessBadge provider={slot.provider} />
          </div>
          <SlotStatusPill status={slot.displayStatus} />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
          <span className="inline-flex items-center gap-1.5 text-zinc-100">
            <Timer className="w-3.5 h-3.5 text-zinc-500" />
            <ElapsedTimer slot={slot} clockOffsetMs={clockOffsetMs} />
          </span>
          <span className="inline-flex items-center gap-1.5" data-testid="slot-events">
            <Activity className="w-3.5 h-3.5 text-zinc-500" />
            <span className="font-mono tabular-nums text-zinc-100">{Math.max(slot.eventCount, events.length)}</span>
            events
          </span>
          {slot.model && <span className="font-mono truncate max-w-[14rem]">{slot.model}</span>}
          {slot.sandboxId && (
            <span className="font-mono text-zinc-500" title={slot.sandboxId}>
              {isFork ? "fork " : "shared "}
              {shortId(slot.sandboxId, 12)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="interrupt-button"
            onClick={() => void interrupt()}
            disabled={slot.status !== "running" || slot.reaped || interrupting || !caps.canPromptAgent}
            className={`${toolBtn} border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20`}
          >
            {interrupting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <Square className="w-3 h-3 fill-current" />
            )}
            Interrupt
          </button>
          <button
            type="button"
            data-testid="desktop-toggle"
            aria-pressed={showDesktop}
            onClick={() => setShowDesktop((v) => !v)}
            disabled={!hasSandbox || !caps.canDesktop}
            title={!caps.canDesktop ? "The desktop permission was not granted" : undefined}
            className={`${toolBtn} ${showDesktop ? toolOn : toolOff}`}
          >
            <Monitor className="w-3.5 h-3.5" />
            Desktop
          </button>
          <button
            type="button"
            data-testid="tree-toggle"
            aria-pressed={showTree}
            onClick={() => setShowTree((v) => !v)}
            disabled={!hasSandbox || !caps.canReadSnapshots}
            title={!caps.canReadSnapshots ? "The snapshot.read permission was not granted" : undefined}
            className={`${toolBtn} ${showTree ? toolOn : toolOff}`}
          >
            <FolderTree className="w-3.5 h-3.5" />
            Files
          </button>
        </div>

        {slot.error && <ErrorNote>{slot.error}</ErrorNote>}
        {slot.reapError && !slot.reaped && <ErrorNote>Not deleted: {slot.reapError}</ErrorNote>}
        {error && <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote>}
      </header>

      {/* The desktop URL is fetched only now, when this tile is opened. */}
      {showDesktop && hasSandbox && slot.sandboxId && (
        <div className="px-4 pb-3" data-testid="desktop-tile">
          <DesktopStreamFrame
            sandboxId={slot.sandboxId}
            fetchDesktopUrl={() => api.desktop(run.id, slot.id)}
            isDemo={session.mode === "demo"}
            title={`${info.label} desktop`}
          />
        </div>
      )}

      {showTree && hasSandbox && (
        <div className="px-4 pb-3">
          <FileTreePanel runId={run.id} slot={slot} />
        </div>
      )}

      <div
        ref={feedRef}
        data-testid="slot-feed"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="flex-1 min-h-[14rem] max-h-[26rem] overflow-y-auto px-4 pb-4"
      >
        <EventTimeline
          events={events}
          compact
          emptyLabel={feedPlaceholder(slot, caps.canReadSandboxes)}
        />
      </div>

      <footer className="p-4 pt-3 border-t border-zinc-800/80 bg-zinc-950/40">
        {slot.isWinner ? (
          <div
            data-testid="winner-banner"
            className="flex items-center justify-center gap-2 rounded-xl border border-fuchsia-400/50 bg-gradient-to-r from-violet-500/20 to-fuchsia-500/20 px-4 py-2.5 text-sm font-bold text-fuchsia-100"
          >
            <Crown className="w-4 h-4" />
            {slot.reaped ? "Winner (sandbox deleted)" : "Winner"}
          </div>
        ) : isFork ? (
          <ConfirmButton
            testId="crown-button"
            label="Crown Winner & Reap Losers"
            confirmLabel={
              losers > 0
                ? `Confirm: delete ${losers} other ${losers === 1 ? "sandbox" : "sandboxes"}`
                : "Confirm winner"
            }
            onConfirm={() => onCrown(slot)}
            disabled={crownBlocked !== null}
            busy={crownBusy}
            title={
              crownBlocked ??
              (caps.canDeleteOwn
                ? undefined
                : "sandbox.delete-own was not granted, so the losing sandboxes will be kept")
            }
            icon={<Crown className="w-4 h-4" />}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 px-4 py-2.5 text-sm font-semibold text-fuchsia-100 transition"
            armedClassName="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-rose-400 bg-rose-500/25 px-4 py-2.5 text-sm font-bold text-rose-50 transition"
          />
        ) : (
          <button
            type="button"
            data-testid="crown-button"
            onClick={() => onCrown(slot)}
            disabled={crownBlocked !== null || crownBusy}
            title={crownBlocked ?? "Nothing is deleted in Zero-Spend mode"}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/10 hover:bg-fuchsia-500/20 px-4 py-2.5 text-sm font-semibold text-fuchsia-100 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {crownBusy ? (
              <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <Crown className="w-4 h-4" />
            )}
            Crown Winner
          </button>
        )}
      </footer>
    </article>
  );
}
