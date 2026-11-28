import type { BoatEvent } from "@suite/boat-core";
import type { RunMode } from "../shared/types.ts";

/** A fork's own clock and Boat's clock can disagree a little. */
const FORK_CLOCK_SLACK_MS = 60_000;

const FINISHED_STATUSES = new Set(["finished", "completed", "complete", "done", "success", "succeeded"]);
const FAILED_STATUSES = new Set(["error", "errored", "failed", "cancelled", "canceled", "timeout", "timed_out"]);

export interface SlotMatchInfo {
  conversation_id: string | null;
  prompt_id: string | null;
  forked_at: number | null;
}

/**
 * Does this sandbox event belong to this slot's turn?
 *
 * In conversations mode every slot shares one sandbox, so only the
 * conversation (or the prompt that opened it) can tell slots apart. In fork
 * mode the sandbox is the slot's own, so anything after the fork counts too;
 * the time check only keeps out history the fork may have inherited.
 */
export function eventBelongsToSlot(ev: BoatEvent, slot: SlotMatchInfo, mode: RunMode): boolean {
  if (slot.conversation_id && ev.conversationId === slot.conversation_id) return true;
  if (slot.prompt_id && (ev.id === slot.prompt_id || ev.taskId === slot.prompt_id)) return true;
  if (mode === "fork" && slot.forked_at !== null && typeof ev.timestamp === "number") {
    return ev.timestamp >= slot.forked_at - FORK_CLOCK_SLACK_MS;
  }
  return false;
}

export function sortEvents(events: BoatEvent[]): BoatEvent[] {
  return events
    .map((ev, i) => ({ ev, i }))
    .sort((a, b) => (a.ev.timestamp ?? 0) - (b.ev.timestamp ?? 0) || a.i - b.i)
    .map((x) => x.ev);
}

export interface SlotProgress {
  phase: "running" | "done" | "error";
  /** Timestamp of the prompt event, on Boat's clock. */
  promptAt: number | null;
  lastEventAt: number | null;
  conversationId: string | null;
  errorMessage: string | null;
}

/**
 * Reads a slot's turn state from its events (oldest first).
 *
 * A turn is over when its prompt event reports a final status, or when the
 * newest response is no longer streaming. The second rule can be early if a
 * harness sends a finished message and then keeps working, so callers move a
 * slot back to running when later events say so.
 */
export function deriveProgress(events: BoatEvent[], promptId: string | null): SlotProgress {
  const prompts = events.filter((e) => e.type === "prompt");
  const promptEv =
    (promptId ? prompts.find((e) => e.id === promptId || e.taskId === promptId) : undefined) ??
    prompts[prompts.length - 1];
  const last = events[events.length - 1];
  const responses = events.filter((e) => e.type === "response");
  const lastResponse = responses[responses.length - 1];

  const base = {
    promptAt: typeof promptEv?.timestamp === "number" ? promptEv.timestamp : null,
    lastEventAt: typeof last?.timestamp === "number" ? last.timestamp : null,
    conversationId: promptEv?.conversationId ?? lastResponse?.conversationId ?? null,
  };

  const promptStatus = String(promptEv?.data?.status ?? "").toLowerCase();
  const responseStatus = String(lastResponse?.data?.status ?? "").toLowerCase();

  if (FAILED_STATUSES.has(promptStatus) || FAILED_STATUSES.has(responseStatus)) {
    const detail = lastResponse?.data?.message ?? lastResponse?.data?.content;
    return {
      ...base,
      phase: "error",
      errorMessage:
        typeof detail === "string" && detail.trim()
          ? detail.trim().slice(0, 300)
          : `The agent turn ended with status "${FAILED_STATUSES.has(promptStatus) ? promptStatus : responseStatus}"`,
    };
  }

  const finished =
    FINISHED_STATUSES.has(promptStatus) ||
    FINISHED_STATUSES.has(responseStatus) ||
    lastResponse?.data?.is_streaming === false;

  return { ...base, phase: finished ? "done" : "running", errorMessage: null };
}
