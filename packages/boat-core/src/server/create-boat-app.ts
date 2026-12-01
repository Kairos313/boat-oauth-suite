import type { DatabaseSync } from "node:sqlite";
import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import {
  type BoatOrg,
  type BoatScope,
  computeCapabilities,
  parseScopeString,
  SCOPE_CATALOG,
  scrubSecrets,
  type SessionInfo,
} from "../index.ts";
import { BoatSimulator } from "../sim/simulator.ts";
import { BoatApiError, BoatClient } from "./boat-client.ts";
import {
  decryptSecret,
  deriveEncryptionKey,
  encryptSecret,
  generatePkcePair,
  randomBase64Url,
  sha256Buffer,
} from "./crypto.ts";
import { openAppDatabase, runMigrations, type Migration } from "./db.ts";
import { SandboxEventHub } from "./event-hub.ts";
import { AuthRequiredError, TokenManager, type ConnectionRow } from "./token-manager.ts";

export interface CreateBoatAppConfig {
  /** Must not contain "boat" (Boat OAuth rule) */
  appName: string;
  /** Short slug for cookie names, e.g. "backseat" | "rewind" | "multiverse" */
  appSlug: string;
  requestedScopes: BoatScope[];
  dbPath: string;
  migrationsNamespace: string;
  migrations?: Migration[];
  boatOrigin?: string;
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
  allowedOrigins?: string[];
  allowDemo?: boolean;
  encKeyHex?: string;
  liveFetch?: typeof fetch;
}

export interface SessionRecord {
  sessionIdHash: Buffer;
  connectionId: string | null;
  orgId: string | null;
  expiresAt: number;
}

export interface BoatAppContext {
  app: Hono;
  db: DatabaseSync;
  tokenManager: TokenManager;
  hub: SandboxEventHub;
  simulator: BoatSimulator;
  config: CreateBoatAppConfig;
  getSession: (c: Context) => { session: SessionRecord; connection: ConnectionRow } | null;
  getBoatClient: (c: Context) => {
    client: BoatClient;
    connection: ConnectionRow;
    orgId: string | null;
    grantedScopes: BoatScope[];
  } | null;
  getBoatClientByConnection: (connectionId: string, orgId: string | null) => BoatClient;
}

const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const OAUTH_TX_TTL_MS = 10 * 60 * 1000;

export function createBoatApp(config: CreateBoatAppConfig): BoatAppContext {
  const boatOrigin = (config.boatOrigin ?? process.env.BOAT_ORIGIN ?? "https://boat.dev").replace(/\/$/, "");
  const isProd = process.env.NODE_ENV === "production";
  const allowDemo =
    config.allowDemo ??
    (isProd ? process.env.BOAT_ALLOW_DEMO === "1" : process.env.BOAT_ALLOW_DEMO !== "0");
  const sidCookieName = isProd ? `__Host-${config.appSlug}_sid` : `${config.appSlug}_sid`;
  const txCookieName = isProd ? `__Host-${config.appSlug}_oauth_tx` : `${config.appSlug}_oauth_tx`;

  const db = openAppDatabase(config.dbPath);
  if (config.migrations && config.migrations.length > 0) {
    runMigrations(db, config.migrationsNamespace, config.migrations);
  }

  const encKey = deriveEncryptionKey(
    config.encKeyHex ?? process.env.BOAT_TOKEN_ENC_KEY,
    config.appSlug
  );
  const simulator = new BoatSimulator();
  const demoFetch = simulator.createFetch();
  const liveFetch = config.liveFetch ?? fetch;

  let hubRef: SandboxEventHub | null = null;
  const tokenManager = new TokenManager({
    db,
    encKey,
    clientId: config.clientId ?? "",
    clientSecret: config.clientSecret,
    liveFetch,
    demoFetch,
    onAuthRequired: (connId, reason) => hubRef?.notifyAuthRequired(connId, reason),
    onTokenRotated: (connId) => hubRef?.notifyTokenRotated(connId),
  });

  const getBoatClientByConnection = (connectionId: string, orgId: string | null): BoatClient =>
    new BoatClient({
      connectionId,
      tokenManager,
      orgId,
      liveFetch,
      demoFetch,
    });

  const hub = new SandboxEventHub(getBoatClientByConnection);
  hubRef = hub;

  const app = new Hono();

  // Security headers + CSRF Origin check on mutating requests
  const allowedOriginSet = new Set<string>(config.allowedOrigins ?? []);
  try {
    allowedOriginSet.add(new URL(config.redirectUri).origin);
  } catch {
    // ignore
  }

  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "SAMEORIGIN");

    const method = c.req.method.toUpperCase();
    const pathname = new URL(c.req.url).pathname;
    if (
      method !== "GET" &&
      method !== "HEAD" &&
      method !== "OPTIONS" &&
      !pathname.startsWith("/auth/demo/")
    ) {
      const origin = c.req.header("Origin");
      if (origin && allowedOriginSet.size > 0 && !allowedOriginSet.has(origin)) {
        const hostOrigin = new URL(c.req.url).origin;
        if (origin !== hostOrigin) {
          return c.json({ ok: false, code: "csrf_origin_mismatch", message: "Origin not allowed" }, 403);
        }
      }
    }

    await next();
  });

  app.onError((err, c) => {
    if (err instanceof AuthRequiredError) {
      return c.json({ ok: false, code: err.code, reason: err.reason, message: err.message }, 401);
    }
    if (err instanceof BoatApiError) {
      return c.json(
        {
          ok: false,
          code: err.code,
          message: scrubSecrets(err.message),
          details: err.details,
          retryAfterMs: err.retryAfterMs,
        },
        err.status as 400
      );
    }
    const safeMsg = scrubSecrets(err instanceof Error ? err.message : "Internal server error");
    return c.json({ ok: false, code: "internal_error", message: safeMsg }, 500);
  });

  const getSession = (c: Context): { session: SessionRecord; connection: ConnectionRow } | null => {
    const rawSid = getCookie(c, sidCookieName);
    if (!rawSid) return null;
    const hash = sha256Buffer(rawSid);
    const row = db
      .prepare(
        "SELECT id_hash, connection_id, org_id, expires_at FROM core_session WHERE id_hash = ?"
      )
      .get(hash) as
      | { id_hash: Uint8Array; connection_id: string | null; org_id: string | null; expires_at: number }
      | undefined;
    if (!row || row.expires_at < Date.now() || !row.connection_id) return null;
    const conn = tokenManager.getConnection(row.connection_id);
    if (!conn) return null;
    return {
      session: {
        sessionIdHash: Buffer.from(row.id_hash),
        connectionId: row.connection_id,
        orgId: row.org_id,
        expiresAt: row.expires_at,
      },
      connection: conn,
    };
  };

  const getBoatClient = (c: Context) => {
    const found = getSession(c);
    if (!found) return null;
    const grantedScopes = parseScopeString(found.connection.scopes);
    return {
      client: getBoatClientByConnection(found.connection.id, found.session.orgId),
      connection: found.connection,
      orgId: found.session.orgId,
      grantedScopes,
    };
  };

  const createSessionCookie = (c: Context, connectionId: string, orgId: string | null) => {
    // Rotate session id on login
    const existingSid = getCookie(c, sidCookieName);
    if (existingSid) {
      db.prepare("DELETE FROM core_session WHERE id_hash = ?").run(sha256Buffer(existingSid));
    }
    const newSid = randomBase64Url(32);
    const now = Date.now();
    db.prepare(
      "INSERT INTO core_session (id_hash, connection_id, org_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)"
    ).run(sha256Buffer(newSid), connectionId, orgId, now, now + SESSION_TTL_MS);

    setCookie(c, sidCookieName, newSid, {
      httpOnly: true,
      sameSite: "Lax",
      secure: isProd,
      path: "/",
      maxAge: Math.floor(SESSION_TTL_MS / 1000),
    });
  };

  // --- OAuth Start ---
  app.get("/auth/boat/start", (c) => {
    const modeParam = c.req.query("mode") === "demo" ? "demo" : "live";
    if (modeParam === "demo" && !allowDemo) {
      return c.json({ ok: false, code: "demo_disabled", message: "Demo mode is disabled" }, 403);
    }
    if (modeParam === "live" && !config.clientId) {
      if (allowDemo) {
        return c.redirect("/auth/boat/start?mode=demo");
      }
      return c.json(
        {
          ok: false,
          code: "oauth_not_configured",
          message: `${config.appSlug.toUpperCase()}_BOAT_CLIENT_ID is not configured`,
        },
        503
      );
    }

    const pkce = generatePkcePair();
    const state = randomBase64Url(32);
    const txCookieVal = randomBase64Url(32);
    const stateHash = sha256Buffer(state);
    const issuer = modeParam === "demo" ? simulator.issuer : boatOrigin;
    const returnTo = sanitizeReturnTo(c.req.query("returnTo"));

    db.prepare("DELETE FROM core_oauth_tx WHERE expires_at < ?").run(Date.now());
    db.prepare(
      `INSERT INTO core_oauth_tx (state_hash, code_verifier_enc, tx_cookie_hash, issuer, mode, return_to, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      stateHash,
      encryptSecret(pkce.verifier, encKey, stateHash.toString("hex")),
      sha256Buffer(txCookieVal),
      issuer,
      modeParam,
      returnTo,
      Date.now() + OAUTH_TX_TTL_MS
    );

    setCookie(c, txCookieName, txCookieVal, {
      httpOnly: true,
      sameSite: "Lax",
      secure: isProd,
      path: "/",
      maxAge: Math.floor(OAUTH_TX_TTL_MS / 1000),
    });

    const scopeParam = config.requestedScopes.join(" ");
    if (modeParam === "demo") {
      const demoQs = new URLSearchParams({
        state,
        code_challenge: pkce.challenge,
        redirect_uri: config.redirectUri,
        scope: scopeParam,
      });
      return c.redirect(`/auth/demo/authorize?${demoQs.toString()}`);
    }

    const authUrl = new URL(`${boatOrigin}/api/boat/oauth2/authorize`);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", config.clientId!);
    authUrl.searchParams.set("redirect_uri", config.redirectUri);
    authUrl.searchParams.set("scope", scopeParam);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", pkce.challenge);
    authUrl.searchParams.set("code_challenge_method", pkce.method);
    return c.redirect(authUrl.toString());
  });

  // --- Interactive Simulated Boat Consent Screen (exercising real PKCE + scope unticking!) ---
  app.get("/auth/demo/authorize", (c) => {
    if (!allowDemo) return c.text("Demo disabled", 403);
    const state = c.req.query("state") ?? "";
    const codeChallenge = c.req.query("code_challenge") ?? "";
    const redirectUri = c.req.query("redirect_uri") ?? config.redirectUri;
    const requested = parseScopeString(c.req.query("scope"));
    const orgs = simulator.listDemoOrgs();
    const sandboxes = simulator.listDemoSandboxesForConsent();

    const scopeHtml = requested
      .map((s) => {
        const meta = SCOPE_CATALOG[s];
        const badges: string[] = [];
        if (meta.canSpend) badges.push('<span class="badge spend">may spend credits</span>');
        if (meta.readsSecrets) badges.push('<span class="badge secret">reads secrets</span>');
        return `<label class="row">
          <input type="checkbox" name="scopes" value="${escapeHtml(s)}" checked />
          <div>
            <div class="title"><code>${escapeHtml(s)}</code> ${badges.join(" ")}</div>
            <div class="desc">${escapeHtml(meta.description)}</div>
          </div>
        </label>`;
      })
      .join("");

    const orgHtml = orgs
      .map(
        (o) => `<label class="row compact">
          <input type="checkbox" name="orgs" value="${escapeHtml(o.id)}" ${o.isPersonal ? "checked" : ""} />
          <span>${escapeHtml(o.name)} <code class="muted">${escapeHtml(o.id)}</code></span>
        </label>`
      )
      .join("");

    const sbHtml = sandboxes
      .map(
        (sb) => `<label class="row compact">
          <input type="checkbox" name="sandboxes" value="${escapeHtml(sb.id)}" />
          <span>${escapeHtml(sb.name)} <code class="muted">${escapeHtml(sb.id)} (${escapeHtml(sb.type)})</code></span>
        </label>`
      )
      .join("");

    c.header("Content-Security-Policy", "default-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:");
    return c.html(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize ${escapeHtml(config.appName)} — Boat OAuth Simulator</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%23090b10'/%3E%3Cpath d='M7 20l9-12 9 12H7z' fill='%2338bdf8'/%3E%3C/svg%3E" />
  <style>
    body { margin: 0; font-family: ui-sans-serif, system-ui, sans-serif; background: #090b10; color: #e5e7eb; display: grid; place-items: center; min-height: 100vh; padding: 24px; }
    .card { width: 100%; max-width: 560px; background: #111520; border: 1px solid #262e42; border-radius: 16px; padding: 28px; box-shadow: 0 24px 64px rgba(0,0,0,0.6); }
    .pill { display: inline-block; font-size: 11px; letter-spacing: .06em; text-transform: uppercase; background: #1e293b; color: #38bdf8; border: 1px solid #334155; padding: 3px 9px; border-radius: 999px; margin-bottom: 12px; }
    h1 { margin: 0 0 6px; font-size: 20px; }
    .sub { color: #94a3b8; font-size: 13px; margin: 0 0 18px; }
    h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: #94a3b8; margin: 18px 0 8px; }
    .list { display: flex; flex-direction: column; gap: 8px; }
    .row { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid #1f2738; border-radius: 10px; background: #0c1018; cursor: pointer; }
    .row.compact { align-items: center; padding: 8px 12px; }
    .title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .desc { font-size: 12px; color: #94a3b8; margin-top: 2px; }
    .badge { font-size: 10px; padding: 1px 6px; border-radius: 999px; font-weight: 600; }
    .badge.spend { background: rgba(245,158,11,.16); color: #fbbf24; border: 1px solid rgba(245,158,11,.35); }
    .badge.secret { background: rgba(244,63,94,.16); color: #fda4af; border: 1px solid rgba(244,63,94,.35); }
    .muted { color: #64748b; font-size: 11px; }
    .actions { display: flex; gap: 10px; margin-top: 22px; }
    button { flex: 1; border: 0; border-radius: 10px; padding: 11px 16px; font-weight: 600; font-size: 14px; cursor: pointer; }
    .allow { background: #3b82f6; color: white; }
    .allow:hover { background: #2563eb; }
    .cancel { background: #1e2536; color: #cbd5e1; }
  </style>
</head>
<body>
  <form class="card" method="POST" action="/auth/demo/approve">
    <span class="pill">Interactive Boat OAuth 2 + PKCE Simulator</span>
    <h1>Authorize <strong>${escapeHtml(config.appName)}</strong></h1>
    <p class="sub">Untick any scope below to test least-privilege degradation live (e.g. untick spending scopes for \$0 mode).</p>
    <input type="hidden" name="state" value="${escapeHtml(state)}" />
    <input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}" />
    <input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}" />

    <h2>1. Permissions (Scopes)</h2>
    <div class="list">${scopeHtml}</div>

    <h2>2. Organizations</h2>
    <div class="list">${orgHtml}</div>

    <h2>3. Optional: Restrict to specific sandboxes</h2>
    <div class="list">${sbHtml}</div>

    <div class="actions">
      <button type="submit" name="decision" value="cancel" class="cancel">Cancel</button>
      <button type="submit" name="decision" value="allow" class="allow">Allow ${escapeHtml(config.appName)}</button>
    </div>
  </form>
</body>
</html>`);
  });

  app.post("/auth/demo/approve", async (c) => {
    if (!allowDemo) return c.text("Demo disabled", 403);
    const body = await c.req.parseBody({ all: true });
    const state = String(body.state ?? "");
    const codeChallenge = String(body.code_challenge ?? "");
    const decision = String(body.decision ?? "cancel");

    const callbackUrl = new URL(config.redirectUri);
    callbackUrl.searchParams.set("state", state);
    callbackUrl.searchParams.set("iss", simulator.issuer);

    if (decision !== "allow") {
      callbackUrl.searchParams.set("error", "access_denied");
      return c.redirect(callbackUrl.pathname + callbackUrl.search);
    }

    const toArray = (v: unknown): string[] =>
      Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : [];

    const scopes = toArray(body.scopes);
    const orgs = toArray(body.orgs);
    const sandboxes = toArray(body.sandboxes);

    const code = simulator.issueAuthCode({
      codeChallenge,
      redirectUri: config.redirectUri,
      scopes: scopes.length > 0 ? scopes : ["account.read"],
      allowedOrgs: orgs.length > 0 ? orgs : ["personal"],
      allowedSandboxIds: sandboxes.length > 0 ? sandboxes : null,
    });

    callbackUrl.searchParams.set("code", code);
    return c.redirect(callbackUrl.pathname + callbackUrl.search);
  });

  // --- OAuth Callback ---
  app.get("/auth/boat/callback", async (c) => {
    const state = c.req.query("state");
    const code = c.req.query("code");
    const error = c.req.query("error");
    const iss = c.req.query("iss");

    const txCookieVal = getCookie(c, txCookieName);
    deleteCookie(c, txCookieName, { path: "/", secure: isProd });

    if (!state || !txCookieVal) {
      return c.redirect("/?auth_error=invalid_state");
    }

    const stateHash = sha256Buffer(state);
    // Atomically consume tx row so replayed callbacks never re-exchange the auth code!
    const tx = db
      .prepare(
        `DELETE FROM core_oauth_tx
         WHERE state_hash = ?
         RETURNING code_verifier_enc, tx_cookie_hash, issuer, mode, return_to, expires_at`
      )
      .get(stateHash) as
      | {
          code_verifier_enc: Uint8Array;
          tx_cookie_hash: Uint8Array;
          issuer: string;
          mode: "live" | "demo";
          return_to: string | null;
          expires_at: number;
        }
      | undefined;

    if (!tx || tx.expires_at < Date.now()) {
      return c.redirect("/?auth_error=expired_state");
    }

    if (!Buffer.from(tx.tx_cookie_hash).equals(sha256Buffer(txCookieVal))) {
      return c.redirect("/?auth_error=cookie_mismatch");
    }

    // Strict RFC 9207 issuer check on both success and error!
    const expectedIss = tx.issuer.replace(/\/$/, "");
    if (!iss || iss.replace(/\/$/, "") !== expectedIss) {
      return c.redirect("/?auth_error=issuer_mismatch");
    }

    if (error || !code) {
      return c.redirect(`/?auth_error=${encodeURIComponent(error ?? "access_denied")}`);
    }

    const codeVerifier = decryptSecret(tx.code_verifier_enc, encKey, stateHash.toString("hex"));
    const fetcher = tx.mode === "demo" ? demoFetch : liveFetch;
    const tokenUrl = `${expectedIss}/api/boat/oauth2/token`;

    const tokenBody = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.redirectUri,
      code_verifier: codeVerifier,
      client_id: tx.mode === "demo" ? "demo_client" : config.clientId ?? "",
    });
    if (tx.mode === "live" && config.clientSecret) {
      tokenBody.set("client_secret", config.clientSecret);
    }

    const tokenRes = await fetcher(tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: tokenBody,
      signal: AbortSignal.timeout(15_000),
    });

    const tokenText = await tokenRes.text();
    let tokenJson: Record<string, unknown> = {};
    try {
      tokenJson = tokenText ? (JSON.parse(tokenText) as Record<string, unknown>) : {};
    } catch {
      tokenJson = {};
    }

    if (!tokenRes.ok || typeof tokenJson.access_token !== "string") {
      return c.redirect(
        `/?auth_error=${encodeURIComponent(String(tokenJson.error ?? "token_exchange_failed"))}`
      );
    }

    const grantedScopeStr =
      typeof tokenJson.scope === "string" && tokenJson.scope.trim()
        ? tokenJson.scope.trim()
        : config.requestedScopes.join(" ");

    // Fetch /me + /orgs with the new token to identify the user and default org
    let userId = `boat_${randomBase64Url(8)}`;
    let userName: string | null = null;
    let userEmail: string | null = null;
    let defaultOrgId: string | null = "personal";

    const tempHeaders = {
      Authorization: `Bearer ${tokenJson.access_token}`,
      Accept: "application/json",
    };

    try {
      const meRes = await fetcher(`${expectedIss}/api/v1/me`, {
        headers: tempHeaders,
        signal: AbortSignal.timeout(15_000),
      });
      if (meRes.ok) {
        const meJson = (await meRes.json()) as Record<string, unknown>;
        const u = (meJson.user as Record<string, unknown> | undefined) ?? meJson;
        if (u.id || u.userId) userId = String(u.id ?? u.userId);
        const rawName = u.displayName ?? u.name ?? u.login;
        if (typeof rawName === "string" && rawName.trim()) userName = rawName.trim();
        if (typeof u.email === "string") userEmail = u.email;
      }
    } catch {
      // account.read may have been unticked — keep fallback id
    }

    try {
      const orgsRes = await fetcher(`${expectedIss}/api/v1/orgs`, {
        headers: tempHeaders,
        signal: AbortSignal.timeout(15_000),
      });
      if (orgsRes.ok) {
        const orgsJson = (await orgsRes.json()) as {
          orgs?: Array<BoatOrg & { active?: boolean }>;
          organizations?: Array<BoatOrg & { active?: boolean }>;
        };
        const list = orgsJson.orgs ?? orgsJson.organizations ?? [];
        const preferred = list.find((o) => o.active || o.isDefault) ?? list[0];
        if (preferred) defaultOrgId = preferred.id;
      }
    } catch {
      // keep personal default
    }

    const conn = tokenManager.upsertConnection({
      boatUserId: userId,
      boatUserName: userName,
      boatUserEmail: userEmail,
      mode: tx.mode,
      issuer: expectedIss,
      scopes: grantedScopeStr,
      accessToken: tokenJson.access_token,
      refreshToken: typeof tokenJson.refresh_token === "string" ? tokenJson.refresh_token : null,
      expiresInSeconds: Number(tokenJson.expires_in ?? 3600),
    });

    createSessionCookie(c, conn.id, defaultOrgId);
    return c.redirect(sanitizeReturnTo(tx.return_to ?? "/"));
  });

  app.post("/auth/logout", async (c) => {
    const found = getSession(c);
    const rawSid = getCookie(c, sidCookieName);
    if (rawSid) {
      db.prepare("DELETE FROM core_session WHERE id_hash = ?").run(sha256Buffer(rawSid));
    }
    deleteCookie(c, sidCookieName, { path: "/", secure: isProd });
    if (found) {
      await tokenManager.revokeConnection(found.connection.id);
    }
    return c.json({ ok: true });
  });

  // --- Core Session & Boat Discovery APIs ---
  app.get("/api/session", async (c) => {
    const found = getSession(c);
    if (!found) {
      const info: SessionInfo = {
        authenticated: false,
        appName: config.appName,
        mode: null,
        connectionStatus: null,
        user: null,
        orgs: [],
        activeOrgId: null,
        requestedScopes: config.requestedScopes,
        grantedScopes: [],
        missingScopes: config.requestedScopes,
        capabilities: computeCapabilities([]),
        allowDemo,
        liveOAuthConfigured: Boolean(config.clientId),
      };
      return c.json(info);
    }

    const grantedScopes = parseScopeString(found.connection.scopes);
    const grantedSet = new Set(grantedScopes);
    const missingScopes = config.requestedScopes.filter((s) => !grantedSet.has(s));
    const client = getBoatClientByConnection(found.connection.id, found.session.orgId);

    let orgs: BoatOrg[] = [];
    if (found.connection.status === "active") {
      try {
        orgs = await client.listOrgs();
      } catch {
        orgs = [];
      }
    }

    const info: SessionInfo = {
      authenticated: found.connection.status === "active",
      appName: config.appName,
      mode: found.connection.mode,
      connectionStatus: found.connection.status,
      statusReason: found.connection.status_reason,
      user: {
        id: found.connection.boat_user_id,
        name: found.connection.boat_user_name,
        email: found.connection.boat_user_email,
      },
      orgs,
      activeOrgId: found.session.orgId,
      requestedScopes: config.requestedScopes,
      grantedScopes,
      missingScopes,
      capabilities: computeCapabilities(grantedScopes),
      allowDemo,
      liveOAuthConfigured: Boolean(config.clientId),
    };
    return c.json(info);
  });

  app.post("/api/org", async (c) => {
    const found = getSession(c);
    if (!found) return c.json({ ok: false, code: "unauthorized" }, 401);
    const body = (await c.req.json()) as { orgId?: string };
    const orgId = typeof body.orgId === "string" && body.orgId.trim() ? body.orgId.trim() : "personal";
    db.prepare("UPDATE core_session SET org_id = ? WHERE id_hash = ?").run(
      orgId,
      found.session.sessionIdHash
    );
    return c.json({ ok: true, activeOrgId: orgId });
  });

  app.get("/api/limits", async (c) => {
    const ctx = getBoatClient(c);
    if (!ctx) return c.json({ ok: false, code: "unauthorized" }, 401);
    const limits = await ctx.client.getLimits();
    return c.json({ ok: true, limits });
  });

  app.get("/api/sandboxes", async (c) => {
    const ctx = getBoatClient(c);
    if (!ctx) return c.json({ ok: false, code: "unauthorized" }, 401);
    const { sandboxes } = await ctx.client.listSandboxes();
    // Strip desktopUrl/url/ip/sshEndpoint from generic list responses; desktop fetched on-demand only!
    const safe = sandboxes.map((s) => ({
      id: s.id,
      name: s.name,
      state: s.state,
      type: s.type,
      vcpu: s.vcpu,
      memoryGB: s.memoryGB,
      labels: s.labels,
      desktopAvailable: s.desktopAvailable,
      snapshotAvailable: s.snapshotAvailable,
      snapshotCompletedAt: s.snapshotCompletedAt,
      createdAt: s.createdAt,
      archiveAfter: s.archiveAfter,
      ttlSeconds: s.ttlSeconds,
      holdsCreatorLogins: s.holdsCreatorLogins,
    }));
    return c.json({ ok: true, sandboxes: safe });
  });

  app.get("/api/provider-models", async (c) => {
    const ctx = getBoatClient(c);
    if (!ctx) return c.json({ ok: false, code: "unauthorized" }, 401);
    const catalog = await ctx.client.getProviderModels();
    return c.json({ ok: true, catalog });
  });

  app.get("/api/health", (c) => c.json({ ok: true, app: config.appName }));

  return {
    app,
    db,
    tokenManager,
    hub,
    simulator,
    config,
    getSession,
    getBoatClient,
    getBoatClientByConnection,
  };
}

function sanitizeReturnTo(raw: string | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(raw)) return "/";
  try {
    const parsed = new URL(raw, "https://app.invalid");
    if (parsed.origin !== "https://app.invalid") return "/";
    if (parsed.pathname.startsWith("//")) return "/";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
