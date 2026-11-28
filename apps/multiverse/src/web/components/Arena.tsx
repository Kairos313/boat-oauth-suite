import { useState } from "react";
import type { BoatEvent, SessionInfo } from "@suite/boat-core";
import { GitFork, MessagesSquare, Radio, Trophy } from "lucide-react";
import type { CrownResponse, ReapAllResponse, RunView, SlotView } from "../../shared/types.ts";
import { api, ApiError } from "../api.ts";
import { formatElapsed, shortId, standings } from "../runState.ts";
import { ElapsedTimer, ErrorNote, HarnessBadge, RunStatusBadge, SlotStatusPill } from "./bits.tsx";
import { SlotCard } from "./SlotCard.tsx";

export type ReapOutcome =
  | { kind: "crown"; report: CrownResponse }
  | { kind: "reap-all"; report: ReapAllResponse };

/** What a crown or cleanup actually did, in sandbox ids. */
export function ReapReportBanner({
  outcome,
  onRetry,
  onDismiss,
}: {
  outcome: ReapOutcome;
  onRetry?: () => void;
  onDismiss: () => void;
}) {
  const { report } = outcome;
  const failed = report.failedIds.length > 0;
  const lines: string[] = [];
  if (outcome.kind === "crown") {
    const r = outcome.report;
    lines.push(
      r.winnerSandboxId
        ? `Winner kept: ${r.winnerSandboxId}.`
        : "Winner recorded."
    );
    if (r.reapSkippedReason === "conversations_mode") {
      lines.push("Zero-Spend mode has no forks, so nothing was deleted.");
    }
  } else {
    lines.push(`Base sandbox ${outcome.report.baseSandboxId} was not touched.`);
  }
  if (report.reapedIds.length > 0) {
    lines.push(`Deleted ${report.reapedIds.length}: ${report.reapedIds.join(", ")}.`);
  } else if (!failed && !(outcome.kind === "crown" && outcome.report.reapSkippedReason)) {
    lines.push("There was nothing left to delete.");
  }

  return (
    <div
      role="status"
      data-testid="reap-report"
      className={`rounded-xl border p-4 text-sm flex flex-col gap-2 ${
        failed
          ? "border-rose-500/40 bg-rose-500/10 text-rose-100"
          : "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-100"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="font-semibold">
            {outcome.kind === "crown" ? "Winner crowned" : "Forked sandboxes reaped"}
          </div>
          {lines.map((l) => (
            <div key={l} className="text-xs opacity-90 break-all">
              {l}
            </div>
          ))}
        </div>
        <button type="button" onClick={onDismiss} className="text-xs opacity-70 hover:opacity-100 cursor-pointer shrink-0">
          Dismiss
        </button>
      </div>
      {failed && (
        <div className="space-y-1 text-xs">
          <div className="font-semibold">Could not delete {report.failedIds.length}:</div>
          <ul className="space-y-0.5">
            {report.failures.map((f) => (
              <li key={f.sandboxId} className="break-all">
                <span className="font-mono">{f.sandboxId}</span>: {f.message}
              </li>
            ))}
          </ul>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 rounded-lg border border-rose-400/50 px-3 py-1.5 hover:bg-rose-500/20 cursor-pointer"
            >
              Try deleting them again
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Standings({ slots, clockOffsetMs }: { slots: SlotView[]; clockOffsetMs: number }) {
  return (
    <ol data-testid="standings" className="flex flex-wrap gap-2">
      {standings(slots).map(({ slot, rank }) => (
        <li
          key={slot.id}
          className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 pl-2 pr-2.5 py-1.5 text-xs"
        >
          <span className="w-5 text-center font-mono font-bold text-zinc-500">
            {rank === 1 ? <Trophy className="w-3.5 h-3.5 text-amber-400 inline" /> : (rank ?? "·")}
          </span>
          <HarnessBadge provider={slot.provider} size="sm" />
          <span className="text-zinc-200">
            {rank !== null ? (
              <span className="font-mono tabular-nums">{formatElapsed(slot.elapsedMs)}</span>
            ) : slot.status === "running" && !slot.reaped ? (
              <ElapsedTimer slot={slot} clockOffsetMs={clockOffsetMs} />
            ) : (
              <span className="text-zinc-500">{slot.displayStatus}</span>
            )}
          </span>
          {(slot.isWinner || slot.reaped) && <SlotStatusPill status={slot.displayStatus} />}
        </li>
      ))}
    </ol>
  );
}

export function Arena({
  run,
  events,
  session,
  clockOffsetMs,
  connected,
  streamError,
  onRunChanged,
  outcome,
  onOutcome,
}: {
  run: RunView;
  events: Record<string, BoatEvent[]>;
  session: SessionInfo;
  clockOffsetMs: number;
  connected: boolean;
  streamError: string | null;
  onRunChanged: (run: RunView) => void;
  outcome: ReapOutcome | null;
  onOutcome: (outcome: ReapOutcome | null) => void;
}) {
  const [crowningSlotId, setCrowningSlotId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);

  const crown = async (slotId: string) => {
    setCrowningSlotId(slotId);
    setError(null);
    try {
      const report = await api.crown(run.id, slotId, true);
      onRunChanged(report.run);
      onOutcome({ kind: "crown", report });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not crown this harness.");
    } finally {
      setCrowningSlotId(null);
    }
  };

  // Two or four lanes read best as pairs; other counts use three across on wide screens.
  const n = run.slots.length;
  const columns = n === 2 || n === 4 ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3";
  const ModeIcon = run.mode === "fork" ? GitFork : MessagesSquare;

  return (
    <section data-testid="arena" data-run-id={run.id} aria-label="Live race" className="space-y-4">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 md:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg font-bold text-white tracking-tight">Live Race</h2>
            <RunStatusBadge status={run.status} />
            <span
              data-testid="run-mode"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                run.mode === "fork"
                  ? "border-violet-500/40 bg-violet-500/10 text-violet-200"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
              }`}
            >
              <ModeIcon className="w-3 h-3" />
              {run.mode === "fork" ? "Isolated forks" : "Zero-Spend conversations"}
            </span>
            <span className="font-mono text-xs text-zinc-500" title={run.baseSandboxId}>
              base {shortId(run.baseSandboxId, 14)}
            </span>
          </div>
          <span
            data-testid="stream-state"
            className={`inline-flex items-center gap-1.5 text-xs ${connected ? "text-emerald-300" : "text-amber-300"}`}
          >
            <Radio className={`w-3.5 h-3.5 ${connected ? "animate-pulse motion-reduce:animate-none" : ""}`} />
            {connected ? "Live" : (streamError ?? "Connecting…")}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShowPrompt((v) => !v)}
          aria-expanded={showPrompt}
          className="block w-full text-left text-sm text-zinc-300 cursor-pointer"
        >
          <span className="text-zinc-500">Prompt: </span>
          <span data-testid="run-prompt" className={showPrompt ? "whitespace-pre-wrap" : "line-clamp-1"}>
            {run.prompt}
          </span>
        </button>

        {run.mode === "conversations" && (
          <p className="text-xs text-emerald-300/80">
            All harnesses are working in the same sandbox and share its files.
          </p>
        )}

        <Standings slots={run.slots} clockOffsetMs={clockOffsetMs} />
      </div>

      {outcome && (
        <ReapReportBanner
          outcome={outcome}
          onDismiss={() => onOutcome(null)}
          onRetry={
            outcome.kind === "crown" && run.winnerSlotId
              ? () => void crown(run.winnerSlotId!)
              : undefined
          }
        />
      )}
      {error && <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote>}

      <div data-testid="arena-grid" className={`grid grid-cols-1 ${columns} gap-4`}>
        {run.slots.map((slot) => (
          <SlotCard
            key={slot.id}
            run={run}
            slot={slot}
            events={events[slot.id] ?? []}
            session={session}
            clockOffsetMs={clockOffsetMs}
            onRunChanged={onRunChanged}
            onCrown={(s) => void crown(s.id)}
            crownBusy={crowningSlotId === slot.id}
          />
        ))}
      </div>
    </section>
  );
}
