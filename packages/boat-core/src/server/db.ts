import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface Migration {
  version: number;
  sql: string;
}

const CORE_MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS core_connection (
        id TEXT PRIMARY KEY,
        boat_user_id TEXT NOT NULL,
        boat_user_name TEXT,
        boat_user_email TEXT,
        mode TEXT NOT NULL CHECK (mode IN ('live', 'demo')),
        issuer TEXT NOT NULL,
        scopes TEXT NOT NULL,
        access_token_enc BLOB,
        access_expires_at INTEGER,
        refresh_token_enc BLOB,
        generation INTEGER NOT NULL DEFAULT 0,
        refresh_state TEXT NOT NULL DEFAULT 'idle' CHECK (refresh_state IN ('idle', 'in_flight')),
        refresh_started_at INTEGER,
        refresh_owner TEXT,
        refresh_lease_until INTEGER,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'needs_reauth')),
        status_reason TEXT,
        updated_at INTEGER NOT NULL,
        UNIQUE (boat_user_id, mode)
      );

      CREATE TABLE IF NOT EXISTS core_session (
        id_hash BLOB PRIMARY KEY,
        connection_id TEXT REFERENCES core_connection(id) ON DELETE CASCADE,
        org_id TEXT,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS core_oauth_tx (
        state_hash BLOB PRIMARY KEY,
        code_verifier_enc BLOB NOT NULL,
        tx_cookie_hash BLOB NOT NULL,
        issuer TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('live', 'demo')),
        return_to TEXT,
        expires_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_core_session_conn ON core_session(connection_id);
      CREATE INDEX IF NOT EXISTS idx_core_oauth_tx_exp ON core_oauth_tx(expires_at);
    `,
  },
];

export function openAppDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS core_migration (
      namespace TEXT NOT NULL,
      version INTEGER NOT NULL,
      applied_at INTEGER NOT NULL,
      PRIMARY KEY (namespace, version)
    );
  `);
  runMigrations(db, "core", CORE_MIGRATIONS);
  return db;
}

export function runMigrations(db: DatabaseSync, namespace: string, migrations: Migration[]): void {
  const getApplied = db.prepare(
    "SELECT version FROM core_migration WHERE namespace = ? ORDER BY version ASC"
  );
  const applied = new Set(
    (getApplied.all(namespace) as Array<{ version: number }>).map((r) => r.version)
  );
  const record = db.prepare(
    "INSERT INTO core_migration (namespace, version, applied_at) VALUES (?, ?, ?)"
  );

  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (applied.has(m.version)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(m.sql);
      record.run(namespace, m.version, Date.now());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}
