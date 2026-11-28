import { useState } from "react";
import { HARNESS_CATALOG } from "@suite/boat-core";
import { Crown, GitFork, History, MessagesSquare, Plus, Skull, Trash2 } from "lucide-react";
import type { ReapAllResponse, RunView } from "../../shared/types.ts";
import { api, ApiError } from "../api.ts";
import { ConfirmButton, ErrorNote, RunStatusBadge } from "./bits.tsx";

function runTime(ts: number): string {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return sameDay ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

export function RunHistoryBar({
  runs,
  activeRunId,
  onSelect,
  onNewRun,
  onReaped,
}: {
  runs: RunView[];
  activeRunId: string | null;
  onSelect: (runId: string) => void;
  onNewRun: () => void;
  onReaped: (report: ReapAllResponse) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = runs.find((r) => r.id === activeRunId) ?? null;
  const liveForks = runs.reduce((sum, r) => sum + r.liveForkCount, 0);
  const runsWithForks = runs.filter((r) => r.liveForkCount > 0).length;
  const canReap = active !== null && active.mode === "fork" && active.liveForkCount > 0 && active.status !== "launching";

  const reapAll = async () => {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      onReaped(await api.reapAll(active.id));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not reap this run's sandboxes.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      data-testid="run-history"
      aria-label="Run history and cleanup"
      className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <History className="w-4 h-4 text-violet-400" />
          <h2 className="text-sm font-bold text-white">Run History</h2>
          <span
            data-testid="live-fork-total"
            className={`text-xs ${liveForks > 0 ? "text-amber-300" : "text-zinc-500"}`}
          >
            {liveForks > 0
              ? `${liveForks} forked ${liveForks === 1 ? "sandbox" : "sandboxes"} still alive in ${runsWithForks} ${runsWithForks === 1 ? "run" : "runs"}`
              : "No forked sandboxes left running"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <ConfirmButton
            testId="reap-all-button"
            label={
              canReap
                ? `Reap All Forked Sandboxes (${active!.liveForkCount})`
                : "Reap All Forked Sandboxes"
            }
            confirmLabel={
              active?.winnerSlotId && active.slots.some((s) => s.isWinner && !s.reaped)
                ? `Confirm: delete all ${active.liveForkCount}, winner included`
                : `Confirm: delete ${active?.liveForkCount ?? 0}`
            }
            onConfirm={() => void reapAll()}
            disabled={!canReap}
            busy={busy}
            title={
              canReap
                ? "Deletes every sandbox this run forked. The base sandbox is never deleted."
                : "The selected run has no forked sandboxes left"
            }
            icon={<Trash2 className="w-3.5 h-3.5" />}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 transition"
            armedClassName="inline-flex items-center gap-1.5 rounded-lg border border-rose-400 bg-rose-500/30 px-3 py-1.5 text-xs font-bold text-rose-50 transition"
          />
          <button
            type="button"
            data-testid="new-run-button"
            onClick={onNewRun}
            className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 px-3 py-1.5 text-xs font-semibold text-violet-100 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New run
          </button>
        </div>
      </div>

      {error && <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote>}

      {runs.length === 0 ? (
        <p className="text-xs text-zinc-500">No runs yet. Launch one above and it will appear here.</p>
      ) : (
        <ul className="flex gap-2.5 overflow-x-auto pb-1">
          {runs.map((run) => {
            const selected = run.id === activeRunId;
            const winner = run.slots.find((s) => s.isWinner);
            const reaped = run.slots.filter((s) => s.reaped).length;
            const ModeIcon = run.mode === "fork" ? GitFork : MessagesSquare;
            return (
              <li key={run.id} className="shrink-0">
                <button
                  type="button"
                  data-testid="history-run"
                  data-run-id={run.id}
                  aria-current={selected ? "true" : undefined}
                  onClick={() => onSelect(run.id)}
                  className={`w-60 text-left rounded-xl border p-3 space-y-2 transition cursor-pointer ${
                    selected
                      ? "border-violet-500 bg-violet-500/10"
                      : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                      <ModeIcon className="w-3 h-3" />
                      {runTime(run.createdAt)}
                    </span>
                    <RunStatusBadge status={run.status} />
                  </div>
                  <div className="text-xs text-zinc-200 line-clamp-2 min-h-[2rem]">{run.prompt}</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1" aria-label={`${run.slots.length} harnesses`}>
                      {run.slots.map((s) => (
                        <span
                          key={s.id}
                          title={`${HARNESS_CATALOG[s.provider].label}: ${s.displayStatus}`}
                          className={`w-2.5 h-2.5 rounded-full ${s.reaped ? "opacity-30" : ""}`}
                          style={{ backgroundColor: HARNESS_CATALOG[s.provider].accent }}
                        />
                      ))}
                    </span>
                    <span className="flex items-center gap-2 text-[11px]">
                      {winner && (
                        <span data-testid="history-winner" className="inline-flex items-center gap-1 text-fuchsia-200">
                          <Crown className="w-3 h-3" />
                          {HARNESS_CATALOG[winner.provider].shortLabel}
                        </span>
                      )}
                      {reaped > 0 && (
                        <span data-testid="history-reaped" className="inline-flex items-center gap-1 text-zinc-500">
                          <Skull className="w-3 h-3" />
                          {reaped} reaped
                        </span>
                      )}
                      {run.liveForkCount > 0 && (
                        <span className="text-amber-300">{run.liveForkCount} alive</span>
                      )}
                    </span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
