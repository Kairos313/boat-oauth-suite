import React, { useEffect, useRef, useState } from "react";
import { HARNESS_CATALOG } from "@suite/boat-core";
import { Crown, Loader2, Skull } from "lucide-react";
import type { ArenaProvider, RunStatus, SlotDisplayStatus, SlotView } from "../../shared/types.ts";
import { formatElapsed, liveElapsedMs, withAlpha } from "../runState.ts";

/** A button that asks for a second click before it runs something that cannot be undone. */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  busy,
  title,
  className,
  armedClassName,
  icon,
  testId,
}: {
  label: React.ReactNode;
  confirmLabel: React.ReactNode;
  onConfirm: () => void;
  disabled?: boolean;
  busy?: boolean;
  title?: string;
  className: string;
  armedClassName: string;
  icon?: React.ReactNode;
  testId?: string;
}) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    if (disabled || busy) setArmed(false);
  }, [disabled, busy]);

  const click = () => {
    if (timer.current) clearTimeout(timer.current);
    if (!armed) {
      setArmed(true);
      timer.current = setTimeout(() => setArmed(false), 5000);
      return;
    }
    setArmed(false);
    onConfirm();
  };

  return (
    <button
      type="button"
      onClick={click}
      onBlur={() => setArmed(false)}
      disabled={disabled || busy}
      title={title}
      data-testid={testId}
      data-armed={armed ? "true" : "false"}
      className={`${armed ? armedClassName : className} disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer`}
    >
      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" /> : icon}
      <span>{armed ? confirmLabel : label}</span>
    </button>
  );
}

const SLOT_STATUS_STYLE: Record<SlotDisplayStatus, { label: string; className: string; live?: boolean }> = {
  pending: { label: "queued", className: "border-zinc-700 bg-zinc-900 text-zinc-400" },
  forking: { label: "forking", className: "border-violet-500/50 bg-violet-500/15 text-violet-200", live: true },
  running: { label: "running", className: "border-sky-500/50 bg-sky-500/15 text-sky-200", live: true },
  done: { label: "done", className: "border-emerald-500/50 bg-emerald-500/15 text-emerald-200" },
  error: { label: "error", className: "border-rose-500/50 bg-rose-500/15 text-rose-200" },
  interrupted: { label: "interrupted", className: "border-amber-500/50 bg-amber-500/15 text-amber-200" },
  winner: {
    label: "winner",
    className: "border-fuchsia-400/70 bg-gradient-to-r from-violet-500/30 to-fuchsia-500/30 text-fuchsia-100",
  },
  reaped: { label: "reaped", className: "border-zinc-700 bg-zinc-900/80 text-zinc-500 line-through decoration-zinc-600" },
};

export function SlotStatusPill({ status }: { status: SlotDisplayStatus }) {
  const style = SLOT_STATUS_STYLE[status];
  return (
    <span
      data-testid="slot-status"
      data-status={status}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${style.className}`}
    >
      {status === "winner" && <Crown className="w-3 h-3" />}
      {status === "reaped" && <Skull className="w-3 h-3" />}
      {style.live && (
        <span className="w-1.5 h-1.5 rounded-full bg-current animate-pulse motion-reduce:animate-none" />
      )}
      {style.label}
    </span>
  );
}

const RUN_STATUS_STYLE: Record<RunStatus, string> = {
  launching: "border-violet-500/50 bg-violet-500/15 text-violet-200",
  racing: "border-sky-500/50 bg-sky-500/15 text-sky-200",
  finished: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  crowned: "border-fuchsia-400/60 bg-fuchsia-500/15 text-fuchsia-100",
  reaped: "border-zinc-700 bg-zinc-900 text-zinc-400",
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  return (
    <span
      data-testid="run-status"
      data-status={status}
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${RUN_STATUS_STYLE[status]}`}
    >
      {status}
    </span>
  );
}

/** The harness's name on its signature color. */
export function HarnessBadge({
  provider,
  size = "md",
}: {
  provider: ArenaProvider;
  size?: "sm" | "md";
}) {
  const info = HARNESS_CATALOG[provider];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border font-semibold ${
        size === "sm" ? "px-1.5 py-0.5 text-[11px]" : "px-2.5 py-1 text-sm"
      }`}
      style={{
        color: info.accent,
        borderColor: withAlpha(info.accent, 0.45),
        backgroundColor: withAlpha(info.accent, 0.12),
      }}
    >
      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: info.accent }} />
      {size === "sm" ? info.shortLabel : info.label}
    </span>
  );
}

/**
 * A slot's clock. It ticks by itself so a running race only re-renders this
 * number, not the event feeds around it.
 */
export function ElapsedTimer({ slot, clockOffsetMs }: { slot: SlotView; clockOffsetMs: number }) {
  const ticking = slot.status === "running" && !slot.reaped && slot.startedAt !== null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!ticking) return;
    const iv = setInterval(() => setTick((n) => n + 1), 100);
    return () => clearInterval(iv);
  }, [ticking]);
  return (
    <span data-testid="slot-elapsed" className="font-mono tabular-nums">
      {formatElapsed(liveElapsedMs(slot, Date.now() + clockOffsetMs))}
    </span>
  );
}

export function ErrorNote({ children, onDismiss }: { children: React.ReactNode; onDismiss?: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex items-start justify-between gap-3"
    >
      <span>{children}</span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="text-rose-300 hover:text-white cursor-pointer shrink-0">
          Dismiss
        </button>
      )}
    </div>
  );
}
