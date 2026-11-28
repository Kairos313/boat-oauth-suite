import { Gauge } from "lucide-react";
import type { Capacity } from "../runState.ts";

/** How much of the account's sandbox allowance is in use right now. */
export function ConcurrencyMeter({ capacity, error }: { capacity: Capacity | null; error: string | null }) {
  if (!capacity) {
    return (
      <span data-testid="concurrency-meter" className="text-xs text-zinc-500" title={error ?? undefined}>
        {error ? "Limits unavailable" : "Checking limits…"}
      </span>
    );
  }
  const { running, max } = capacity;
  const ratio = max && max > 0 ? Math.min(1, running / max) : 0;
  const tone = max !== null && running >= max ? "bg-rose-500" : ratio >= 0.8 ? "bg-amber-400" : "bg-violet-500";
  return (
    <span
      data-testid="concurrency-meter"
      title="Sandboxes running on your account in this organization"
      className="inline-flex items-center gap-2 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
    >
      <Gauge className="w-3.5 h-3.5 text-violet-400" />
      <span className="font-mono tabular-nums">
        {running} / {max ?? "∞"}
      </span>
      <span className="hidden sm:inline text-slate-400">sandboxes running</span>
      {max !== null && (
        <span className="hidden md:block w-14 h-1.5 rounded-full bg-slate-800 overflow-hidden" aria-hidden="true">
          <span className={`block h-full rounded-full ${tone}`} style={{ width: `${Math.max(4, ratio * 100)}%` }} />
        </span>
      )}
    </span>
  );
}
