import type { DatabaseSync } from "node:sqlite";
import type { Migration } from "@suite/boat-core/server";
import type { FileHashCache } from "./diff.ts";

export const REWIND_MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS rw_branch (
        id TEXT PRIMARY KEY,
        connection_id TEXT NOT NULL REFERENCES core_connection(id) ON DELETE CASCADE,
        org_id TEXT NOT NULL,
        sandbox_id TEXT NOT NULL,
        sandbox_name TEXT,
        parent_sandbox_id TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('checkpoint', 'latest')),
        checkpoint_name TEXT,
        idempotency_key TEXT NOT NULL,
        provider TEXT,
        model TEXT,
        prompt TEXT,
        prompt_id TEXT,
        conversation_id TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
        created_at INTEGER NOT NULL,
        deleted_at INTEGER,
        UNIQUE (connection_id, sandbox_id),
        UNIQUE (connection_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS idx_rw_branch_parent ON rw_branch(connection_id, parent_sandbox_id);

      CREATE TABLE IF NOT EXISTS rw_checkpoint (
        connection_id TEXT NOT NULL REFERENCES core_connection(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        org_id TEXT NOT NULL,
        sandbox_id TEXT NOT NULL,
        snapshot_id TEXT,
        label TEXT,
        kind TEXT NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual', 'pre-prompt')),
        prompt_id TEXT,
        status TEXT NOT NULL CHECK (status IN ('saving', 'ready', 'failed')),
        size_bytes INTEGER,
        file_count INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (connection_id, name)
      );
      CREATE INDEX IF NOT EXISTS idx_rw_checkpoint_sandbox ON rw_checkpoint(connection_id, sandbox_id);

      CREATE TABLE IF NOT EXISTS rw_file_hash (
        snapshot_id TEXT NOT NULL,
        path TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (snapshot_id, path)
      );
    `,
  },
];

export interface BranchRow {
  id: string;
  connection_id: string;
  org_id: string;
  sandbox_id: string;
  sandbox_name: string | null;
  parent_sandbox_id: string;
  mode: "checkpoint" | "latest";
  checkpoint_name: string | null;
  idempotency_key: string;
  provider: string | null;
  model: string | null;
  prompt: string | null;
  prompt_id: string | null;
  conversation_id: string | null;
  status: "active" | "deleted";
  created_at: number;
  deleted_at: number | null;
}

export interface CheckpointRow {
  connection_id: string;
  name: string;
  org_id: string;
  sandbox_id: string;
  snapshot_id: string | null;
  label: string | null;
  kind: "manual" | "pre-prompt";
  prompt_id: string | null;
  status: "saving" | "ready" | "failed";
  size_bytes: number | null;
  file_count: number | null;
  created_at: number;
  updated_at: number;
}

/** All Rewind persistence. Every branch/checkpoint query is scoped to the caller's connection. */
export class RewindStore implements FileHashCache {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  // --- rw_branch ---

  insertBranch(row: Omit<BranchRow, "status" | "deleted_at">): BranchRow {
    this.#db
      .prepare(
        `INSERT INTO rw_branch
           (id, connection_id, org_id, sandbox_id, sandbox_name, parent_sandbox_id, mode, checkpoint_name,
            idempotency_key, provider, model, prompt, prompt_id, conversation_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
         ON CONFLICT (connection_id, sandbox_id) DO NOTHING`
      )
      .run(
        row.id,
        row.connection_id,
        row.org_id,
        row.sandbox_id,
        row.sandbox_name,
        row.parent_sandbox_id,
        row.mode,
        row.checkpoint_name,
        row.idempotency_key,
        row.provider,
        row.model,
        row.prompt,
        row.prompt_id,
        row.conversation_id,
        row.created_at
      );
    return this.getBranchBySandbox(row.connection_id, row.sandbox_id)!;
  }

  setBranchPrompt(
    connectionId: string,
    sandboxId: string,
    prompt: { promptId: string; conversationId: string | null; provider: string; model: string | null }
  ): void {
    this.#db
      .prepare(
        `UPDATE rw_branch SET prompt_id = ?, conversation_id = ?, provider = ?, model = ?
         WHERE connection_id = ? AND sandbox_id = ?`
      )
      .run(prompt.promptId, prompt.conversationId, prompt.provider, prompt.model, connectionId, sandboxId);
  }

  markBranchDeleted(connectionId: string, sandboxId: string): void {
    this.#db
      .prepare(
        "UPDATE rw_branch SET status = 'deleted', deleted_at = ? WHERE connection_id = ? AND sandbox_id = ?"
      )
      .run(Date.now(), connectionId, sandboxId);
  }

  getBranchBySandbox(connectionId: string, sandboxId: string): BranchRow | null {
    const row = this.#db
      .prepare("SELECT * FROM rw_branch WHERE connection_id = ? AND sandbox_id = ?")
      .get(connectionId, sandboxId) as BranchRow | undefined;
    return row ?? null;
  }

  getBranchByIdempotencyKey(connectionId: string, key: string): BranchRow | null {
    const row = this.#db
      .prepare("SELECT * FROM rw_branch WHERE connection_id = ? AND idempotency_key = ?")
      .get(connectionId, key) as BranchRow | undefined;
    return row ?? null;
  }

  listBranches(connectionId: string, orgId: string): BranchRow[] {
    return this.#db
      .prepare("SELECT * FROM rw_branch WHERE connection_id = ? AND org_id = ? ORDER BY created_at ASC, id ASC")
      .all(connectionId, orgId) as unknown as BranchRow[];
  }

  listChildBranches(connectionId: string, parentSandboxId: string): BranchRow[] {
    return this.#db
      .prepare(
        "SELECT * FROM rw_branch WHERE connection_id = ? AND parent_sandbox_id = ? ORDER BY created_at ASC, id ASC"
      )
      .all(connectionId, parentSandboxId) as unknown as BranchRow[];
  }

  // --- rw_checkpoint ---

  insertCheckpoint(row: CheckpointRow): void {
    this.#db
      .prepare(
        `INSERT INTO rw_checkpoint
           (connection_id, name, org_id, sandbox_id, snapshot_id, label, kind, prompt_id, status,
            size_bytes, file_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.connection_id,
        row.name,
        row.org_id,
        row.sandbox_id,
        row.snapshot_id,
        row.label,
        row.kind,
        row.prompt_id,
        row.status,
        row.size_bytes,
        row.file_count,
        row.created_at,
        row.updated_at
      );
  }

  updateCheckpoint(
    connectionId: string,
    name: string,
    patch: {
      status: CheckpointRow["status"];
      snapshotId?: string | null;
      sizeBytes?: number | null;
      fileCount?: number | null;
    }
  ): void {
    this.#db
      .prepare(
        `UPDATE rw_checkpoint
         SET status = ?,
             snapshot_id = COALESCE(?, snapshot_id),
             size_bytes = COALESCE(?, size_bytes),
             file_count = COALESCE(?, file_count),
             updated_at = ?
         WHERE connection_id = ? AND name = ?`
      )
      .run(
        patch.status,
        patch.snapshotId ?? null,
        patch.sizeBytes ?? null,
        patch.fileCount ?? null,
        Date.now(),
        connectionId,
        name
      );
  }

  setCheckpointPrompt(connectionId: string, name: string, promptId: string): void {
    this.#db
      .prepare("UPDATE rw_checkpoint SET prompt_id = ? WHERE connection_id = ? AND name = ?")
      .run(promptId, connectionId, name);
  }

  getCheckpoint(connectionId: string, name: string): CheckpointRow | null {
    const row = this.#db
      .prepare("SELECT * FROM rw_checkpoint WHERE connection_id = ? AND name = ?")
      .get(connectionId, name) as CheckpointRow | undefined;
    return row ?? null;
  }

  listCheckpoints(connectionId: string, sandboxId: string): CheckpointRow[] {
    return this.#db
      .prepare(
        "SELECT * FROM rw_checkpoint WHERE connection_id = ? AND sandbox_id = ? ORDER BY created_at ASC, name ASC"
      )
      .all(connectionId, sandboxId) as unknown as CheckpointRow[];
  }

  // --- rw_file_hash ---
  // Not connection-scoped on purpose: rows are only read after Boat authorized the same snapshot's
  // tree for the caller, and a row holds a digest, never file content.

  get(snapshotId: string, path: string): { size: number; sha256: string } | null {
    const row = this.#db
      .prepare("SELECT size, sha256 FROM rw_file_hash WHERE snapshot_id = ? AND path = ?")
      .get(snapshotId, path) as { size: number; sha256: string } | undefined;
    return row ?? null;
  }

  put(snapshotId: string, path: string, size: number, sha256: string): void {
    this.#db
      .prepare(
        `INSERT INTO rw_file_hash (snapshot_id, path, size, sha256, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (snapshot_id, path) DO UPDATE SET size = excluded.size, sha256 = excluded.sha256`
      )
      .run(snapshotId, path, size, sha256, Date.now());
  }
}
