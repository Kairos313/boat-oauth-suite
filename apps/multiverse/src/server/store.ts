import type { DatabaseSync } from "node:sqlite";
import type { Migration } from "@suite/boat-core/server";
import type {
  ArenaProvider,
  RunMode,
  RunStatus,
  RunView,
  SlotDisplayStatus,
  SlotLifecycle,
  SlotView,
} from "../shared/types.ts";

export const MULTIVERSE_MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS mv_run (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL,
        org_id TEXT,
        base_sandbox_id TEXT NOT NULL,
        prompt TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('fork', 'conversations')),
        launching INTEGER NOT NULL DEFAULT 1,
        winner_slot_id TEXT,
        created_at INTEGER NOT NULL,
        crowned_at INTEGER,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mv_slot (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL REFERENCES mv_run(id) ON DELETE CASCADE,
        idx INTEGER NOT NULL,
        provider TEXT NOT NULL,
        model TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'forking', 'running', 'done', 'error', 'interrupted')),
        sandbox_id TEXT,
        forked_sandbox_id TEXT,
        conversation_id TEXT,
        prompt_id TEXT,
        forked_at INTEGER,
        started_at INTEGER,
        finished_at INTEGER,
        last_event_at INTEGER,
        event_count INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        is_winner INTEGER NOT NULL DEFAULT 0,
        reaped INTEGER NOT NULL DEFAULT 0,
        reaped_at INTEGER,
        reap_error TEXT,
        expires_at INTEGER,
        UNIQUE (run_id, idx)
      );

      CREATE INDEX IF NOT EXISTS idx_mv_run_conn ON mv_run(connection_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_mv_slot_run ON mv_slot(run_id, idx);
      CREATE INDEX IF NOT EXISTS idx_mv_slot_expiry ON mv_slot(reaped, expires_at);
    `,
  },
];

export interface RunRow {
  id: string;
  connection_id: string;
  org_id: string | null;
  base_sandbox_id: string;
  prompt: string;
  mode: RunMode;
  launching: number;
  winner_slot_id: string | null;
  created_at: number;
  crowned_at: number | null;
  updated_at: number;
}

export interface SlotRow {
  id: string;
  run_id: string;
  idx: number;
  provider: ArenaProvider;
  model: string | null;
  status: SlotLifecycle;
  sandbox_id: string | null;
  forked_sandbox_id: string | null;
  conversation_id: string | null;
  prompt_id: string | null;
  forked_at: number | null;
  started_at: number | null;
  finished_at: number | null;
  last_event_at: number | null;
  event_count: number;
  error: string | null;
  is_winner: number;
  reaped: number;
  reaped_at: number | null;
  reap_error: string | null;
  expires_at: number | null;
}

type SlotPatch = Partial<Omit<SlotRow, "id" | "run_id" | "idx" | "provider">>;

const SLOT_COLUMNS: ReadonlySet<string> = new Set([
  "model",
  "status",
  "sandbox_id",
  "forked_sandbox_id",
  "conversation_id",
  "prompt_id",
  "forked_at",
  "started_at",
  "finished_at",
  "last_event_at",
  "event_count",
  "error",
  "is_winner",
  "reaped",
  "reaped_at",
  "reap_error",
  "expires_at",
]);

export class MultiverseStore {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  createRun(
    run: Omit<RunRow, "launching" | "winner_slot_id" | "crowned_at" | "updated_at">,
    slots: Array<Pick<SlotRow, "id" | "idx" | "provider" | "model" | "status" | "sandbox_id">>
  ): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db
        .prepare(
          `INSERT INTO mv_run (id, connection_id, org_id, base_sandbox_id, prompt, mode, launching, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          run.id,
          run.connection_id,
          run.org_id,
          run.base_sandbox_id,
          run.prompt,
          run.mode,
          run.created_at,
          run.created_at
        );
      const insertSlot = this.#db.prepare(
        `INSERT INTO mv_slot (id, run_id, idx, provider, model, status, sandbox_id) VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const s of slots) {
        insertSlot.run(s.id, run.id, s.idx, s.provider, s.model, s.status, s.sandbox_id);
      }
      this.#db.exec("COMMIT");
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
  }

  getRun(runId: string): RunRow | null {
    const row = this.#db.prepare("SELECT * FROM mv_run WHERE id = ?").get(runId);
    return (row as unknown as RunRow | undefined) ?? null;
  }

  listRuns(connectionId: string, limit = 50): RunRow[] {
    return this.#db
      .prepare("SELECT * FROM mv_run WHERE connection_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
      .all(connectionId, limit) as unknown as RunRow[];
  }

  listSlots(runId: string): SlotRow[] {
    return this.#db
      .prepare("SELECT * FROM mv_slot WHERE run_id = ? ORDER BY idx ASC")
      .all(runId) as unknown as SlotRow[];
  }

  getSlot(runId: string, slotId: string): SlotRow | null {
    const row = this.#db
      .prepare("SELECT * FROM mv_slot WHERE id = ? AND run_id = ?")
      .get(slotId, runId);
    return (row as unknown as SlotRow | undefined) ?? null;
  }

  updateSlot(slotId: string, patch: SlotPatch): void {
    const keys = Object.keys(patch).filter((k) => SLOT_COLUMNS.has(k));
    if (keys.length === 0) return;
    const values = keys.map((k) => {
      const v = (patch as Record<string, string | number | null | undefined>)[k];
      return v === undefined ? null : v;
    });
    this.#db
      .prepare(`UPDATE mv_slot SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
      .run(...values, slotId);
  }

  touchRun(runId: string, now: number): void {
    this.#db.prepare("UPDATE mv_run SET updated_at = ? WHERE id = ?").run(now, runId);
  }

  setRunLaunched(runId: string, now: number): void {
    this.#db
      .prepare("UPDATE mv_run SET launching = 0, updated_at = ? WHERE id = ?")
      .run(now, runId);
  }

  crownRun(runId: string, winnerSlotId: string, now: number): void {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db
        .prepare("UPDATE mv_run SET winner_slot_id = ?, crowned_at = ?, updated_at = ? WHERE id = ?")
        .run(winnerSlotId, now, now, runId);
      this.#db.prepare("UPDATE mv_slot SET is_winner = 0 WHERE run_id = ?").run(runId);
      this.#db.prepare("UPDATE mv_slot SET is_winner = 1 WHERE id = ? AND run_id = ?").run(winnerSlotId, runId);
      this.#db.exec("COMMIT");
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
  }

  /**
   * A launch only lives in this process. After a restart, anything still
   * marked as launching will never finish, so close it out with an error.
   */
  failInterruptedLaunches(now: number): number {
    const stale = this.#db
      .prepare("SELECT id FROM mv_run WHERE launching = 1")
      .all() as unknown as Array<{ id: string }>;
    for (const r of stale) {
      this.#db
        .prepare(
          `UPDATE mv_slot SET status = 'error', finished_at = ?,
                  error = 'The server restarted while this slot was launching'
           WHERE run_id = ? AND status IN ('pending', 'forking')`
        )
        .run(now, r.id);
      this.setRunLaunched(r.id, now);
    }
    return stale.length;
  }

  /** True if any Multiverse run uses this sandbox as its base (must never be deleted or stopped as a fork). */
  isBaseSandboxForAnyRun(sandboxId: string): boolean {
    const row = this.#db
      .prepare("SELECT 1 AS hit FROM mv_run WHERE base_sandbox_id = ? LIMIT 1")
      .get(sandboxId) as { hit: number } | undefined;
    return row !== undefined;
  }

  /** Forked sandboxes past their TTL that nobody crowned, nobody stopped, and no run uses as a base. */
  listExpiredForkSlots(now: number): Array<SlotRow & { run: RunRow }> {
    const slots = this.#db
      .prepare(
        `SELECT s.* FROM mv_slot s
         WHERE s.forked_sandbox_id IS NOT NULL AND s.reaped = 0 AND s.is_winner = 0
           AND s.expires_at IS NOT NULL AND s.expires_at <= ?
           AND s.forked_sandbox_id NOT IN (SELECT base_sandbox_id FROM mv_run)
         ORDER BY s.run_id, s.idx`
      )
      .all(now) as unknown as SlotRow[];
    const out: Array<SlotRow & { run: RunRow }> = [];
    for (const s of slots) {
      const run = this.getRun(s.run_id);
      if (run) out.push({ ...s, run });
    }
    return out;
  }
}

export function slotDisplayStatus(slot: SlotRow): SlotDisplayStatus {
  if (slot.reaped) return "reaped";
  if (slot.is_winner) return "winner";
  return slot.status;
}

export function toSlotView(slot: SlotRow, now: number): SlotView {
  const end = slot.finished_at ?? (slot.status === "running" ? now : null);
  return {
    id: slot.id,
    runId: slot.run_id,
    idx: slot.idx,
    provider: slot.provider,
    model: slot.model,
    status: slot.status,
    displayStatus: slotDisplayStatus(slot),
    sandboxId: slot.sandbox_id,
    forkedSandboxId: slot.forked_sandbox_id,
    conversationId: slot.conversation_id,
    promptId: slot.prompt_id,
    startedAt: slot.started_at,
    finishedAt: slot.finished_at,
    elapsedMs:
      slot.started_at !== null && end !== null ? Math.max(0, end - slot.started_at) : null,
    eventCount: slot.event_count,
    lastEventAt: slot.last_event_at,
    error: slot.error,
    isWinner: slot.is_winner === 1,
    reaped: slot.reaped === 1,
    reapedAt: slot.reaped_at,
    reapError: slot.reap_error,
    expiresAt: slot.expires_at,
  };
}

export function deriveRunStatus(run: RunRow, slots: SlotRow[]): RunStatus {
  if (run.launching) return "launching";
  // Every fork deleted outranks a crown: after Reap All the winner is gone too.
  const forks = slots.filter((s) => s.forked_sandbox_id);
  if (forks.length > 0 && forks.every((s) => s.reaped)) return "reaped";
  if (run.winner_slot_id) return "crowned";
  if (slots.some((s) => s.status === "running" || s.status === "forking" || s.status === "pending")) {
    return "racing";
  }
  return "finished";
}

export function toRunView(run: RunRow, slots: SlotRow[], now: number): RunView {
  return {
    id: run.id,
    mode: run.mode,
    status: deriveRunStatus(run, slots),
    prompt: run.prompt,
    baseSandboxId: run.base_sandbox_id,
    orgId: run.org_id,
    winnerSlotId: run.winner_slot_id,
    createdAt: run.created_at,
    crownedAt: run.crowned_at,
    updatedAt: run.updated_at,
    serverNow: now,
    liveForkCount: slots.filter((s) => s.forked_sandbox_id && !s.reaped).length,
    slots: slots.map((s) => toSlotView(s, now)),
  };
}
