import type { BoatEvent, BoatLimits } from "@suite/boat-core";
import type { RunView, SlotView, StreamMessage } from "../shared/types.ts";

export interface RunStreamState {
  run: RunView | null;
  /** slotId -> that slot's events, oldest first */
  events: Record<string, BoatEvent[]>;
  /** Server clock minus browser clock, so timers tick on the server's time. */
  clockOffsetMs: number;
  authRequired: string | null;
}

export const EMPTY_RUN_STATE: RunStreamState = {
  run: null,
  events: {},
  clockOffsetMs: 0,
  authRequired: null,
};

export function upsertEvent(list: BoatEvent[], ev: BoatEvent): BoatEvent[] {
  const idx = list.findIndex((e) => e.id === ev.id);
  if (idx >= 0) {
    const next = list.slice();
    next[idx] = ev;
    return next;
  }
  const next = [...list, ev];
  // New events nearly always belong at the end; only sort when one does not.
  const prev = list[list.length - 1];
  if (prev && (prev.timestamp ?? 0) > (ev.timestamp ?? 0)) {
    next.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
  }
  return next;
}

function replaceSlot(run: RunView, slot: SlotView): RunView {
  return { ...run, slots: run.slots.map((s) => (s.id === slot.id ? slot : s)) };
}

/** Applies one stream message. Messages for a different run are ignored. */
export function reduceStream(
  state: RunStreamState,
  msg: StreamMessage,
  receivedAt: number
): RunStreamState {
  switch (msg.type) {
    case "run_snapshot":
      return {
        run: msg.run,
        events: msg.events,
        clockOffsetMs: msg.run.serverNow - receivedAt,
        authRequired: null,
      };
    case "run_updated":
      if (state.run && state.run.id !== msg.runId) return state;
      return { ...state, run: msg.run, clockOffsetMs: msg.run.serverNow - receivedAt };
    case "slot_status":
      if (!state.run || state.run.id !== msg.runId) return state;
      return { ...state, run: replaceSlot(state.run, msg.slot) };
    case "slot_event":
      if (state.run && state.run.id !== msg.runId) return state;
      return {
        ...state,
        events: {
          ...state.events,
          [msg.slotId]: upsertEvent(state.events[msg.slotId] ?? [], msg.event),
        },
      };
    case "auth_required":
      return { ...state, authRequired: msg.reason };
    default:
      return state;
  }
}

export function liveElapsedMs(slot: SlotView, serverNow: number): number | null {
  if (slot.startedAt === null) return null;
  if (slot.status === "running" && !slot.reaped) return Math.max(0, serverNow - slot.startedAt);
  return slot.elapsedMs;
}

export function formatElapsed(ms: number | null): string {
  if (ms === null) return "–:––";
  const totalSeconds = ms / 1000;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds - minutes * 60;
  return `${minutes}:${seconds.toFixed(1).padStart(4, "0")}`;
}

/** Finished slots first, quickest at the top; the rest keep their lane order. */
export function standings(slots: SlotView[]): Array<{ slot: SlotView; rank: number | null }> {
  const finished = slots
    .filter((s) => s.status === "done" && s.elapsedMs !== null)
    .sort((a, b) => a.elapsedMs! - b.elapsedMs!);
  const rest = slots.filter((s) => !finished.includes(s));
  return [
    ...finished.map((slot, i) => ({ slot, rank: i + 1 })),
    ...rest.map((slot) => ({ slot, rank: null })),
  ];
}

export interface Capacity {
  running: number;
  max: number | null;
  available: number | null;
}

/** Mirrors the server's reading of the limits, including both field spellings. */
export function readCapacity(limits: BoatLimits | null, appCap: number | null): Capacity | null {
  if (!limits) return null;
  const loose = limits as BoatLimits & { runningSandboxes?: number; maxConcurrentSandboxes?: number };
  const running = Number(loose.activeSandboxes ?? loose.runningSandboxes ?? 0) || 0;
  const caps = [loose.maxActiveSandboxes ?? loose.maxConcurrentSandboxes, appCap].filter(
    (n): n is number => typeof n === "number" && Number.isFinite(n)
  );
  const max = caps.length > 0 ? Math.min(...caps) : null;
  return { running, max, available: max === null ? null : Math.max(0, max - running) };
}

export function shortId(id: string | null | undefined, keep = 8): string {
  if (!id) return "";
  return id.length > keep + 4 ? `${id.slice(0, keep)}…` : id;
}

/** `#rrggbb` -> `rgba(r, g, b, alpha)` for tinted harness surfaces. */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgba(${parseInt(m[1]!, 16)}, ${parseInt(m[2]!, 16)}, ${parseInt(m[3]!, 16)}, ${alpha})`;
}
