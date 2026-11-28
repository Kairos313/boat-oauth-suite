import type { BoatEvent } from "@suite/boat-core";
import type { TurnInfo } from "./types.ts";

/** Groups raw agent events into turns (one per prompt), oldest first. Shared by the server timeline and the live UI. */
export function foldTurns(events: readonly BoatEvent[]): TurnInfo[] {
  const turns = new Map<string, TurnInfo>();
  for (const ev of events) {
    const turnId = ev.taskId ?? (ev.type === "prompt" ? ev.id : null);
    if (!turnId) continue;
    let turn = turns.get(turnId);
    if (!turn) {
      turn = {
        id: turnId,
        conversationId: ev.conversationId ?? null,
        prompt: "",
        provider: null,
        model: null,
        status: "running",
        startedAt: ev.timestamp,
        endedAt: null,
        responseCount: 0,
        toolCount: 0,
        steerCount: 0,
      };
      turns.set(turnId, turn);
    }
    turn.startedAt = Math.min(turn.startedAt, ev.timestamp);
    if (typeof ev.data?.provider === "string") turn.provider ??= ev.data.provider;
    if (typeof ev.data?.model === "string") turn.model ??= ev.data.model;
    if (ev.type === "prompt") {
      turn.prompt = String(ev.data?.prompt ?? "");
      if (ev.data?.status === "finished") turn.status = "finished";
    } else if (ev.type === "steer") {
      turn.steerCount++;
    } else if (ev.type === "response") {
      turn.responseCount++;
      turn.toolCount += ev.data?.tools?.length ?? 0;
      if (ev.data?.is_streaming === false) turn.status = "finished";
    }
    if (ev.type !== "prompt") turn.endedAt = Math.max(turn.endedAt ?? 0, ev.timestamp);
  }
  const list = Array.from(turns.values()).sort((a, b) => a.startedAt - b.startedAt);
  for (const turn of list) if (turn.status === "running") turn.endedAt = null;
  return list;
}
