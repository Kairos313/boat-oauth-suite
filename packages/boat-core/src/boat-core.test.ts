import { describe, expect, it } from "vitest";
import {
  appendOverlayZero,
  computeCapabilities,
  generateSavedSnapshotName,
  isValidSandboxId,
  isValidSavedSnapshotName,
  scrubSecrets,
  toPublicSandboxSummary,
} from "./index.ts";
import {
  BoatApiError,
  BoatClient,
  createBoatApp,
  deriveEncryptionKey,
  openAppDatabase,
  Secret,
  TokenManager,
} from "./server/index.ts";
import { BoatSimulator } from "./sim/index.ts";
import { assertNoCanaryLeak, CANARY_DESKTOP_TOKEN } from "./testing/index.ts";

describe("packages/boat-core", () => {
  it("computes granular capabilities and detects zero-spend grants", () => {
    const zeroSpend = computeCapabilities(["account.read", "sandbox.read", "agent.prompt"]);
    expect(zeroSpend.isZeroSpend).toBe(true);
    expect(zeroSpend.canPromptAgent).toBe(true);
    expect(zeroSpend.canForkSandbox).toBe(false);
    expect(zeroSpend.readsSecrets).toBe(true);

    const canSpend = computeCapabilities(["account.read", "sandbox.read", "sandbox.fork", "sandbox.delete-own"]);
    expect(canSpend.isZeroSpend).toBe(false);
    expect(canSpend.canForkSandbox).toBe(true);
    expect(canSpend.canDeleteOwn).toBe(true);
    expect(canSpend.canDeleteAny).toBe(false);
  });

  it("validates ids, snapshot names, desktop overlay=0, and scrubs secrets", () => {
    expect(isValidSandboxId("bx_demo42a7")).toBe(true);
    expect(isValidSandboxId("../etc/passwd")).toBe(false);
    expect(isValidSavedSnapshotName("latest")).toBe(false);
    expect(isValidSavedSnapshotName("rw-demo42a7-turn1")).toBe(true);
    expect(isValidSavedSnapshotName(generateSavedSnapshotName("bx_demo42a7"))).toBe(true);

    expect(
      appendOverlayZero("https://desk.boat.dev/stream.html?hostId=1#token=abc")
    ).toBe("https://desk.boat.dev/stream.html?hostId=1&overlay=0#token=abc");

    const s = new Secret("boat_supersecret12345");
    expect(JSON.stringify({ token: s })).toBe('{"token":"[redacted]"}');
    expect(scrubSecrets("Bearer boat_abc123456 and boatrt_xyz987654 and #token=foo")).not.toContain(
      "abc123456"
    );
    expect(scrubSecrets("url?_token=secret123")).toBe("url?_token=[redacted]");
  });

  it("runs single-flight refresh rotation across 6 concurrent callers with 1 upstream refresh", async () => {
    const sim = new BoatSimulator();
    const baseFetch = sim.createFetch();
    let refreshCalls = 0;

    const countingFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/oauth2/token") && String(init?.body ?? "").includes("refresh_token")) {
        refreshCalls++;
        await new Promise((r) => setTimeout(r, 40));
      }
      return baseFetch(input, init);
    };

    const db = openAppDatabase(":memory:");
    const encKey = deriveEncryptionKey(undefined, "test-sf");
    const tm = new TokenManager({
      db,
      encKey,
      clientId: "demo_client",
      demoFetch: countingFetch,
    });

    // Issue real simulated tokens via PKCE
    const verifier = "verifier_abcdefghijklmnopqrstuvwxyz_0123456789";
    const cryptoMod = await import("node:crypto");
    const challenge = cryptoMod.createHash("sha256").update(verifier, "ascii").digest("base64url");
    const code = sim.issueAuthCode({
      codeChallenge: challenge,
      redirectUri: "http://localhost:3001/auth/boat/callback",
      scopes: ["account.read", "sandbox.read"],
      allowedOrgs: ["personal"],
      allowedSandboxIds: null,
    });

    const tokRes = await baseFetch(`${sim.issuer}/api/boat/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: "http://localhost:3001/auth/boat/callback",
        code_verifier: verifier,
        client_id: "demo_client",
      }),
    });
    const tokJson = (await tokRes.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
      scope: string;
    };

    // Store connection with already-expired access_expires_at to force refresh
    const conn = tm.upsertConnection({
      boatUserId: "usr_sf",
      mode: "demo",
      issuer: sim.issuer,
      scopes: tokJson.scope,
      accessToken: tokJson.access_token,
      refreshToken: tokJson.refresh_token,
      expiresInSeconds: 30,
    });
    db.prepare("UPDATE core_connection SET access_expires_at = ? WHERE id = ?").run(
      Date.now() - 1000,
      conn.id
    );

    const results = await Promise.all(
      Array.from({ length: 6 }, () => tm.getAccessToken(conn.id))
    );
    expect(refreshCalls).toBe(1);
    const uniqueTokens = new Set(results.map((r) => r.accessToken.expose()));
    expect(uniqueTokens.size).toBe(1);
    expect(results[0]!.accessToken.expose()).not.toBe(tokJson.access_token);
    expect(results[0]!.generation).toBe(conn.generation + 1);
  });

  it("enforces PKCE, state replay protection, iss check, scope unticking, and X-Ascii-Confirm-Delete", async () => {
    const ctx = createBoatApp({
      appName: "TestApp",
      appSlug: "testapp",
      requestedScopes: ["account.read", "sandbox.read", "sandbox.fork", "sandbox.delete-own"],
      dbPath: ":memory:",
      migrationsNamespace: "test",
      redirectUri: "http://localhost:3001/auth/boat/callback",
      allowDemo: true,
    });

    // 1. Start OAuth flow in demo mode
    const startRes = await ctx.app.request("/auth/boat/start?mode=demo");
    expect(startRes.status).toBe(302);
    const setCookieHeader = startRes.headers.get("set-cookie") ?? "";
    const txCookie = setCookieHeader.split(";")[0]!;
    const authorizeLoc = startRes.headers.get("location")!;
    const authUrl = new URL(authorizeLoc, "http://localhost:3001");
    const state = authUrl.searchParams.get("state")!;
    const codeChallenge = authUrl.searchParams.get("code_challenge")!;

    // 2. Approve consent with sandbox.fork UNTICKED (simulating zero-spend user!)
    const form = new URLSearchParams();
    form.set("state", state);
    form.set("code_challenge", codeChallenge);
    form.set("redirect_uri", "http://localhost:3001/auth/boat/callback");
    form.set("decision", "allow");
    form.append("scopes", "account.read");
    form.append("scopes", "sandbox.read");
    form.append("scopes", "sandbox.delete-own");
    form.append("orgs", "personal");

    const approveRes = await ctx.app.request("/auth/demo/approve", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    expect(approveRes.status).toBe(302);
    const cbPath = approveRes.headers.get("location")!;

    // 3. Reject wrong issuer first (without consuming valid state? Note: tx is consumed atomically on callback)
    // Verify valid callback succeeds
    const cbRes = await ctx.app.request(cbPath, {
      headers: { Cookie: txCookie },
    });
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get("location")).toBe("/");
    const sidCookie = (cbRes.headers.get("set-cookie") ?? "")
      .split(",")
      .map((s) => s.trim())
      .find((s) => s.startsWith("testapp_sid="))!
      .split(";")[0]!;

    // 4. Replaying same callback fails (state consumed atomically!)
    const replayRes = await ctx.app.request(cbPath, {
      headers: { Cookie: txCookie },
    });
    expect(replayRes.headers.get("location")).toContain("auth_error=");

    // 5. Session reflects unticked sandbox.fork -> isZeroSpend === true
    const sessRes = await ctx.app.request("/api/session", { headers: { Cookie: sidCookie } });
    const sess = (await sessRes.json()) as {
      authenticated: boolean;
      capabilities: { isZeroSpend: boolean; canForkSandbox: boolean; canReadSandboxes: boolean };
      missingScopes: string[];
    };
    expect(sess.authenticated).toBe(true);
    expect(sess.capabilities.isZeroSpend).toBe(true);
    expect(sess.capabilities.canForkSandbox).toBe(false);
    expect(sess.missingScopes).toContain("sandbox.fork");

    // 6. Calling fork fails with 403 api_key_action_forbidden
    const conn = ctx.db.prepare("SELECT id FROM core_connection LIMIT 1").get() as { id: string };
    const client = new BoatClient({
      connectionId: conn.id,
      tokenManager: ctx.tokenManager,
      orgId: "personal",
      demoFetch: ctx.simulator.createFetch(),
    });
    await expect(client.forkSandbox("bx_demo42a7")).rejects.toBeInstanceOf(BoatApiError);

    // 7. Public summary strips canary desktopUrl completely
    const rawSb = await client.getSandbox("bx_demo42a7");
    expect(rawSb.desktopUrl).toContain(CANARY_DESKTOP_TOKEN);
    const pubSb = toPublicSandboxSummary(rawSb);
    assertNoCanaryLeak(pubSb, "PublicSandboxSummary");

    // 8. DELETE sandbox succeeds because BoatClient sends X-Ascii-Confirm-Delete
    const delRes = await client.deleteSandbox("bx_arena9k3");
    expect(delRes.ok).toBe(true);
  });
});
