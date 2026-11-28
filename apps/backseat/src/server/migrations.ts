import type { Migration } from "@suite/boat-core/server";

export const BACKSEAT_MIGRATIONS: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS bs_room (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        host_connection_id TEXT NOT NULL,
        host_org_id TEXT,
        host_name TEXT NOT NULL,
        sandbox_id TEXT NOT NULL,
        sandbox_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        model TEXT,
        conversation_id TEXT,
        status TEXT NOT NULL DEFAULT 'live',
        moderation_mode TEXT NOT NULL DEFAULT 'veto_5s',
        round_duration_sec INTEGER NOT NULL DEFAULT 20,
        public_preview_url TEXT,
        share_preview INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        ended_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_bs_room_host ON bs_room (host_connection_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_bs_room_status ON bs_room (status, created_at DESC);

      CREATE TABLE IF NOT EXISTS bs_round (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        round_number INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        opens_at INTEGER NOT NULL,
        closes_at INTEGER NOT NULL,
        veto_until INTEGER,
        winning_suggestion_id TEXT,
        dispatch_method TEXT,
        dispatch_error TEXT,
        dispatched_at INTEGER,
        UNIQUE (room_id, round_number),
        FOREIGN KEY (room_id) REFERENCES bs_room (id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bs_round_room ON bs_round (room_id, round_number DESC);

      CREATE TABLE IF NOT EXISTS bs_suggestion (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        round_id TEXT NOT NULL,
        author_handle TEXT NOT NULL,
        voter_token_hash TEXT NOT NULL,
        text TEXT NOT NULL,
        votes_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at INTEGER NOT NULL,
        FOREIGN KEY (room_id) REFERENCES bs_room (id) ON DELETE CASCADE,
        FOREIGN KEY (round_id) REFERENCES bs_round (id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bs_suggestion_round ON bs_suggestion (round_id, votes_count DESC, created_at ASC);

      CREATE TABLE IF NOT EXISTS bs_vote (
        round_id TEXT NOT NULL,
        voter_token_hash TEXT NOT NULL,
        suggestion_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (round_id, voter_token_hash),
        FOREIGN KEY (round_id) REFERENCES bs_round (id) ON DELETE CASCADE,
        FOREIGN KEY (suggestion_id) REFERENCES bs_suggestion (id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS bs_dispatch_log (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL,
        round_number INTEGER NOT NULL,
        prompt_text TEXT NOT NULL,
        method TEXT NOT NULL,
        ok INTEGER NOT NULL DEFAULT 1,
        detail TEXT,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (room_id) REFERENCES bs_room (id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_bs_dispatch_room ON bs_dispatch_log (room_id, created_at DESC);
    `,
  },
];
