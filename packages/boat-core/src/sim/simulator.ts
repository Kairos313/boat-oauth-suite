import crypto from "node:crypto";
import {
  type BoatEvent,
  type BoatOrg,
  type BoatSandbox,
  type BoatSavedSnapshot,
  type BoatSnapshotSummary,
  type BoatSnapshotTreeEntry,
  HARNESS_CATALOG,
  type BoatHarnessProvider,
  type SandboxSize,
} from "../index.ts";
import { CANARY_DESKTOP_TOKEN, CANARY_HOST_TOKEN } from "../testing/index.ts";

interface SimTokenRecord {
  accessToken: string;
  refreshToken: string;
  userId: string;
  scopes: Set<string>;
  allowedOrgs: Set<string>;
  allowedSandboxIds: Set<string> | null; // null = all sandboxes in allowed orgs
  createdAt: number;
  expiresAt: number;
  revoked: boolean;
}

interface SimAuthCode {
  code: string;
  codeChallenge: string;
  redirectUri: string;
  scopes: string[];
  allowedOrgs: string[];
  allowedSandboxIds: string[] | null;
  expiresAt: number;
  used: boolean;
}

interface SimSnapshotRecord {
  summary: BoatSnapshotSummary;
  files: Map<string, string>;
}

interface SimSandboxInternal {
  sandbox: BoatSandbox;
  orgId: string;
  files: Map<string, string>;
  events: BoatEvent[];
  snapshots: SimSnapshotRecord[];
  activeTurns: Map<string, { promptId: string; provider: string; startedAt: number; timer?: ReturnType<typeof setTimeout> }>;
  version: number;
  subscribers: Set<(frame: Record<string, unknown>) => void>;
}

const DEFAULT_PROJECT_FILES: Record<string, string> = {
  "package.json": JSON.stringify(
    {
      name: "demo-checkout-app",
      version: "1.0.0",
      scripts: { dev: "vite", test: "vitest run" },
    },
    null,
    2
  ),
  "src/index.ts": `export function calculateTotal(items: Array<{ price: number; qty: number }>) {\n  return items.reduce((sum, item) => sum + item.price * item.qty, 0);\n}\n`,
  "src/pricing.ts": `export const TAX_RATE = 0.08;\nexport function applyDiscount(subtotal: number, code?: string): number {\n  if (code === "BOAT20") return subtotal * 0.8;\n  return subtotal;\n}\n`,
  "src/ui/CheckoutCard.tsx": `export function CheckoutCard({ total }: { total: number }) {\n  return <div className="card">Total: \${total.toFixed(2)}</div>;\n}\n`,
  "tests/pricing.test.ts": `import { describe, expect, it } from "vitest";\nimport { applyDiscount } from "../src/pricing";\n\ndescribe("pricing", () => {\n  it("applies BOAT20", () => expect(applyDiscount(100, "BOAT20")).toBe(80));\n});\n`,
};

function randomSandboxId(): string {
  const alphabet = "23456789abcdefghjkmnpqrstuvwxyz";
  let out = "bx_";
  for (let i = 0; i < 8; i++) {
    out += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return out;
}

export class BoatSimulator {
  readonly issuer = "https://sim.boat.local";
  readonly #authCodes = new Map<string, SimAuthCode>();
  readonly #tokensByAccess = new Map<string, SimTokenRecord>();
  readonly #tokensByRefresh = new Map<string, SimTokenRecord>();
  readonly #retiredRefresh = new Map<string, { rotatedAt: number; record: SimTokenRecord }>();
  readonly #sandboxes = new Map<string, SimSandboxInternal>();
  readonly #snapshotsById = new Map<string, SimSnapshotRecord>();
  readonly #savedSnapshots = new Map<string, { meta: BoatSavedSnapshot; files: Map<string, string> }>();
  readonly #idempotency = new Map<string, { bodyHash: string; response: unknown }>();
  readonly #orgs: BoatOrg[] = [
    { id: "personal", name: "Personal", isPersonal: true, isDefault: true, role: "owner" },
    { id: "team_yc26demo", name: "Boat Builders (YC F26)", isPersonal: false, isDefault: false, role: "admin" },
  ];

  constructor() {
    this.#seedInitialSandboxes();
  }

  #seedInitialSandboxes(): void {
    const sb1 = this.#createInternalSandbox({
      id: "bx_demo42a7",
      name: "checkout-api-sandbox",
      orgId: "personal",
      type: "default",
      files: { ...DEFAULT_PROJECT_FILES },
    });
    // Add realistic initial agent turns + 2 snapshots so Rewind & Backseat have rich data on first load!
    const convId = "8f1c2b7a-3d4e-4f5a-9b0c-1d2e3f4a5b6c";
    const t0 = Date.now() - 180_000;
    this.#pushEvent(sb1, {
      id: "prompt_seed_1",
      type: "prompt",
      timestamp: t0,
      taskId: "prompt_seed_1",
      conversationId: convId,
      data: {
        prompt: "Audit src/pricing.ts for rounding issues and add currency formatting tests.",
        provider: "claude-code",
        model: "claude-sonnet-5",
        status: "finished",
      },
    });
    this.#pushEvent(sb1, {
      id: "resp_seed_1_tools",
      type: "response",
      timestamp: t0 + 8_000,
      taskId: "prompt_seed_1",
      conversationId: convId,
      data: {
        content: "Checking pricing calculations and existing unit tests.",
        model: "claude-sonnet-5",
        provider: "claude-code",
        tools: [
          {
            use: { id: "call_s1", type: "tool_use", name: "Read", input: { path: "src/pricing.ts" } },
            result: { type: "tool_result", tool_use_id: "call_s1", is_error: false, content: "Read 5 lines" },
          },
          {
            use: { id: "call_s2", type: "tool_use", name: "Edit", input: { path: "src/pricing.ts" } },
            result: { type: "tool_result", tool_use_id: "call_s2", is_error: false, content: "Updated rounding to integer cents" },
          },
          {
            use: { id: "call_s3", type: "tool_use", name: "Bash", input: { command: "npm test" } },
            result: { type: "tool_result", tool_use_id: "call_s3", is_error: false, content: "✓ 2 tests passed (42ms)" },
          },
        ],
      },
    });
    sb1.files.set(
      "src/pricing.ts",
      `export const TAX_RATE = 0.08;\nexport function roundCents(n: number): number {\n  return Math.round(n * 100) / 100;\n}\nexport function applyDiscount(subtotal: number, code?: string): number {\n  if (code === "BOAT20") return roundCents(subtotal * 0.8);\n  return roundCents(subtotal);\n}\n`
    );
    sb1.files.set(
      "src/format.ts",
      `export function formatUsd(amount: number): string {\n  return \`$\${amount.toFixed(2)}\`;\n}\n`
    );
    this.#takeAutoSnapshot(sb1, 2);

    this.#pushEvent(sb1, {
      id: "resp_seed_1_final",
      type: "response",
      timestamp: t0 + 18_000,
      taskId: "prompt_seed_1",
      conversationId: convId,
      data: {
        content: "Added `roundCents` in `src/pricing.ts` and `formatUsd` helper in `src/format.ts`. All tests pass.",
        model: "claude-sonnet-5",
        provider: "claude-code",
      },
    });

    // Seed a saved checkpoint on sb1
    const savedSnap = sb1.snapshots[sb1.snapshots.length - 1]!;
    this.#savedSnapshots.set("rw-demo42a7-turn1", {
      meta: {
        name: "rw-demo42a7-turn1",
        sandboxId: sb1.sandbox.id,
        snapshotId: savedSnap.summary.id,
        status: "ready",
        createdAt: new Date(t0 + 20_000).toISOString(),
        sizeBytes: savedSnap.summary.sizeBytes,
        fileCount: savedSnap.summary.fileCount,
      },
      files: new Map(savedSnap.files),
    });

    // Second sandbox in team org
    this.#createInternalSandbox({
      id: "bx_arena9k3",
      name: "landing-page-lab",
      orgId: "personal",
      type: "small",
      files: {
        ...DEFAULT_PROJECT_FILES,
        "README.md": "# Landing Page Lab\nReady for multi-harness arena runs.\n",
      },
    });

    this.#createInternalSandbox({
      id: "bx_team7m2p",
      name: "yc-demo-staging",
      orgId: "team_yc26demo",
      type: "default",
      files: {
        ...DEFAULT_PROJECT_FILES,
        "README.md": "# YC Demo Staging\nShared organization sandbox.\n",
      },
    });
  }

  #createInternalSandbox(params: {
    id?: string;
    name: string;
    orgId: string;
    type: SandboxSize;
    labels?: Record<string, string>;
    files: Record<string, string> | Map<string, string>;
  }): SimSandboxInternal {
    const id = params.id ?? randomSandboxId();
    const nowIso = new Date().toISOString();
    const fileMap = params.files instanceof Map ? new Map(params.files) : new Map(Object.entries(params.files));
    const vcpu = params.type === "small" ? 2 : params.type === "large" ? 8 : params.type === "xlarge" ? 16 : 4;
    const mem = params.type === "small" ? 4 : params.type === "large" ? 16 : params.type === "xlarge" ? 32 : 8;

    const internal: SimSandboxInternal = {
      sandbox: {
        id,
        name: params.name,
        state: "ready",
        type: params.type,
        vcpu,
        memoryGB: mem,
        labels: params.labels ?? {},
        desktopAvailable: true,
        desktopUrl: `https://desktop.sim.boat.local/stream.html?hostId=${id}&appId=desktop#token=${CANARY_DESKTOP_TOKEN}`,
        snapshotAvailable: true,
        snapshotCompletedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
        archiveAfter: new Date(Date.now() + 3600_000).toISOString(),
        ttlSeconds: 3600,
        url: `https://${id}.sim.boat.local`,
        ip: "203.0.113.42",
        sshEndpoint: "203.0.113.42:22042",
        createdById: "usr_demo_pilot",
        subdomain: `${id}-demo`,
      },
      orgId: params.orgId,
      files: fileMap,
      events: [],
      snapshots: [],
      activeTurns: new Map(),
      version: 1,
      subscribers: new Set(),
    };

    this.#takeAutoSnapshot(internal, 1);
    this.#sandboxes.set(id, internal);
    return internal;
  }

  #takeAutoSnapshot(sb: SimSandboxInternal, generation: number): SimSnapshotRecord {
    const snapshotId = crypto.randomUUID();
    let totalBytes = 0;
    for (const content of sb.files.values()) {
      totalBytes += Buffer.byteLength(content, "utf8");
    }
    const rec: SimSnapshotRecord = {
      summary: {
        id: snapshotId,
        sandboxId: sb.sandbox.id,
        status: "completed",
        kind: generation === 1 ? "base" : "incremental",
        generation,
        createdAt: new Date().toISOString(),
        sizeBytes: totalBytes,
        fileCount: sb.files.size,
      },
      files: new Map(sb.files),
    };
    sb.snapshots.push(rec);
    sb.sandbox.snapshotAvailable = true;
    sb.sandbox.snapshotCompletedAt = rec.summary.createdAt;
    this.#snapshotsById.set(snapshotId, rec);
    return rec;
  }

  #pushEvent(sb: SimSandboxInternal, ev: BoatEvent): void {
    const idx = sb.events.findIndex((e) => e.id === ev.id);
    if (idx >= 0) sb.events[idx] = ev;
    else sb.events.push(ev);
    sb.version += 1;
    for (const sub of sb.subscribers) {
      sub({ type: "event", event: ev });
    }
  }

  listDemoSandboxesForConsent(): Array<{ id: string; name: string; orgId: string; type: SandboxSize }> {
    return Array.from(this.#sandboxes.values()).map((s) => ({
      id: s.sandbox.id,
      name: s.sandbox.name,
      orgId: s.orgId,
      type: s.sandbox.type ?? "default",
    }));
  }

  listDemoOrgs(): BoatOrg[] {
    return this.#orgs;
  }

  issueAuthCode(params: {
    codeChallenge: string;
    redirectUri: string;
    scopes: string[];
    allowedOrgs: string[];
    allowedSandboxIds: string[] | null;
  }): string {
    const code = `simcode_${crypto.randomBytes(16).toString("hex")}`;
    this.#authCodes.set(code, {
      code,
      codeChallenge: params.codeChallenge,
      redirectUri: params.redirectUri,
      scopes: params.scopes,
      allowedOrgs: params.allowedOrgs.length > 0 ? params.allowedOrgs : ["personal"],
      allowedSandboxIds: params.allowedSandboxIds,
      expiresAt: Date.now() + 5 * 60_000,
      used: false,
    });
    return code;
  }

  createFetch(): typeof fetch {
    return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(urlStr);
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);

      // OAuth endpoints
      if (url.pathname === "/api/boat/oauth2/token" && method === "POST") {
        return this.#handleToken(init?.body);
      }
      if (url.pathname === "/api/boat/oauth2/revoke" && method === "POST") {
        return this.#handleRevoke(init?.body);
      }

      // Authenticated API v1 endpoints
      if (url.pathname.startsWith("/api/v1/")) {
        return this.#handleApiV1(url, method, headers, init?.body, init?.signal ?? undefined);
      }

      return jsonResponse(404, {
        ok: false,
        type: "sandbox.error",
        status: 404,
        code: "not_found",
        message: `Simulator route not found: ${method} ${url.pathname}`,
      });
    };
  }

  #handleToken(rawBody: BodyInit | null | undefined): Response {
    const params = new URLSearchParams(typeof rawBody === "string" ? rawBody : String(rawBody ?? ""));
    const grantType = params.get("grant_type");

    if (grantType === "authorization_code") {
      const code = params.get("code") ?? "";
      const verifier = params.get("code_verifier") ?? "";
      const redirectUri = params.get("redirect_uri") ?? "";
      const record = this.#authCodes.get(code);
      if (!record || record.used || record.expiresAt < Date.now()) {
        return jsonResponse(400, { error: "invalid_grant", error_description: "Code invalid or expired" });
      }
      if (record.redirectUri !== redirectUri) {
        return jsonResponse(400, { error: "invalid_grant", error_description: "redirect_uri mismatch" });
      }
      const computed = crypto.createHash("sha256").update(verifier, "ascii").digest("base64url");
      if (computed !== record.codeChallenge) {
        return jsonResponse(400, { error: "invalid_grant", error_description: "PKCE code_verifier mismatch" });
      }
      record.used = true;

      const accessToken = `boat_demo_${crypto.randomBytes(16).toString("hex")}`;
      const refreshToken = `boatrt_demo_${crypto.randomBytes(16).toString("hex")}`;
      const tok: SimTokenRecord = {
        accessToken,
        refreshToken,
        userId: "usr_demo_pilot",
        scopes: new Set(record.scopes),
        allowedOrgs: new Set(record.allowedOrgs),
        allowedSandboxIds: record.allowedSandboxIds ? new Set(record.allowedSandboxIds) : null,
        createdAt: Date.now(),
        expiresAt: Date.now() + 3600_000,
        revoked: false,
      };
      this.#tokensByAccess.set(accessToken, tok);
      this.#tokensByRefresh.set(refreshToken, tok);

      return jsonResponse(200, {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: refreshToken,
        scope: Array.from(tok.scopes).join(" "),
      });
    }

    if (grantType === "refresh_token") {
      const rt = params.get("refresh_token") ?? "";
      // Check 1-minute idempotent retry window for retired refresh token
      const retired = this.#retiredRefresh.get(rt);
      if (retired) {
        if (Date.now() - retired.rotatedAt <= 60_000 && !retired.record.revoked) {
          return jsonResponse(200, {
            access_token: retired.record.accessToken,
            token_type: "Bearer",
            expires_in: 3600,
            refresh_token: retired.record.refreshToken,
            scope: Array.from(retired.record.scopes).join(" "),
          });
        }
        // Reused old refresh token after 1 minute -> disconnect!
        retired.record.revoked = true;
        return jsonResponse(400, {
          error: "invalid_grant",
          error_description: "Refresh token reuse detected after 1 minute; connection revoked",
        });
      }

      const existing = this.#tokensByRefresh.get(rt);
      if (!existing || existing.revoked) {
        return jsonResponse(400, { error: "invalid_grant", error_description: "Invalid refresh token" });
      }

      // Immediately kill old access token and rotate refresh token
      this.#tokensByAccess.delete(existing.accessToken);
      this.#tokensByRefresh.delete(rt);

      const newAccess = `boat_demo_${crypto.randomBytes(16).toString("hex")}`;
      const newRefresh = `boatrt_demo_${crypto.randomBytes(16).toString("hex")}`;
      existing.accessToken = newAccess;
      existing.refreshToken = newRefresh;
      existing.expiresAt = Date.now() + 3600_000;

      this.#tokensByAccess.set(newAccess, existing);
      this.#tokensByRefresh.set(newRefresh, existing);
      this.#retiredRefresh.set(rt, { rotatedAt: Date.now(), record: existing });

      return jsonResponse(200, {
        access_token: newAccess,
        token_type: "Bearer",
        expires_in: 3600,
        refresh_token: newRefresh,
        scope: Array.from(existing.scopes).join(" "),
      });
    }

    return jsonResponse(400, { error: "unsupported_grant_type" });
  }

  #handleRevoke(rawBody: BodyInit | null | undefined): Response {
    const params = new URLSearchParams(typeof rawBody === "string" ? rawBody : String(rawBody ?? ""));
    const tok = params.get("token") ?? "";
    const rec = this.#tokensByRefresh.get(tok) ?? this.#tokensByAccess.get(tok);
    if (rec) {
      rec.revoked = true;
      this.#tokensByAccess.delete(rec.accessToken);
      this.#tokensByRefresh.delete(rec.refreshToken);
    }
    return jsonResponse(200, { ok: true });
  }

  #authenticate(headers: Headers): SimTokenRecord | Response {
    const auth = headers.get("Authorization") ?? "";
    const m = /^Bearer\s+(.+)$/.exec(auth);
    if (!m?.[1]) {
      return errorEnvelope(401, "unauthorized", "Missing bearer token");
    }
    const rec = this.#tokensByAccess.get(m[1]);
    if (!rec || rec.revoked || rec.expiresAt < Date.now()) {
      return errorEnvelope(401, "unauthorized", "Token expired or revoked");
    }
    return rec;
  }

  #requireScope(tok: SimTokenRecord, scope: string): Response | null {
    if (scope === "sandbox.delete-own" && tok.scopes.has("sandbox.delete")) return null;
    if (!tok.scopes.has(scope)) {
      return errorEnvelope(403, "api_key_action_forbidden", `Missing required scope: ${scope}`, {
        requiredScope: scope,
      });
    }
    return null;
  }

  #resolveOrg(tok: SimTokenRecord, url: URL, headers: Headers): string | Response {
    const requested = url.searchParams.get("org") ?? headers.get("X-Boat-Org");
    if (requested) {
      if (!tok.allowedOrgs.has(requested)) {
        return errorEnvelope(403, "api_key_sandbox_forbidden", `Organization ${requested} not granted`);
      }
      return requested;
    }
    if (tok.allowedOrgs.size === 1) {
      return Array.from(tok.allowedOrgs)[0]!;
    }
    if (tok.allowedOrgs.has("personal")) {
      return "personal";
    }
    return errorEnvelope(400, "org_required", "Multiple organizations granted; specify X-Boat-Org");
  }

  #canAccessSandbox(tok: SimTokenRecord, sb: SimSandboxInternal, activeOrg: string): boolean {
    if (tok.allowedSandboxIds && tok.allowedSandboxIds.size > 0) {
      return tok.allowedSandboxIds.has(sb.sandbox.id);
    }
    return sb.orgId === activeOrg && tok.allowedOrgs.has(sb.orgId);
  }

  #handleApiV1(
    url: URL,
    method: string,
    headers: Headers,
    rawBody: BodyInit | null | undefined,
    signal?: AbortSignal
  ): Response {
    const auth = this.#authenticate(headers);
    if (auth instanceof Response) return auth;
    const tok = auth;
    const subPath = url.pathname.slice("/api/v1".length);
    const body: Record<string, unknown> =
      typeof rawBody === "string" && rawBody.trim() ? (JSON.parse(rawBody) as Record<string, unknown>) : {};

    // Account routes
    if (subPath === "/me" && method === "GET") {
      const denied = this.#requireScope(tok, "account.read");
      if (denied) return denied;
      return jsonResponse(200, {
        ok: true,
        type: "account.me",
        user: {
          id: tok.userId,
          name: "Demo Captain",
          email: "captain@demo.boat.local",
          plan: "$100/month (Simulator)",
        },
      });
    }

    if (subPath === "/orgs" && method === "GET") {
      return jsonResponse(200, {
        ok: true,
        type: "orgs.list",
        orgs: this.#orgs.filter((o) => tok.allowedOrgs.has(o.id)),
      });
    }

    if (subPath === "/provider-models" && method === "GET") {
      return jsonResponse(200, {
        ok: true,
        type: "provider.models",
        providers: Object.values(HARNESS_CATALOG).map((h) => ({
          id: h.id,
          label: h.label,
          configured: true,
          models: [{ id: h.defaultModel, reasoningEfforts: ["low", "medium", "high"] }],
        })),
      });
    }

    const org = this.#resolveOrg(tok, url, headers);
    if (org instanceof Response) return org;

    if (subPath === "/limits" && method === "GET") {
      const activeCount = Array.from(this.#sandboxes.values()).filter(
        (s) => s.orgId === org && s.sandbox.state !== "archived"
      ).length;
      return jsonResponse(200, {
        ok: true,
        type: "account.limits",
        limits: {
          canStart: true,
          activeSandboxes: activeCount,
          maxActiveSandboxes: 300,
          isTrial: false,
          nextStartDollars: 0,
          starts: {
            minute: { limit: 30, remaining: 28, used: 2 },
            hour: { limit: 210, remaining: 204, used: 6 },
            day: { limit: 840, remaining: 830, used: 10 },
          },
        },
      });
    }

    // List / Create Sandboxes
    if (subPath === "/sandboxes" && method === "GET") {
      const denied = this.#requireScope(tok, "sandbox.read");
      if (denied) return denied;
      const labelFilter = url.searchParams.get("label");
      let list = Array.from(this.#sandboxes.values())
        .filter((s) => this.#canAccessSandbox(tok, s, org))
        .map((s) => s.sandbox);

      if (labelFilter && labelFilter.includes("=")) {
        const [k, v] = labelFilter.split("=");
        list = list.filter((s) => k && s.labels?.[k] === v);
      }
      return jsonResponse(200, {
        ok: true,
        type: "sandbox.list",
        sandboxes: list,
        pageInfo: { nextCursor: null, hasMore: false, limit: 100 },
      });
    }

    if (subPath === "/sandboxes" && method === "POST") {
      const denied = this.#requireScope(tok, "sandbox.create");
      if (denied) return denied;
      if (tok.allowedSandboxIds && tok.allowedSandboxIds.size > 0) {
        return errorEnvelope(
          403,
          "api_key_sandbox_forbidden",
          "Single-sandbox grants cannot create new sandboxes"
        );
      }

      const idem = headers.get("Idempotency-Key");
      const bodyHash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
      if (idem) {
        const prev = this.#idempotency.get(`create:${idem}`);
        if (prev) {
          if (prev.bodyHash !== bodyHash) {
            return errorEnvelope(409, "idempotency_key_reused", "Idempotency key reused with different body");
          }
          return jsonResponse(202, prev.response);
        }
      }

      let files: Map<string, string> = new Map(Object.entries(DEFAULT_PROJECT_FILES));
      const fromName = typeof body.from === "string" ? body.from : null;
      if (fromName) {
        const snapDenied = this.#requireScope(tok, "snapshot.read");
        if (snapDenied) return snapDenied;
        const saved = this.#savedSnapshots.get(fromName);
        if (!saved) {
          return errorEnvelope(404, "snapshot_not_found", `Saved snapshot '${fromName}' not found`);
        }
        files = new Map(saved.files);
      }

      const created = this.#createInternalSandbox({
        name:
          typeof body.name === "string" && body.name.trim()
            ? body.name.trim()
            : fromName
              ? `branch-${fromName.slice(0, 24)}`
              : `sandbox-${Date.now().toString(36)}`,
        orgId: org,
        type: (body.type as SandboxSize | undefined) ?? "small",
        labels: (body.labels as Record<string, string> | undefined) ?? {},
        files,
      });

      const payload = {
        ok: true,
        type: "sandbox.created",
        status: "ready",
        ttlSeconds: body.ttlSeconds ?? 3600,
        sandbox: created.sandbox,
      };
      if (idem) this.#idempotency.set(`create:${idem}`, { bodyHash, response: payload });
      return jsonResponse(202, payload);
    }

    // Saved Snapshots
    if (subPath === "/saved-snapshots" && method === "GET") {
      const denied = this.#requireScope(tok, "snapshot.read");
      if (denied) return denied;
      const nameFilter = url.searchParams.get("name");
      let snaps = Array.from(this.#savedSnapshots.values()).map((s) => s.meta);
      if (nameFilter) snaps = snaps.filter((s) => s.name === nameFilter);
      return jsonResponse(200, {
        ok: true,
        type: "snapshot.saved.list",
        snapshots: snaps,
        allowance: { included: 50, used: snaps.length, extra: Math.max(0, snaps.length - 50) },
      });
    }

    if (subPath === "/saved-snapshots" && method === "POST") {
      const denied = this.#requireScope(tok, "snapshot.write");
      if (denied) return denied;
      const sandboxId = String(body.sandboxId ?? "");
      const name = String(body.name ?? "");
      const sb = this.#sandboxes.get(sandboxId);
      if (!sb || !this.#canAccessSandbox(tok, sb, org)) {
        return errorEnvelope(404, "not_found", "Sandbox not found");
      }
      const snap = this.#takeAutoSnapshot(sb, sb.snapshots.length + 1);
      const meta: BoatSavedSnapshot = {
        name,
        sourceSandboxId: sandboxId,
        sandboxId,
        snapshotId: snap.summary.id,
        status: "ready",
        createdAt: snap.summary.createdAt,
        sizeBytes: snap.summary.sizeBytes,
        fileCount: snap.summary.fileCount,
      };
      this.#savedSnapshots.set(name, { meta, files: new Map(snap.files) });
      return jsonResponse(202, {
        ok: true,
        type: "snapshot.saved.saving",
        status: "saving",
        snapshot: { ...meta, status: "saving" },
      });
    }

    const savedSnapMatch = /^\/saved-snapshots\/([^/]+)$/.exec(subPath);
    if (savedSnapMatch) {
      const name = decodeURIComponent(savedSnapMatch[1]!);
      if (method === "GET") {
        const denied = this.#requireScope(tok, "snapshot.read");
        if (denied) return denied;
        const found = this.#savedSnapshots.get(name);
        if (!found) return errorEnvelope(404, "snapshot_not_found", "Saved snapshot not found");
        return jsonResponse(200, { ok: true, type: "snapshot.saved", snapshot: found.meta });
      }
      if (method === "DELETE") {
        const denied = this.#requireScope(tok, "snapshot.write");
        if (denied) return denied;
        this.#savedSnapshots.delete(name);
        return jsonResponse(200, { ok: true, type: "snapshot.saved.deleted" });
      }
    }

    // Snapshot tree & file read
    const snapTreeMatch = /^\/snapshots\/([^/]+)\/tree$/.exec(subPath);
    if (snapTreeMatch && method === "GET") {
      const denied = this.#requireScope(tok, "snapshot.read");
      if (denied) return denied;
      const snap = this.#snapshotsById.get(decodeURIComponent(snapTreeMatch[1]!));
      if (!snap) return errorEnvelope(404, "snapshot_not_found", "Snapshot not found");
      const entries: BoatSnapshotTreeEntry[] = [];
      const seenDirs = new Set<string>();
      for (const [filePath, content] of snap.files.entries()) {
        const parts = filePath.split("/");
        for (let i = 1; i < parts.length; i++) {
          const dir = parts.slice(0, i).join("/");
          if (!seenDirs.has(dir)) {
            seenDirs.add(dir);
            entries.push({ path: dir, kind: "dir" });
          }
        }
        entries.push({ path: filePath, kind: "file", size: Buffer.byteLength(content, "utf8") });
      }
      entries.sort((a, b) => a.path.localeCompare(b.path));
      return jsonResponse(200, {
        ok: true,
        type: "snapshot.tree",
        snapshotId: snap.summary.id,
        sandboxId: snap.summary.sandboxId,
        generation: snap.summary.generation,
        treeAvailable: true,
        truncated: false,
        fileCount: snap.summary.fileCount,
        totalSizeBytes: snap.summary.sizeBytes,
        entries,
      });
    }

    const snapFileMatch = /^\/snapshots\/([^/]+)\/files$/.exec(subPath);
    if (snapFileMatch && method === "GET") {
      const denied = this.#requireScope(tok, "snapshot.read");
      if (denied) return denied;
      const snap = this.#snapshotsById.get(decodeURIComponent(snapFileMatch[1]!));
      if (!snap) return errorEnvelope(404, "snapshot_not_found", "Snapshot not found");
      const filePath = url.searchParams.get("path") ?? "";
      const content = snap.files.get(filePath);
      if (content === undefined) return errorEnvelope(404, "not_found", `File ${filePath} not in snapshot`);
      return new Response(content, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }

    // Per-sandbox routes
    const sbMatch = /^\/sandboxes\/([^/]+)(\/.*)?$/.exec(subPath);
    if (sbMatch) {
      const sandboxId = sbMatch[1]!;
      const rest = sbMatch[2] ?? "";
      const sb = this.#sandboxes.get(sandboxId);
      if (!sb || !this.#canAccessSandbox(tok, sb, org)) {
        return errorEnvelope(404, "not_found", `Sandbox ${sandboxId} not found`);
      }

      if (rest === "" && method === "GET") {
        const denied = this.#requireScope(tok, "sandbox.read");
        if (denied) return denied;
        return jsonResponse(200, { ok: true, type: "sandbox.get", sandbox: sb.sandbox });
      }

      if (rest === "/stop" && method === "POST") {
        const denied = this.#requireScope(tok, "sandbox.stop");
        if (denied) return denied;
        sb.sandbox.state = "archived";
        return jsonResponse(200, { ok: true, type: "sandbox.stopped", id: sandboxId, status: "archived" });
      }

      if (rest === "" && method === "DELETE") {
        const denied = this.#requireScope(tok, "sandbox.delete-own");
        if (denied) return denied;
        const confirm = headers.get("X-Ascii-Confirm-Delete");
        if (confirm !== sandboxId) {
          return errorEnvelope(
            409,
            "confirm_delete_required",
            `Header X-Ascii-Confirm-Delete must equal ${sandboxId}`
          );
        }
        this.#sandboxes.delete(sandboxId);
        return jsonResponse(202, { ok: true, type: "sandbox.deleting", id: sandboxId, status: "deleting" });
      }

      if (rest === "/fork" && method === "POST") {
        const denied = this.#requireScope(tok, "sandbox.fork");
        if (denied) return denied;
        const idem = headers.get("Idempotency-Key");
        const bodyHash = crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");
        if (idem) {
          const prev = this.#idempotency.get(`fork:${idem}`);
          if (prev) {
            if (prev.bodyHash !== bodyHash) {
              return errorEnvelope(409, "idempotency_key_reused", "Idempotency key reused with different body");
            }
            return jsonResponse(202, prev.response);
          }
        }
        const labels = (body.labels as Record<string, string> | undefined) ?? {};
        const forked = this.#createInternalSandbox({
          name: labels["mv-provider"]
            ? `${sb.sandbox.name}-${labels["mv-provider"]}`
            : `${sb.sandbox.name}-fork`,
          orgId: org,
          type: (body.type as SandboxSize | undefined) ?? "small",
          labels,
          files: new Map(sb.files),
        });
        const payload = {
          ok: true,
          type: "sandbox.forking",
          id: forked.sandbox.id,
          status: "forking",
          sandbox: forked.sandbox,
        };
        if (idem) this.#idempotency.set(`fork:${idem}`, { bodyHash, response: payload });
        return jsonResponse(202, payload);
      }

      if (rest === "/snapshots" && method === "GET") {
        const denied = this.#requireScope(tok, "snapshot.read");
        if (denied) return denied;
        return jsonResponse(200, {
          ok: true,
          type: "snapshot.list",
          snapshots: sb.snapshots.map((s) => s.summary),
          pageInfo: { nextCursor: null, hasMore: false, limit: 200 },
        });
      }

      if (rest === "/desktop" && method === "POST") {
        const denied = this.#requireScope(tok, "desktop");
        if (denied) return denied;
        return jsonResponse(200, {
          ok: true,
          type: "desktop.url",
          success: true,
          desktopUrl: sb.sandbox.desktopUrl,
          mode: url.searchParams.get("vnc") === "1" ? "vnc" : "moonlight",
        });
      }

      if (rest === "/host" && method === "POST") {
        const denied = this.#requireScope(tok, "host");
        if (denied) return denied;
        const port = Number(body.port ?? 3000);
        const isPublic = Boolean(body.public);
        const tokenPart = isPublic ? "" : `?_token=${CANARY_HOST_TOKEN}`;
        return jsonResponse(200, {
          ok: true,
          type: "sandbox.host",
          port,
          public: isPublic,
          url: `https://${sandboxId}-${port}.on.boat.dev${tokenPart}`,
        });
      }

      if (rest === "/events" && method === "GET") {
        const denied = this.#requireScope(tok, "sandbox.read");
        if (denied) return denied;
        const etag = `"v${sb.version}"`;
        if (headers.get("If-None-Match") === etag) {
          return new Response(null, { status: 304, headers: { ETag: etag } });
        }
        const convoFilter = url.searchParams.get("conversation");
        const events = convoFilter
          ? sb.events.filter((e) => e.conversationId === convoFilter)
          : sb.events;
        return new Response(
          JSON.stringify({
            ok: true,
            type: "events.list",
            id: sandboxId,
            events,
            pageInfo: { nextCursor: null, hasMore: false, limit: 200 },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json", ETag: etag },
          }
        );
      }

      if (rest === "/events/stream" && method === "GET") {
        const denied = this.#requireScope(tok, "sandbox.read");
        if (denied) return denied;
        const convoFilter = url.searchParams.get("conversation");
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start: (controller) => {
            const send = (obj: Record<string, unknown>) => {
              try {
                controller.enqueue(encoder.encode(`${JSON.stringify(obj)}\n`));
              } catch {
                // closed
              }
            };
            const listener = (frame: Record<string, unknown>) => {
              const ev = frame.event as BoatEvent | undefined;
              if (convoFilter && ev?.conversationId && ev.conversationId !== convoFilter) return;
              send(frame);
            };
            sb.subscribers.add(listener);
            const hb = setInterval(() => send({ type: "heartbeat", ts: Date.now() }), 12_000);
            const cleanup = () => {
              clearInterval(hb);
              sb.subscribers.delete(listener);
              try {
                controller.close();
              } catch {
                // already closed
              }
            };
            signal?.addEventListener("abort", cleanup, { once: true });
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "Content-Type": "application/x-ndjson" },
        });
      }

      if (rest === "/prompt" && method === "POST") {
        const denied = this.#requireScope(tok, "agent.prompt");
        if (denied) return denied;
        const promptText = String(body.prompt ?? "").trim();
        if (!promptText) return errorEnvelope(400, "prompt_required", "Prompt is required");

        const provider = (String(body.provider ?? "claude-code") as BoatHarnessProvider) || "claude-code";
        const harness = HARNESS_CATALOG[provider] ?? HARNESS_CATALOG["claude-code"];
        const model = (typeof body.model === "string" && body.model) || harness.defaultModel;
        const conversationId =
          body.new === true
            ? crypto.randomUUID()
            : typeof body.conversationId === "string" && body.conversationId
              ? body.conversationId
              : sb.events[sb.events.length - 1]?.conversationId ?? crypto.randomUUID();

        const promptId = `prompt_${crypto.randomBytes(6).toString("hex")}`;
        this.#startSimulatedTurn(sb, { promptId, conversationId, provider: harness.id, model, promptText });

        return jsonResponse(202, {
          ok: true,
          type: "prompt.queued",
          id: sandboxId,
          promptId,
          conversationId,
          status: "queued",
          provider: harness.id,
          model,
          promptRun: {
            id: promptId,
            promptId,
            sandboxId,
            status: "queued",
            done: false,
            conversationId,
          },
        });
      }

      if (rest === "/steer" && method === "POST") {
        const denied = this.#requireScope(tok, "agent.prompt");
        if (denied) return denied;
        const message = String(body.message ?? "").trim();
        if (!message) return errorEnvelope(400, "invalid_json", "Steer message required");

        const targetConvo =
          (typeof body.conversation === "string" && body.conversation) ||
          url.searchParams.get("conversation") ||
          Array.from(sb.activeTurns.keys())[0];

        const active = targetConvo ? sb.activeTurns.get(targetConvo) : undefined;
        if (!active || !targetConvo) {
          return errorEnvelope(409, "no_running_turn", "No running turn to steer", {
            reason: "turn_ended",
          });
        }

        const harness = HARNESS_CATALOG[active.provider as BoatHarnessProvider] ?? HARNESS_CATALOG["claude-code"];
        const steerId = `steer_${crypto.randomBytes(6).toString("hex")}`;
        this.#pushEvent(sb, {
          id: steerId,
          type: "steer",
          timestamp: Date.now(),
          taskId: active.promptId,
          conversationId: targetConvo,
          data: {
            message,
            native: harness.nativeSteer,
            mode: harness.nativeSteer ? "native" : "fallback",
          },
        });

        // Immediately reflect crowd steer in the agent's next response!
        setTimeout(() => {
          this.#pushEvent(sb, {
            id: `resp_${steerId}_ack`,
            type: "response",
            timestamp: Date.now(),
            taskId: active.promptId,
            conversationId: targetConvo,
            data: {
              content: `Incorporated mid-turn steer ("${message}") into the current implementation.`,
              provider: active.provider,
              model: harness.defaultModel,
              is_streaming: false,
            },
          });
        }, 700);

        return jsonResponse(200, {
          ok: true,
          type: "prompt.steered",
          id: sandboxId,
          conversationId: targetConvo,
          promptId: steerId,
          native: harness.nativeSteer,
          mode: harness.nativeSteer ? "native" : "fallback",
          status: "steered",
        });
      }

      if (rest === "/interrupt" && method === "POST") {
        const denied = this.#requireScope(tok, "agent.prompt");
        if (denied) return denied;
        const convoId =
          url.searchParams.get("conversation") ||
          (typeof body.conversationId === "string" && body.conversationId) ||
          Array.from(sb.activeTurns.keys())[0];
        if (convoId) {
          const t = sb.activeTurns.get(convoId);
          if (t?.timer) clearTimeout(t.timer);
          sb.activeTurns.delete(convoId);
        }
        return jsonResponse(200, { ok: true, type: "prompt.interrupted", conversationId: convoId });
      }
    }

    return errorEnvelope(404, "not_found", `Unhandled simulator path: ${method} ${subPath}`);
  }

  #startSimulatedTurn(
    sb: SimSandboxInternal,
    params: { promptId: string; conversationId: string; provider: BoatHarnessProvider; model: string; promptText: string }
  ): void {
    const { promptId, conversationId, provider, model, promptText } = params;
    const now = Date.now();
    sb.sandbox.state = "running";

    this.#pushEvent(sb, {
      id: promptId,
      type: "prompt",
      timestamp: now,
      taskId: promptId,
      conversationId,
      data: { prompt: promptText, provider, model, status: "running" },
    });

    const turnState: { promptId: string; provider: string; startedAt: number; timer?: ReturnType<typeof setTimeout> } = {
      promptId,
      provider,
      startedAt: now,
    };
    sb.activeTurns.set(conversationId, turnState);

    const shortSlug = promptText.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 22) || "feature";
    const filePath = `src/${provider.replace(/[^a-z]/g, "")}-${shortSlug}.ts`;

    // Step 1: streaming exploration + tool use (gives plenty of time for mid-turn /steer in Backseat!)
    const t1 = setTimeout(() => {
      if (!sb.activeTurns.has(conversationId)) return;
      this.#pushEvent(sb, {
        id: `${promptId}_step1`,
        type: "response",
        timestamp: Date.now(),
        taskId: promptId,
        conversationId,
        data: {
          content: `[${HARNESS_CATALOG[provider]?.label ?? provider}] Analyzing workspace and planning changes for: ${promptText.slice(0, 80)}`,
          provider,
          model,
          is_streaming: true,
          tools: [
            {
              use: { id: `${promptId}_t1`, type: "tool_use", name: "Read", input: { path: "src/pricing.ts" } },
              result: { type: "tool_result", tool_use_id: `${promptId}_t1`, is_error: false, content: "Inspected src/pricing.ts" },
            },
          ],
        },
      });
    }, 900);

    // Step 2: write file + run tests
    const t2 = setTimeout(() => {
      if (!sb.activeTurns.has(conversationId)) return;
      sb.files.set(
        filePath,
        `// Generated by ${provider} (${model})\n// Prompt: ${promptText}\nexport const summary = ${JSON.stringify(promptText)};\nexport function runFeature(value: number): number {\n  return Math.round(value * 1.15 * 100) / 100;\n}\n`
      );
      const prevPricing = sb.files.get("src/pricing.ts") ?? "";
      sb.files.set("src/pricing.ts", `${prevPricing}\n// touched by ${provider} at ${new Date().toISOString()}\n`);

      this.#pushEvent(sb, {
        id: `${promptId}_step2`,
        type: "response",
        timestamp: Date.now(),
        taskId: promptId,
        conversationId,
        data: {
          content: `Implemented \`${filePath}\` and updated \`src/pricing.ts\`. Running test suite...`,
          provider,
          model,
          is_streaming: true,
          tools: [
            {
              use: { id: `${promptId}_t2`, type: "tool_use", name: "Write", input: { path: filePath } },
              result: { type: "tool_result", tool_use_id: `${promptId}_t2`, is_error: false, content: `Wrote ${filePath}` },
            },
            {
              use: { id: `${promptId}_t3`, type: "tool_use", name: "Bash", input: { command: "pnpm test" } },
              result: { type: "tool_result", tool_use_id: `${promptId}_t3`, is_error: false, content: "✓ All tests passed" },
            },
          ],
        },
      });
    }, 3500);

    // Step 3: finish turn + auto snapshot (different latencies per harness so Multiverse feels alive!)
    const finishDelay = 6500 + (provider.charCodeAt(0) % 5) * 900;
    const t3 = setTimeout(() => {
      if (!sb.activeTurns.has(conversationId)) return;
      this.#takeAutoSnapshot(sb, sb.snapshots.length + 1);
      this.#pushEvent(sb, {
        id: `${promptId}_final`,
        type: "response",
        timestamp: Date.now(),
        taskId: promptId,
        conversationId,
        data: {
          content: `Done! Created \`${filePath}\`, verified unit tests pass, and captured disk snapshot #${sb.snapshots.length}.`,
          provider,
          model,
          is_streaming: false,
        },
      });
      sb.activeTurns.delete(conversationId);
      if (sb.activeTurns.size === 0) sb.sandbox.state = "idle";
    }, finishDelay);

    turnState.timer = t3;
    void t1;
    void t2;
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorEnvelope(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
): Response {
  return jsonResponse(status, {
    ok: false,
    type: "sandbox.error",
    status,
    code,
    message,
    requestId: `req_sim_${crypto.randomBytes(4).toString("hex")}`,
    error: { code, message, status, ...(details ? { details } : {}) },
  });
}
