import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { decryptSecret, encryptSecret, Secret } from "./crypto.ts";

export interface ConnectionRow {
  id: string;
  boat_user_id: string;
  boat_user_name: string | null;
  boat_user_email: string | null;
  mode: "live" | "demo";
  issuer: string;
  scopes: string;
  access_token_enc: Uint8Array | null;
  access_expires_at: number | null;
  refresh_token_enc: Uint8Array | null;
  generation: number;
  refresh_state: "idle" | "in_flight";
  refresh_started_at: number | null;
  refresh_owner: string | null;
  refresh_lease_until: number | null;
  status: "active" | "needs_reauth";
  status_reason: string | null;
  updated_at: number;
}

export interface TokenLease {
  accessToken: Secret<string>;
  generation: number;
  mode: "live" | "demo";
  issuer: string;
  scopes: string;
}

export interface TokenEndpointResult {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
}

export class AuthRequiredError extends Error {
  readonly code = "auth_required";
  readonly status = 401;
  readonly reason: string;

  constructor(reason: string) {
    super(`Boat authentication required: ${reason}`);
    this.reason = reason;
  }
}

export class TokenRefreshUnavailableError extends Error {
  readonly code = "refresh_unavailable";
  readonly status = 503;

  constructor(message: string) {
    super(message);
  }
}

export interface TokenManagerOptions {
  db: DatabaseSync;
  encKey: Buffer;
  clientId: string;
  clientSecret?: string;
  liveFetch?: typeof fetch;
  demoFetch?: typeof fetch;
  processId?: string;
  onAuthRequired?: (connectionId: string, reason: string) => void;
  onTokenRotated?: (connectionId: string, generation: number) => void;
}

const FAST_PATH_BUFFER_MS = 2 * 60 * 1000;
const LEASE_MS = 20_000;
const RETRY_WINDOW_MS = 55_000;
const HTTP_TIMEOUT_MS = 15_000;

export class TokenManager {
  readonly #db: DatabaseSync;
  readonly #encKey: Buffer;
  readonly #clientId: string;
  readonly #clientSecret?: string;
  readonly #liveFetch: typeof fetch;
  readonly #demoFetch?: typeof fetch;
  readonly #ownerId: string;
  readonly #inFlight = new Map<string, Promise<TokenLease>>();
  readonly #activeReaders = new Map<string, number>();
  readonly #onAuthRequired?: (connectionId: string, reason: string) => void;
  readonly #onTokenRotated?: (connectionId: string, generation: number) => void;

  constructor(opts: TokenManagerOptions) {
    this.#db = opts.db;
    this.#encKey = opts.encKey;
    this.#clientId = opts.clientId;
    this.#clientSecret = opts.clientSecret;
    this.#liveFetch = opts.liveFetch ?? fetch;
    this.#demoFetch = opts.demoFetch;
    this.#ownerId = opts.processId ?? `proc_${process.pid}_${crypto.randomBytes(4).toString("hex")}`;
    this.#onAuthRequired = opts.onAuthRequired;
    this.#onTokenRotated = opts.onTokenRotated;
  }

  getConnection(connectionId: string): ConnectionRow | null {
    const row = this.#db
      .prepare("SELECT * FROM core_connection WHERE id = ?")
      .get(connectionId) as ConnectionRow | undefined;
    return row ?? null;
  }

  upsertConnection(params: {
    boatUserId: string;
    boatUserName?: string | null;
    boatUserEmail?: string | null;
    mode: "live" | "demo";
    issuer: string;
    scopes: string;
    accessToken: string;
    refreshToken?: string | null;
    expiresInSeconds: number;
  }): ConnectionRow {
    const now = Date.now();
    const existing = this.#db
      .prepare("SELECT id, generation FROM core_connection WHERE boat_user_id = ? AND mode = ?")
      .get(params.boatUserId, params.mode) as { id: string; generation: number } | undefined;

    const id = existing?.id ?? `conn_${crypto.randomBytes(12).toString("hex")}`;
    const generation = (existing?.generation ?? 0) + 1;
    const accessEnc = encryptSecret(params.accessToken, this.#encKey, id);
    const refreshEnc = params.refreshToken
      ? encryptSecret(params.refreshToken, this.#encKey, id)
      : null;
    const expiresAt = now + Math.max(30, params.expiresInSeconds) * 1000;

    this.#db.exec("BEGIN IMMEDIATE");
    try {
      if (existing) {
        this.#db
          .prepare(
            `UPDATE core_connection
             SET boat_user_name = ?, boat_user_email = ?, issuer = ?, scopes = ?,
                 access_token_enc = ?, access_expires_at = ?, refresh_token_enc = ?,
                 generation = ?, refresh_state = 'idle', refresh_started_at = NULL,
                 refresh_owner = NULL, refresh_lease_until = NULL,
                 status = 'active', status_reason = NULL, updated_at = ?
             WHERE id = ?`
          )
          .run(
            params.boatUserName ?? null,
            params.boatUserEmail ?? null,
            params.issuer,
            params.scopes,
            accessEnc,
            expiresAt,
            refreshEnc,
            generation,
            now,
            id
          );
      } else {
        this.#db
          .prepare(
            `INSERT INTO core_connection (
               id, boat_user_id, boat_user_name, boat_user_email, mode, issuer, scopes,
               access_token_enc, access_expires_at, refresh_token_enc,
               generation, refresh_state, status, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', 'active', ?)`
          )
          .run(
            id,
            params.boatUserId,
            params.boatUserName ?? null,
            params.boatUserEmail ?? null,
            params.mode,
            params.issuer,
            params.scopes,
            accessEnc,
            expiresAt,
            refreshEnc,
            generation,
            now
          );
      }
      this.#db.exec("COMMIT");
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }

    this.#onTokenRotated?.(id, generation);
    return this.getConnection(id)!;
  }

  async withAccessToken<T>(
    connectionId: string,
    fn: (lease: TokenLease) => Promise<T>
  ): Promise<T> {
    const lease = await this.getAccessToken(connectionId);
    this.#activeReaders.set(connectionId, (this.#activeReaders.get(connectionId) ?? 0) + 1);
    try {
      return await fn(lease);
    } finally {
      const next = (this.#activeReaders.get(connectionId) ?? 1) - 1;
      if (next <= 0) this.#activeReaders.delete(connectionId);
      else this.#activeReaders.set(connectionId, next);
    }
  }

  async getAccessToken(
    connectionId: string,
    opts?: { failedGeneration?: number; forceRefresh?: boolean }
  ): Promise<TokenLease> {
    const row = this.getConnection(connectionId);
    if (!row) {
      throw new AuthRequiredError("connection_not_found");
    }
    if (row.status === "needs_reauth") {
      throw new AuthRequiredError(row.status_reason ?? "needs_reauth");
    }

    const now = Date.now();
    const needsRefresh =
      opts?.forceRefresh === true ||
      (opts?.failedGeneration !== undefined && row.generation <= opts.failedGeneration) ||
      !row.access_token_enc ||
      !row.access_expires_at ||
      row.access_expires_at - now <= FAST_PATH_BUFFER_MS;

    if (!needsRefresh && row.access_token_enc) {
      const token = decryptSecret(row.access_token_enc, this.#encKey, row.id);
      return {
        accessToken: new Secret(token),
        generation: row.generation,
        mode: row.mode,
        issuer: row.issuer,
        scopes: row.scopes,
      };
    }

    const existingPromise = this.#inFlight.get(connectionId);
    if (existingPromise) {
      return existingPromise;
    }

    const p = this.#refreshSingleFlight(connectionId, opts?.failedGeneration).finally(() => {
      this.#inFlight.delete(connectionId);
    });
    this.#inFlight.set(connectionId, p);
    return p;
  }

  async revokeConnection(connectionId: string): Promise<void> {
    const row = this.getConnection(connectionId);
    if (!row) return;
    if (row.refresh_token_enc) {
      try {
        const rt = decryptSecret(row.refresh_token_enc, this.#encKey, row.id);
        const fetcher = row.mode === "demo" && this.#demoFetch ? this.#demoFetch : this.#liveFetch;
        const revokeUrl = `${row.issuer.replace(/\/$/, "")}/api/boat/oauth2/revoke`;
        const body = new URLSearchParams({ token: rt });
        if (this.#clientId) body.set("client_id", this.#clientId);
        if (this.#clientSecret) body.set("client_secret", this.#clientSecret);
        await fetcher(revokeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        // Best-effort revocation; still wipe local tokens below.
      }
    }
    this.#markNeedsReauth(connectionId, "disconnected");
  }

  #markNeedsReauth(
    connectionId: string,
    reason: string,
    guard?: { generation: number; ownerId: string }
  ): void {
    const now = Date.now();
    let changed = 0;
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const info = guard
        ? this.#db
            .prepare(
              `UPDATE core_connection
               SET status = 'needs_reauth', status_reason = ?,
                   access_token_enc = NULL, access_expires_at = NULL,
                   refresh_token_enc = NULL, refresh_state = 'idle',
                   refresh_owner = NULL, refresh_lease_until = NULL,
                   refresh_started_at = NULL, updated_at = ?
               WHERE id = ? AND generation = ? AND refresh_owner = ?`
            )
            .run(reason, now, connectionId, guard.generation, guard.ownerId)
        : this.#db
            .prepare(
              `UPDATE core_connection
               SET status = 'needs_reauth', status_reason = ?,
                   access_token_enc = NULL, access_expires_at = NULL,
                   refresh_token_enc = NULL, refresh_state = 'idle',
                   refresh_owner = NULL, refresh_lease_until = NULL,
                   refresh_started_at = NULL, updated_at = ?
               WHERE id = ?`
            )
            .run(reason, now, connectionId);
      changed = Number(info.changes);
      this.#db.exec("COMMIT");
    } catch (err) {
      this.#db.exec("ROLLBACK");
      throw err;
    }
    if (changed > 0) {
      this.#onAuthRequired?.(connectionId, reason);
    }
  }

  async #waitForReadersDrain(connectionId: string, maxMs = 3000): Promise<void> {
    const deadline = Date.now() + maxMs;
    while ((this.#activeReaders.get(connectionId) ?? 0) > 0 && Date.now() < deadline) {
      await sleep(50);
    }
  }

  async #refreshSingleFlight(
    connectionId: string,
    failedGeneration?: number
  ): Promise<TokenLease> {
    // Brief drain so active API calls finish before rotating and killing the old access token.
    await this.#waitForReadersDrain(connectionId, 2000);

    for (let spin = 0; spin < 100; spin++) {
      const now = Date.now();
      let claimed: {
        row: ConnectionRow;
        refreshToken: string;
        startedAt: number;
        generation: number;
      } | null = null;
      let readyLease: TokenLease | null = null;
      let waitMs = 0;

      this.#db.exec("BEGIN IMMEDIATE");
      try {
        const row = this.getConnection(connectionId);
        if (!row) {
          this.#db.exec("COMMIT");
          throw new AuthRequiredError("connection_not_found");
        }
        if (row.status === "needs_reauth") {
          this.#db.exec("COMMIT");
          throw new AuthRequiredError(row.status_reason ?? "needs_reauth");
        }

        // Another caller or process already rotated past failedGeneration.
        const freshEnough =
          row.access_token_enc &&
          row.access_expires_at &&
          row.access_expires_at - now > FAST_PATH_BUFFER_MS &&
          (failedGeneration === undefined || row.generation > failedGeneration);

        if (freshEnough && row.access_token_enc) {
          const token = decryptSecret(row.access_token_enc, this.#encKey, row.id);
          readyLease = {
            accessToken: new Secret(token),
            generation: row.generation,
            mode: row.mode,
            issuer: row.issuer,
            scopes: row.scopes,
          };
          this.#db.exec("COMMIT");
        } else if (
          row.refresh_state === "in_flight" &&
          row.refresh_owner &&
          row.refresh_owner !== this.#ownerId &&
          row.refresh_lease_until &&
          row.refresh_lease_until > now
        ) {
          this.#db.exec("COMMIT");
          waitMs = 150;
        } else {
          if (!row.refresh_token_enc) {
            this.#db.exec("COMMIT");
            this.#markNeedsReauth(connectionId, "missing_refresh_token");
            throw new AuthRequiredError("missing_refresh_token");
          }
          const startedAt = row.refresh_started_at ?? now;
          this.#db
            .prepare(
              `UPDATE core_connection
               SET refresh_state = 'in_flight',
                   refresh_owner = ?,
                   refresh_lease_until = ?,
                   refresh_started_at = ?,
                   updated_at = ?
               WHERE id = ?`
            )
            .run(this.#ownerId, now + LEASE_MS, startedAt, now, connectionId);
          this.#db.exec("COMMIT");

          claimed = {
            row,
            refreshToken: decryptSecret(row.refresh_token_enc, this.#encKey, row.id),
            startedAt,
            generation: row.generation,
          };
        }
      } catch (err) {
        try {
          this.#db.exec("ROLLBACK");
        } catch {
          // ignore if already committed
        }
        throw err;
      }

      if (readyLease) return readyLease;
      if (waitMs > 0) {
        await sleep(waitMs);
        continue;
      }
      if (!claimed) continue;

      return await this.#executeRefreshLoop(claimed);
    }

    throw new TokenRefreshUnavailableError("Timed out waiting for token refresh lease");
  }

  async #executeRefreshLoop(claimed: {
    row: ConnectionRow;
    refreshToken: string;
    startedAt: number;
    generation: number;
  }): Promise<TokenLease> {
    const { row, refreshToken, startedAt, generation } = claimed;
    const fetcher = row.mode === "demo" && this.#demoFetch ? this.#demoFetch : this.#liveFetch;
    const tokenUrl = `${row.issuer.replace(/\/$/, "")}/api/boat/oauth2/token`;

    let attempt = 0;
    while (true) {
      attempt++;
      const elapsed = Date.now() - startedAt;
      if (attempt > 1 && elapsed >= RETRY_WINDOW_MS) {
        throw new TokenRefreshUnavailableError(
          "Refresh window elapsed after transient failures; retry shortly"
        );
      }

      const body = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: row.mode === "demo" ? "demo_client" : this.#clientId,
      });
      if (row.mode === "live" && this.#clientSecret) {
        body.set("client_secret", this.#clientSecret);
      }

      try {
        const res = await fetcher(tokenUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body,
          signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
        });

        const text = await res.text();
        let json: Record<string, unknown> = {};
        try {
          json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
        } catch {
          json = {};
        }

        if (res.ok && typeof json.access_token === "string") {
          const parsed = json as unknown as TokenEndpointResult;
          const nextGen = generation + 1;
          const now = Date.now();
          const newAccessEnc = encryptSecret(parsed.access_token, this.#encKey, row.id);
          const newRefreshEnc = encryptSecret(
            parsed.refresh_token ?? refreshToken,
            this.#encKey,
            row.id
          );
          const nextScopes = typeof parsed.scope === "string" && parsed.scope.trim()
            ? parsed.scope.trim()
            : row.scopes;
          const expiresAt = now + Math.max(30, Number(parsed.expires_in ?? 3600)) * 1000;

          this.#db.exec("BEGIN IMMEDIATE");
          try {
            const info = this.#db
              .prepare(
                `UPDATE core_connection
                 SET access_token_enc = ?, access_expires_at = ?,
                     refresh_token_enc = ?, scopes = ?,
                     generation = ?, refresh_state = 'idle',
                     refresh_started_at = NULL, refresh_owner = NULL,
                     refresh_lease_until = NULL, status = 'active',
                     status_reason = NULL, updated_at = ?
                 WHERE id = ? AND generation = ? AND refresh_owner = ?`
              )
              .run(
                newAccessEnc,
                expiresAt,
                newRefreshEnc,
                nextScopes,
                nextGen,
                now,
                row.id,
                generation,
                this.#ownerId
              );
            this.#db.exec("COMMIT");
            if (Number(info.changes) === 0) {
              throw new TokenRefreshUnavailableError("Refresh ownership lost during commit");
            }
          } catch (err) {
            try {
              this.#db.exec("ROLLBACK");
            } catch {
              // ignore
            }
            throw err;
          }

          this.#onTokenRotated?.(row.id, nextGen);
          return {
            accessToken: new Secret(parsed.access_token),
            generation: nextGen,
            mode: row.mode,
            issuer: row.issuer,
            scopes: nextScopes,
          };
        }

        const errCode = typeof json.error === "string" ? json.error : `http_${res.status}`;
        if (errCode === "invalid_grant") {
          this.#markNeedsReauth(row.id, errCode, { generation, ownerId: this.#ownerId });
          throw new AuthRequiredError(errCode);
        }
        if (res.status >= 400 && res.status < 500) {
          throw new TokenRefreshUnavailableError(
            `Token endpoint rejected refresh (${errCode}, HTTP ${res.status})`
          );
        }

        // 5xx -> retry sequentially within the 55s safe window
        if (Date.now() - startedAt + 1500 >= RETRY_WINDOW_MS) {
          throw new TokenRefreshUnavailableError(`Token endpoint returned ${res.status}`);
        }
        await sleep(Math.min(4000, 500 * attempt));
      } catch (err) {
        if (err instanceof AuthRequiredError || err instanceof TokenRefreshUnavailableError) {
          throw err;
        }
        // Network error / timeout -> safe to resend identical refresh token sequentially inside 1m window
        if (Date.now() - startedAt + 1500 >= RETRY_WINDOW_MS) {
          throw new TokenRefreshUnavailableError("Network timeout refreshing Boat token");
        }
        await sleep(Math.min(4000, 500 * attempt));
      }
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
