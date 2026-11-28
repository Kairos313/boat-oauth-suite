import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoatScope, SessionInfo } from "@suite/boat-core";
import { BoatApiError, BoatClient } from "@suite/boat-core/server";
import { assertNoCanaryLeak } from "@suite/boat-core/testing";
import type {
  CrownResponse,
  ReapAllResponse,
  RunView,
  SlotTreeResponse,
  StreamMessage,
} from "../shared/types.ts";
import {
  createMultiverseApp,
  type MultiverseAppContext,
  type MultiverseAppOverrides,
  MULTIVERSE_SCOPES,
  parseLaunchRequest,
  readCapacity,
} from "./app.ts";
import { deriveProgress, eventBelongsToSlot } from "./progress.ts";
import { attachStaticFrontend } from "./static.ts";

const REDIRECT_URI = "http://localhost:3003/auth/boat/callback";
const BASE = "bx_demo42a7";
const OTHER = "bx_arena9k3";
const PROMPT = "Create an interactive Pomodoro timer";
const THREE = [{ provider: "claude-code" }, { provider: "codex" }, { provider: "kimi" }];

function makeApp(overrides: MultiverseAppOverrides = {}): MultiverseAppContext {
  return createMultiverseApp({
    dbPath: ":memory:",
    allowDemo: true,
    ...overrides,
    engine: { forkPacingMs: 5, retryBaseMs: 1, ...overrides.engine },
  });
}

/** Walks the simulated OAuth consent screen, leaving the `untick` scopes unchecked. */
async function signIn(
  ctx: MultiverseAppContext,
  opts: { untick?: BoatScope[] } = {}
): Promise<{ cookie: string; connectionId: string; client: BoatClient }> {
  const start = await ctx.app.request("/auth/boat/start?mode=demo");
  expect(start.status).toBe(302);
  const txCookie = start.headers.getSetCookie()[0]!.split(";")[0]!;
  const authUrl = new URL(start.headers.get("location")!, "http://localhost:3003");
  expect(authUrl.searchParams.get("scope")).toBe(MULTIVERSE_SCOPES.join(" "));

  const form = new URLSearchParams({
    state: authUrl.searchParams.get("state")!,
    code_challenge: authUrl.searchParams.get("code_challenge")!,
    redirect_uri: REDIRECT_URI,
    decision: "allow",
  });
  const untick = new Set(opts.untick ?? []);
  for (const scope of MULTIVERSE_SCOPES) if (!untick.has(scope)) form.append("scopes", scope);
  form.append("orgs", "personal");

  const approve = await ctx.app.request("/auth/demo/approve", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  expect(approve.status).toBe(302);

  const callback = await ctx.app.request(approve.headers.get("location")!, {
    headers: { Cookie: txCookie },
  });
  expect(callback.headers.get("location")).toBe("/");
  const cookie = callback.headers
    .getSetCookie()
    .find((c) => c.startsWith("multiverse_sid="))!
    .split(";")[0]!;

  const conn = ctx.db.prepare("SELECT id FROM core_connection LIMIT 1").get() as { id: string };
  return { cookie, connectionId: conn.id, client: ctx.getBoatClientByConnection(conn.id, "personal") };
}

async function call<T = Record<string, unknown>>(
  ctx: MultiverseAppContext,
  cookie: string | null,
  method: string,
  url: string,
  body?: unknown
): Promise<{ status: number; json: T; text: string }> {
  const res = await ctx.app.request(url, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }
  return { status: res.status, json: json as T, text };
}

async function launch(
  ctx: MultiverseAppContext,
  cookie: string,
  body: Record<string, unknown>
): Promise<RunView> {
  const res = await call<{ run: RunView }>(ctx, cookie, "POST", "/api/multiverse/runs", {
    baseSandboxId: BASE,
    prompt: PROMPT,
    harnesses: THREE,
    ...body,
  });
  expect(res.status, res.text).toBe(201);
  return res.json.run;
}

const forkRun = (ctx: MultiverseAppContext, cookie: string, extra: Record<string, unknown> = {}) =>
  launch(ctx, cookie, { mode: "fork", confirmCost: true, ...extra });

async function exists(client: BoatClient, sandboxId: string): Promise<boolean> {
  try {
    await client.getSandbox(sandboxId);
    return true;
  } catch (err) {
    if (err instanceof BoatApiError && err.status === 404) return false;
    throw err;
  }
}

async function multiverseSandboxes(client: BoatClient) {
  return (await client.listSandboxes({ label: "app=multiverse" })).sandboxes;
}

/** Reads server-sent events until `done` says there are enough, then closes the stream. */
async function readStream(
  ctx: MultiverseAppContext,
  cookie: string,
  runId: string,
  done: (msgs: StreamMessage[]) => boolean,
  timeoutMs = 8000
): Promise<{ msgs: StreamMessage[]; eventNames: string[] }> {
  const res = await ctx.app.request(`/api/multiverse/runs/${runId}/stream`, {
    headers: { Cookie: cookie },
  });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const msgs: StreamMessage[] = [];
  const eventNames: string[] = [];
  const deadline = Date.now() + timeoutMs;
  let buf = "";
  try {
    while (!done(msgs)) {
      const left = deadline - Date.now();
      if (left <= 0) {
        throw new Error(`Stream timed out after ${timeoutMs}ms; saw: ${msgs.map((m) => m.type).join(", ")}`);
      }
      const chunk = await Promise.race([
        reader.read(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), left)),
      ]);
      if (chunk === null) continue;
      if (chunk.done) break;
      buf += decoder.decode(chunk.value, { stream: true });
      let cut: number;
      while ((cut = buf.indexOf("\n\n")) >= 0) {
        const frame = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const name = /^event: (.*)$/m.exec(frame)?.[1];
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        if (!name || !data) continue;
        eventNames.push(name);
        msgs.push(JSON.parse(data) as StreamMessage);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return { msgs, eventNames };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Multiverse identity and access", () => {
  it("signs in as Multiverse with the least-privilege scope list", async () => {
    const ctx = makeApp();
    const anon = await call<SessionInfo>(ctx, null, "GET", "/api/session");
    expect(anon.json.appName).toBe("Multiverse");
    expect(anon.json.appName.toLowerCase()).not.toContain("boat");
    expect(anon.json.requestedScopes).toEqual([
      "account.read",
      "sandbox.read",
      "sandbox.fork",
      "sandbox.stop",
      "sandbox.delete-own",
      "agent.prompt",
      "desktop",
      "snapshot.read",
    ]);
    expect(ctx.config.appSlug).toBe("multiverse");
    expect(ctx.config.redirectUri).toBe(REDIRECT_URI);
    expect(ctx.config.migrationsNamespace).toBe("multiverse");

    const tables = ctx.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'mv_%' ORDER BY name")
      .all() as Array<{ name: string }>;
    expect(tables.map((t) => t.name)).toEqual(["mv_run", "mv_slot"]);
  });

  it("rejects every run route without a session", async () => {
    const ctx = makeApp();
    for (const [method, url] of [
      ["GET", "/api/multiverse/runs"],
      ["POST", "/api/multiverse/runs"],
      ["GET", "/api/multiverse/runs/r1"],
      ["GET", "/api/multiverse/runs/r1/stream"],
      ["GET", "/api/multiverse/runs/r1/slots/s1/desktop"],
      ["GET", "/api/multiverse/runs/r1/slots/s1/tree"],
      ["POST", "/api/multiverse/runs/r1/slots/s1/interrupt"],
      ["POST", "/api/multiverse/runs/r1/crown"],
      ["POST", "/api/multiverse/runs/r1/reap-all"],
    ] as const) {
      const res = await call(ctx, null, method, url, method === "POST" ? {} : undefined);
      expect(res.status, `${method} ${url}`).toBe(401);
    }
  });

  it("hides runs that belong to another connection", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx);
    const mine = await launch(ctx, cookie, { mode: "conversations" });
    ctx.db.prepare("UPDATE mv_run SET connection_id = 'someone-else' WHERE id = ?").run(mine.id);

    const list = await call<{ runs: RunView[] }>(ctx, cookie, "GET", "/api/multiverse/runs");
    expect(list.json.runs).toEqual([]);
    const slotId = mine.slots[0]!.id;
    for (const [method, url] of [
      ["GET", `/api/multiverse/runs/${mine.id}`],
      ["GET", `/api/multiverse/runs/${mine.id}/stream`],
      ["GET", `/api/multiverse/runs/${mine.id}/slots/${slotId}/desktop`],
      ["POST", `/api/multiverse/runs/${mine.id}/slots/${slotId}/interrupt`],
      ["POST", `/api/multiverse/runs/${mine.id}/crown`],
      ["POST", `/api/multiverse/runs/${mine.id}/reap-all`],
    ] as const) {
      const res = await call(ctx, cookie, method, url, method === "POST" ? { winnerSlotId: slotId } : undefined);
      expect(res.status, `${method} ${url}`).toBe(404);
    }
  });

  it("validates the launch request", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx);
    const post = (body: Record<string, unknown>) =>
      call<{ code: string; details?: { field?: string } }>(ctx, cookie, "POST", "/api/multiverse/runs", {
        baseSandboxId: BASE,
        prompt: PROMPT,
        mode: "conversations",
        harnesses: THREE,
        ...body,
      });

    const cases: Array<[Record<string, unknown>, string]> = [
      [{ harnesses: [{ provider: "codex" }] }, "harnesses"],
      [{ harnesses: Array.from({ length: 7 }, () => ({ provider: "codex" })) }, "harnesses"],
      [{ harnesses: [{ provider: "codex" }, { provider: "codex" }] }, "harnesses"],
      [{ harnesses: [{ provider: "codex" }, { provider: "prime-agent" }] }, "harnesses"],
      [{ harnesses: "codex" }, "harnesses"],
      [{ mode: "turbo" }, "mode"],
      [{ prompt: "   " }, "prompt"],
      [{ baseSandboxId: "../etc/passwd" }, "baseSandboxId"],
    ];
    for (const [body, field] of cases) {
      const res = await post(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.json.code).toBe("invalid_request");
      expect(res.json.details?.field).toBe(field);
    }

    const missing = await post({ baseSandboxId: "bx_doesnotexist" });
    expect(missing.status).toBe(404);
    expect(missing.json.code).toBe("sandbox_not_found");

    const list = await call<{ runs: RunView[] }>(ctx, cookie, "GET", "/api/multiverse/runs");
    expect(list.json.runs).toEqual([]);

    // The same provider twice is fine when the models differ.
    expect(
      parseLaunchRequest({
        baseSandboxId: BASE,
        prompt: PROMPT,
        mode: "conversations",
        harnesses: [
          { provider: "codex", model: "gpt-5.4" },
          { provider: "codex", model: "gpt-5.4-mini" },
        ],
      }).ok
    ).toBe(true);
  });
});

describe("Isolated Forks mode", () => {
  it("refuses to fork until the cost is confirmed (Cost Guard)", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const fork = vi.spyOn(BoatClient.prototype, "forkSandbox");

    for (const confirmCost of [false, undefined, "true"]) {
      const res = await call<{ code: string; details: Record<string, unknown> }>(
        ctx,
        cookie,
        "POST",
        "/api/multiverse/runs",
        { baseSandboxId: BASE, prompt: PROMPT, mode: "fork", harnesses: THREE, confirmCost }
      );
      expect(res.status).toBe(400);
      expect(res.json.code).toBe("cost_confirmation_required");
      expect(res.json.details).toMatchObject({ forkCount: 3, size: "small", ttlSeconds: 1800 });
      expect(res.json.details.estimatedHourlyUsd).toBeCloseTo(0.054);
    }

    expect(fork).not.toHaveBeenCalled();
    expect(await multiverseSandboxes(client)).toHaveLength(0);
    const list = await call<{ runs: RunView[] }>(ctx, cookie, "GET", "/api/multiverse/runs");
    expect(list.json.runs).toEqual([]);
  });

  it("checks account limits and rejects a launch that will not fit", async () => {
    // The simulator's personal org already runs 2 sandboxes, so a ceiling of 4 leaves room for 2.
    const ctx = makeApp({ maxConcurrentSandboxes: 4 });
    const { cookie, client } = await signIn(ctx);
    const limits = vi.spyOn(BoatClient.prototype, "getLimits");
    const fork = vi.spyOn(BoatClient.prototype, "forkSandbox");

    const tooMany = await call<{ code: string; details: Record<string, unknown> }>(
      ctx,
      cookie,
      "POST",
      "/api/multiverse/runs",
      { baseSandboxId: BASE, prompt: PROMPT, mode: "fork", harnesses: THREE, confirmCost: true }
    );
    expect(tooMany.status).toBe(409);
    expect(tooMany.json.code).toBe("capacity_exceeded");
    expect(tooMany.json.details).toEqual({ running: 2, max: 4, requested: 3, available: 2 });
    expect(limits).toHaveBeenCalledTimes(1);
    expect(fork).not.toHaveBeenCalled();
    expect(await multiverseSandboxes(client)).toHaveLength(0);

    const fits = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    expect(fits.slots.map((s) => s.status)).toEqual(["running", "running"]);
    expect(limits).toHaveBeenCalledTimes(2);

    // Now the account is full, so even two more are refused.
    const full = await call<{ code: string }>(ctx, cookie, "POST", "/api/multiverse/runs", {
      baseSandboxId: BASE,
      prompt: PROMPT,
      mode: "fork",
      harnesses: THREE.slice(0, 2),
      confirmCost: true,
    });
    expect(full.status).toBe(409);

    // Conversations mode starts no sandbox, so it never asks about limits.
    await launch(ctx, cookie, { mode: "conversations" });
    expect(limits).toHaveBeenCalledTimes(3);
  });

  it("reads capacity from either spelling of the limit fields", () => {
    expect(readCapacity({ activeSandboxes: 2, maxActiveSandboxes: 10 }, undefined)).toEqual({
      running: 2,
      max: 10,
      available: 8,
    });
    expect(readCapacity({ runningSandboxes: 9, maxConcurrentSandboxes: 10 } as never, 6)).toEqual({
      running: 9,
      max: 6,
      available: 0,
    });
    expect(readCapacity({}, undefined)).toEqual({ running: 0, max: null, available: null });
  });

  it("forks 3 labelled small sandboxes, paced, and prompts all 3 harnesses", async () => {
    const ctx = makeApp({ engine: { forkPacingMs: 150 } });
    const { cookie, client } = await signIn(ctx);
    const forkTimes: number[] = [];
    const realFork = BoatClient.prototype.forkSandbox;
    const fork = vi.spyOn(BoatClient.prototype, "forkSandbox").mockImplementation(function (
      this: BoatClient,
      ...args
    ) {
      forkTimes.push(Date.now());
      return realFork.apply(this, args);
    });
    const prompt = vi.spyOn(BoatClient.prototype, "promptSandbox");

    const before = Date.now();
    const run = await forkRun(ctx, cookie, {
      harnesses: [{ provider: "claude-code" }, { provider: "codex", model: "gpt-5.4-mini" }, { provider: "kimi" }],
    });

    expect(run.mode).toBe("fork");
    expect(run.status).toBe("racing");
    expect(run.baseSandboxId).toBe(BASE);
    expect(run.liveForkCount).toBe(3);
    expect(run.slots.map((s) => s.provider)).toEqual(["claude-code", "codex", "kimi"]);

    const forkIds = run.slots.map((s) => s.forkedSandboxId!);
    expect(new Set(forkIds).size).toBe(3);
    expect(forkIds).not.toContain(BASE);
    for (const slot of run.slots) {
      expect(slot.status).toBe("running");
      expect(slot.sandboxId).toBe(slot.forkedSandboxId);
      expect(slot.conversationId).toBeTruthy();
      expect(slot.promptId).toBeTruthy();
      expect(slot.startedAt).toBeGreaterThanOrEqual(before);
      expect(slot.error).toBeNull();
      // 30 minute TTL
      expect(slot.expiresAt! - before).toBeGreaterThanOrEqual(1800_000);
      expect(slot.expiresAt! - before).toBeLessThan(1800_000 + 5000);
    }
    expect(run.slots[1]!.model).toBe("gpt-5.4-mini");

    // One fork call per slot, each with its deterministic key, paced 150ms apart.
    expect(fork).toHaveBeenCalledTimes(3);
    fork.mock.calls.forEach(([sandboxId, body, key], idx) => {
      expect(sandboxId).toBe(BASE);
      expect(key).toBe(`mv-${run.id}-slot-${idx}`);
      expect(body).toEqual({
        type: "small",
        ttlSeconds: 1800,
        labels: {
          app: "multiverse",
          "mv-run": run.id,
          "mv-slot": String(idx),
          "mv-provider": run.slots[idx]!.provider,
        },
      });
    });
    expect(forkTimes[1]! - forkTimes[0]!).toBeGreaterThanOrEqual(140);
    expect(forkTimes[2]! - forkTimes[1]!).toBeGreaterThanOrEqual(140);

    // Boat really holds 3 forks carrying the labels.
    const labelled = await multiverseSandboxes(client);
    expect(labelled.map((s) => s.id).sort()).toEqual([...forkIds].sort());
    for (const sb of labelled) {
      expect(sb.type).toBe("small");
      expect(sb.labels).toMatchObject({ app: "multiverse", "mv-run": run.id });
    }

    // Replaying a slot's key returns the same sandbox instead of forking again.
    fork.mockRestore();
    const replay = await client.forkSandbox(
      BASE,
      {
        type: "small",
        ttlSeconds: 1800,
        labels: { app: "multiverse", "mv-run": run.id, "mv-slot": "0", "mv-provider": "claude-code" },
      },
      `mv-${run.id}-slot-0`
    );
    expect(replay.id).toBe(forkIds[0]);
    expect(await multiverseSandboxes(client)).toHaveLength(3);

    // Each fork got the shared prompt as a brand-new conversation for its own harness.
    expect(prompt).toHaveBeenCalledTimes(3);
    expect(prompt.mock.calls.map(([id]) => id).sort()).toEqual([...forkIds].sort());
    for (const slot of run.slots) {
      const call_ = prompt.mock.calls.find(([id]) => id === slot.forkedSandboxId)!;
      expect(call_[1]).toMatchObject({ prompt: PROMPT, provider: slot.provider, new: true });
      const events = await client.listEvents(slot.forkedSandboxId!);
      if (events.notModified) throw new Error("expected events");
      expect(events.events[0]).toMatchObject({
        type: "prompt",
        conversationId: slot.conversationId,
        data: { prompt: PROMPT, provider: slot.provider },
      });
    }
    expect(prompt.mock.calls[1]![1].model).toBe("gpt-5.4-mini");
    expect(prompt.mock.calls[0]![1].model).toBeUndefined();

    // The base sandbox was forked from, never prompted.
    const baseEvents = await client.listEvents(BASE);
    if (baseEvents.notModified) throw new Error("expected events");
    expect(baseEvents.events.filter((e) => e.type === "prompt")).toHaveLength(1);
  });

  it("keeps every fork id when one fork fails midway, so Reap All can still clean up", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const realFork = BoatClient.prototype.forkSandbox;
    let calls = 0;
    vi.spyOn(BoatClient.prototype, "forkSandbox").mockImplementation(function (this: BoatClient, ...args) {
      calls += 1;
      if (calls === 2) {
        return Promise.reject(
          new BoatApiError({ status: 500, code: "fork_failed", message: "Snapshot store unavailable boat_secret123456" })
        );
      }
      return realFork.apply(this, args);
    });

    const run = await forkRun(ctx, cookie);
    expect(run.slots.map((s) => s.status)).toEqual(["running", "error", "running"]);
    expect(run.slots[1]!.forkedSandboxId).toBeNull();
    expect(run.slots[1]!.error).toContain("Fork failed");
    expect(run.slots[1]!.error).not.toContain("boat_secret123456");
    expect(run.slots[0]!.forkedSandboxId).toBeTruthy();
    expect(run.slots[2]!.forkedSandboxId).toBeTruthy();
    expect(run.liveForkCount).toBe(2);
    expect(await multiverseSandboxes(client)).toHaveLength(2);

    // A slot that never got a sandbox cannot be crowned.
    const crown = await call<{ code: string }>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: run.slots[1]!.id,
    });
    expect(crown.status).toBe(409);
    expect(crown.json.code).toBe("slot_not_crownable");

    const reap = await call<ReapAllResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/reap-all`);
    expect(reap.json.reapedIds.sort()).toEqual(
      [run.slots[0]!.forkedSandboxId!, run.slots[2]!.forkedSandboxId!].sort()
    );
    expect(await multiverseSandboxes(client)).toHaveLength(0);
  });

  it("retries a fork that hit a temporary error with the same idempotency key", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const realFork = BoatClient.prototype.forkSandbox;
    let calls = 0;
    const fork = vi
      .spyOn(BoatClient.prototype, "forkSandbox")
      .mockImplementation(function (this: BoatClient, ...args) {
        calls += 1;
        if (calls === 1) {
          return Promise.reject(new BoatApiError({ status: 503, code: "unavailable", message: "Try again" }));
        }
        return realFork.apply(this, args);
      });

    const run = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    expect(run.slots.map((s) => s.status)).toEqual(["running", "running"]);
    expect(fork).toHaveBeenCalledTimes(3);
    expect(fork.mock.calls[0]![2]).toBe(`mv-${run.id}-slot-0`);
    expect(fork.mock.calls[1]![2]).toBe(`mv-${run.id}-slot-0`);
    expect(await multiverseSandboxes(client)).toHaveLength(2);
  });

  it("returns 202 at once with wait: false and finishes the launch in the background", async () => {
    const ctx = makeApp({ engine: { forkPacingMs: 60 } });
    const { cookie } = await signIn(ctx);
    const res = await call<{ run: RunView }>(ctx, cookie, "POST", "/api/multiverse/runs", {
      baseSandboxId: BASE,
      prompt: PROMPT,
      mode: "fork",
      harnesses: THREE,
      confirmCost: true,
      wait: false,
    });
    expect(res.status).toBe(202);
    expect(res.json.run.status).toBe("launching");
    expect(res.json.run.slots.every((s) => s.status === "forking")).toBe(true);

    // Crowning or reaping mid-launch could miss forks that are still being made.
    const early = await call<{ code: string }>(ctx, cookie, "POST", `/api/multiverse/runs/${res.json.run.id}/reap-all`);
    expect(early.status).toBe(409);
    expect(early.json.code).toBe("run_launching");

    await vi.waitFor(
      async () => {
        const got = await call<{ run: RunView }>(ctx, cookie, "GET", `/api/multiverse/runs/${res.json.run.id}`);
        expect(got.json.run.status).toBe("racing");
        expect(got.json.run.slots.every((s) => s.status === "running")).toBe(true);
      },
      { timeout: 4000, interval: 50 }
    );
  });
});

describe("Crown Winner & Reap Losers", () => {
  it("crowns slot 1, deletes the losing forks, and leaves the winner and the base alone", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const del = vi.spyOn(BoatClient.prototype, "deleteSandbox");
    const run = await forkRun(ctx, cookie);
    const [loserA, winner, loserB] = run.slots as [RunView["slots"][0], RunView["slots"][0], RunView["slots"][0]];

    const res = await call<CrownResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: winner.id,
    });
    expect(res.status).toBe(200);
    expect(res.json.winnerSlotId).toBe(winner.id);
    expect(res.json.winnerSandboxId).toBe(winner.forkedSandboxId);
    expect(res.json.reapedIds.sort()).toEqual([loserA.forkedSandboxId!, loserB.forkedSandboxId!].sort());
    expect(res.json.failedIds).toEqual([]);
    expect(res.json.skippedIds).toEqual([]);
    expect(res.json.reapSkippedReason).toBeNull();

    // BoatClient.deleteSandbox sends X-Ascii-Confirm-Delete; the simulator refuses a delete without it.
    expect(del.mock.calls.map(([id]) => id).sort()).toEqual(res.json.reapedIds.slice().sort());
    expect(await exists(client, loserA.forkedSandboxId!)).toBe(false);
    expect(await exists(client, loserB.forkedSandboxId!)).toBe(false);
    expect(await exists(client, winner.forkedSandboxId!)).toBe(true);
    expect(await exists(client, BASE)).toBe(true);

    const after = res.json.run;
    expect(after.status).toBe("crowned");
    expect(after.winnerSlotId).toBe(winner.id);
    expect(after.crownedAt).toBeTruthy();
    expect(after.liveForkCount).toBe(1);
    expect(after.slots.map((s) => s.displayStatus)).toEqual(["reaped", "winner", "reaped"]);
    expect(after.slots.map((s) => s.isWinner)).toEqual([false, true, false]);
    expect(after.slots.map((s) => s.reaped)).toEqual([true, false, true]);
    expect(after.slots[0]!.reapedAt).toBeTruthy();

    // The stored run agrees with the response.
    const got = await call<{ run: RunView }>(ctx, cookie, "GET", `/api/multiverse/runs/${run.id}`);
    expect(got.json.run.slots.map((s) => s.displayStatus)).toEqual(["reaped", "winner", "reaped"]);

    // A second winner is refused; crowning the same one again changes nothing.
    const other = await call<{ code: string }>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: loserA.id,
    });
    expect(other.status).toBe(409);
    const again = await call<CrownResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: winner.id,
    });
    expect(again.status).toBe(200);
    expect(again.json.reapedIds).toEqual([]);
    expect(del).toHaveBeenCalledTimes(2);
    expect(await exists(client, winner.forkedSandboxId!)).toBe(true);
  });

  it("the simulator refuses a delete that lacks X-Ascii-Confirm-Delete", async () => {
    const ctx = makeApp();
    const { cookie, client, connectionId } = await signIn(ctx);
    const run = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    const forkId = run.slots[0]!.forkedSandboxId!;
    const lease = await ctx.tokenManager.getAccessToken(connectionId);
    const simFetch = ctx.simulator.createFetch();
    const bare = await simFetch(`${ctx.simulator.issuer}/api/v1/sandboxes/${forkId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${lease.accessToken.expose()}` },
    });
    expect(bare.status).toBe(409);
    expect(await exists(client, forkId)).toBe(true);
    const confirmed = await simFetch(`${ctx.simulator.issuer}/api/v1/sandboxes/${forkId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${lease.accessToken.expose()}`, "X-Ascii-Confirm-Delete": forkId },
    });
    expect(confirmed.status).toBe(202);
  });

  it("lets only one of two simultaneous crowns win, so no winner is deleted", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const run = await forkRun(ctx, cookie);
    const [a, b] = await Promise.all(
      [run.slots[0]!, run.slots[2]!].map((slot) =>
        call<CrownResponse & { code?: string }>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
          winnerSlotId: slot.id,
        })
      )
    );
    expect([a!.status, b!.status].sort()).toEqual([200, 409]);
    const won = a!.status === 200 ? a! : b!;
    const lost = a!.status === 200 ? b! : a!;
    expect(lost.json.code).toBe("already_crowned");
    expect(won.json.reapedIds).toHaveLength(2);
    expect(await exists(client, won.json.winnerSandboxId!)).toBe(true);
    expect(await multiverseSandboxes(client)).toHaveLength(1);
  });

  it("crowns without deleting anything when reapLosers is false", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const run = await forkRun(ctx, cookie);
    const res = await call<CrownResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: run.slots[0]!.id,
      reapLosers: false,
    });
    expect(res.json.reapedIds).toEqual([]);
    expect(res.json.reapSkippedReason).toBe("not_requested");
    expect(res.json.run.liveForkCount).toBe(3);
    expect(await multiverseSandboxes(client)).toHaveLength(3);
  });

  it("reports each loser it could not delete when sandbox.delete-own was unticked", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx, { untick: ["sandbox.delete-own"] });
    const del = vi.spyOn(BoatClient.prototype, "deleteSandbox");
    const run = await forkRun(ctx, cookie);
    const res = await call<CrownResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: run.slots[1]!.id,
    });
    expect(res.status).toBe(200);
    expect(res.json.reapedIds).toEqual([]);
    expect(res.json.failedIds.sort()).toEqual(
      [run.slots[0]!.forkedSandboxId!, run.slots[2]!.forkedSandboxId!].sort()
    );
    expect(res.json.failures.every((f) => f.code === "scope_missing")).toBe(true);
    expect(del).not.toHaveBeenCalled();

    // Still crowned, losers still alive and marked with why.
    expect(res.json.run.status).toBe("crowned");
    expect(res.json.run.slots[0]!.reaped).toBe(false);
    expect(res.json.run.slots[0]!.reapError).toContain("sandbox.delete-own");
    expect(res.json.run.slots[1]!.reapError).toBeNull();
    expect(await multiverseSandboxes(client)).toHaveLength(3);
  });
});

describe("Reap All safety", () => {
  it("deletes every fork in the run, winner included, and never the base sandbox", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const del = vi.spyOn(BoatClient.prototype, "deleteSandbox");
    const run = await forkRun(ctx, cookie);
    await call(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: run.slots[0]!.id,
      reapLosers: false,
    });

    const res = await call<ReapAllResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/reap-all`);
    expect(res.status).toBe(200);
    expect(res.json.reapedIds.sort()).toEqual(run.slots.map((s) => s.forkedSandboxId!).sort());
    expect(res.json.failedIds).toEqual([]);
    expect(res.json.baseSandboxId).toBe(BASE);
    expect(res.json.reapedIds).not.toContain(BASE);
    expect(del.mock.calls.map(([id]) => id)).not.toContain(BASE);
    expect(res.json.run.status).toBe("reaped");
    expect(res.json.run.liveForkCount).toBe(0);
    expect(res.json.run.slots.every((s) => s.displayStatus === "reaped")).toBe(true);

    expect(await multiverseSandboxes(client)).toHaveLength(0);
    expect(await exists(client, BASE)).toBe(true);
    expect(await exists(client, OTHER)).toBe(true);

    // Running it again finds nothing left to do.
    const again = await call<ReapAllResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/reap-all`);
    expect(again.json.reapedIds).toEqual([]);
    expect(del).toHaveBeenCalledTimes(3);
  });

  it("refuses to delete the base sandbox even if a slot record points at it", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const del = vi.spyOn(BoatClient.prototype, "deleteSandbox");
    const run = await forkRun(ctx, cookie);
    // Corrupt one slot so it claims the base sandbox is its fork.
    ctx.db.prepare("UPDATE mv_slot SET forked_sandbox_id = ? WHERE id = ?").run(BASE, run.slots[0]!.id);

    const res = await call<ReapAllResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/reap-all`);
    expect(res.json.skippedIds).toEqual([BASE]);
    expect(res.json.reapedIds).not.toContain(BASE);
    expect(del.mock.calls.map(([id]) => id)).not.toContain(BASE);
    expect(await exists(client, BASE)).toBe(true);

    // Crowning takes the same guarded path.
    const run2 = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    ctx.db.prepare("UPDATE mv_slot SET forked_sandbox_id = ? WHERE id = ?").run(BASE, run2.slots[0]!.id);
    const crown = await call<CrownResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run2.id}/crown`, {
      winnerSlotId: run2.slots[1]!.id,
    });
    expect(crown.json.skippedIds).toEqual([BASE]);
    expect(await exists(client, BASE)).toBe(true);
  });

  it("also removes labelled forks that no slot recorded, and leaves other sandboxes alone", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const run = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    // A fork that exists upstream under this run's label but never reached the database.
    const stray = await client.forkSandbox(BASE, {
      type: "small",
      labels: { app: "multiverse", "mv-run": run.id, "mv-slot": "9", "mv-provider": "pi" },
    });
    // A fork that belongs to something else entirely.
    const unrelated = await client.forkSandbox(BASE, { type: "small", labels: { app: "other-tool" } });

    const res = await call<ReapAllResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/reap-all`);
    expect(res.json.reapedIds).toContain(stray.id);
    expect(res.json.reapedIds).toHaveLength(3);
    expect(await exists(client, stray.id)).toBe(false);
    expect(await exists(client, unrelated.id)).toBe(true);
    expect(await exists(client, BASE)).toBe(true);
  });

  it("is a no-op for a conversations run", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const del = vi.spyOn(BoatClient.prototype, "deleteSandbox");
    const run = await launch(ctx, cookie, { mode: "conversations" });
    const res = await call<ReapAllResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/reap-all`);
    expect(res.status).toBe(200);
    expect(res.json.reapedIds).toEqual([]);
    expect(del).not.toHaveBeenCalled();
    expect(await exists(client, BASE)).toBe(true);
  });

  it("the orphan reaper stops expired, uncrowned forks and keeps winners and any run's base", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx);
    const abandoned = await forkRun(ctx, cookie);
    const crowned = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    await call(ctx, cookie, "POST", `/api/multiverse/runs/${crowned.id}/crown`, {
      winnerSlotId: crowned.slots[0]!.id,
      reapLosers: false,
    });
    const fresh = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });

    // Launch another run using abandoned.slots[2]'s fork as its base -> must NEVER be reaped!
    const protectedForkId = abandoned.slots[2]!.forkedSandboxId!;
    await launch(ctx, cookie, { mode: "conversations", baseSandboxId: protectedForkId });

    // Nothing has expired yet.
    expect((await ctx.reapOrphans()).checkedSlots).toBe(0);

    ctx.db
      .prepare("UPDATE mv_slot SET expires_at = ? WHERE run_id IN (?, ?)")
      .run(Date.now() - 1000, abandoned.id, crowned.id);
    const report = await ctx.reapOrphans();
    expect(report.reapedIds.sort()).toEqual(
      [
        abandoned.slots[0]!.forkedSandboxId!,
        abandoned.slots[1]!.forkedSandboxId!,
        crowned.slots[1]!.forkedSandboxId!,
      ].sort()
    );
    expect(report.failedIds).toEqual([]);

    // Stopped (archived) rather than permanently deleted, while protected cross-run base stays running!
    const stoppedSb = await client.getSandbox(abandoned.slots[0]!.forkedSandboxId!);
    expect(stoppedSb.state).toBe("archived");
    const protectedSb = await client.getSandbox(protectedForkId);
    expect(protectedSb.state).not.toBe("archived");

    expect(await exists(client, crowned.slots[0]!.forkedSandboxId!)).toBe(true);
    expect(await exists(client, fresh.slots[0]!.forkedSandboxId!)).toBe(true);
    expect(await exists(client, BASE)).toBe(true);

    // A connection that needs a new sign-in is left for later.
    ctx.db.prepare("UPDATE mv_slot SET expires_at = ? WHERE run_id = ?").run(Date.now() - 1000, fresh.id);
    ctx.db.prepare("UPDATE core_connection SET status = 'needs_reauth'").run();
    const skipped = await ctx.reapOrphans();
    expect(skipped.skippedRunIds).toEqual([fresh.id]);
    expect(skipped.reapedIds).toEqual([]);
  });
});

describe("Restart recovery", () => {
  it("closes out a launch that a restart cut short, keeping recorded fork ids", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mv-db-"));
    const dbPath = path.join(dir, "multiverse.sqlite");
    try {
      const first = makeApp({ dbPath });
      const { cookie } = await signIn(first);
      const run = await forkRun(first, cookie);
      // Rewind to the state a crash would leave: still launching, slot 2 mid-fork.
      first.db.prepare("UPDATE mv_run SET launching = 1 WHERE id = ?").run(run.id);
      first.db
        .prepare("UPDATE mv_slot SET status = 'forking', forked_sandbox_id = NULL, sandbox_id = NULL WHERE id = ?")
        .run(run.slots[2]!.id);
      first.db.close();

      const second = makeApp({ dbPath });
      const view = second.engine.view(run.id)!;
      expect(view.status).not.toBe("launching");
      expect(view.slots.map((s) => s.status)).toEqual(["running", "running", "error"]);
      expect(view.slots[2]!.error).toContain("restarted");
      expect(view.slots[0]!.forkedSandboxId).toBe(run.slots[0]!.forkedSandboxId);
      expect(view.liveForkCount).toBe(2);
      second.db.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Zero-Spend graceful degradation", () => {
  it("returns 403 for fork mode and runs 3 conversations on the one sandbox when sandbox.fork is unticked", async () => {
    const ctx = makeApp();
    const { cookie, client } = await signIn(ctx, { untick: ["sandbox.fork"] });
    const fork = vi.spyOn(BoatClient.prototype, "forkSandbox");
    const limits = vi.spyOn(BoatClient.prototype, "getLimits");

    const session = await call<SessionInfo>(ctx, cookie, "GET", "/api/session");
    expect(session.json.capabilities.isZeroSpend).toBe(true);
    expect(session.json.capabilities.canForkSandbox).toBe(false);
    expect(session.json.missingScopes).toEqual(["sandbox.fork"]);

    const denied = await call<{ ok: boolean; code: string; details: Record<string, unknown> }>(
      ctx,
      cookie,
      "POST",
      "/api/multiverse/runs",
      { baseSandboxId: BASE, prompt: PROMPT, mode: "fork", harnesses: THREE, confirmCost: true }
    );
    expect(denied.status).toBe(403);
    expect(denied.json).toMatchObject({
      ok: false,
      code: "scope_missing",
      details: { requiredScope: "sandbox.fork", fallbackMode: "conversations" },
    });
    expect(fork).not.toHaveBeenCalled();
    expect(limits).not.toHaveBeenCalled();

    const sandboxesBefore = (await client.listSandboxes()).sandboxes.map((s) => s.id).sort();
    const run = await launch(ctx, cookie, { mode: "conversations" });

    expect(run.mode).toBe("conversations");
    expect(run.liveForkCount).toBe(0);
    expect(run.slots).toHaveLength(3);
    for (const slot of run.slots) {
      expect(slot.status).toBe("running");
      expect(slot.sandboxId).toBe(BASE);
      expect(slot.forkedSandboxId).toBeNull();
      expect(slot.expiresAt).toBeNull();
    }
    expect(new Set(run.slots.map((s) => s.conversationId)).size).toBe(3);

    // $0 extra: no fork call, no new sandbox, and the account's running count is unchanged.
    expect(fork).not.toHaveBeenCalled();
    expect((await client.listSandboxes()).sandboxes.map((s) => s.id).sort()).toEqual(sandboxesBefore);
    expect((await client.getLimits()).activeSandboxes).toBe(2);

    // All three harnesses got the prompt on the base sandbox, each in its own conversation.
    const events = await client.listEvents(BASE);
    if (events.notModified) throw new Error("expected events");
    const prompts = events.events.filter((e) => e.type === "prompt" && e.data?.prompt === PROMPT);
    expect(prompts.map((e) => e.data?.provider).sort()).toEqual(["claude-code", "codex", "kimi"]);
    expect(prompts.map((e) => e.conversationId).sort()).toEqual(
      run.slots.map((s) => s.conversationId!).sort()
    );

    // Crowning here only records the winner.
    const crown = await call<CrownResponse>(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, {
      winnerSlotId: run.slots[2]!.id,
    });
    expect(crown.status).toBe(200);
    expect(crown.json.reapedIds).toEqual([]);
    expect(crown.json.reapSkippedReason).toBe("conversations_mode");
    expect(crown.json.winnerSandboxId).toBe(BASE);
    expect(crown.json.run.slots.map((s) => s.displayStatus)).toEqual(["running", "running", "winner"]);
    expect(await exists(client, BASE)).toBe(true);
  });

  it("needs agent.prompt in either mode", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx, { untick: ["agent.prompt"] });
    for (const mode of ["fork", "conversations"]) {
      const res = await call<{ code: string; details: { requiredScope: string } }>(
        ctx,
        cookie,
        "POST",
        "/api/multiverse/runs",
        { baseSandboxId: BASE, prompt: PROMPT, mode, harnesses: THREE, confirmCost: true }
      );
      expect(res.status).toBe(403);
      expect(res.json.details.requiredScope).toBe("agent.prompt");
    }
  });

  it("interrupts only the chosen harness's conversation", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx, { untick: ["sandbox.fork"] });
    const interrupt = vi.spyOn(BoatClient.prototype, "interruptSandbox");
    const run = await launch(ctx, cookie, { mode: "conversations" });
    const target = run.slots[1]!;

    const res = await call<{ slot: RunView["slots"][0]; run: RunView }>(
      ctx,
      cookie,
      "POST",
      `/api/multiverse/runs/${run.id}/slots/${target.id}/interrupt`
    );
    expect(res.status).toBe(200);
    expect(interrupt).toHaveBeenCalledWith(BASE, target.conversationId);
    expect(res.json.slot.status).toBe("interrupted");
    expect(res.json.slot.finishedAt).toBeTruthy();
    expect(res.json.run.slots.map((s) => s.status)).toEqual(["running", "interrupted", "running"]);

    const again = await call<{ code: string }>(
      ctx,
      cookie,
      "POST",
      `/api/multiverse/runs/${run.id}/slots/${target.id}/interrupt`
    );
    expect(again.status).toBe(409);
    expect(again.json.code).toBe("slot_not_running");
  });
});

describe("On-demand desktop and file tree", () => {
  it("returns an overlay=0 desktop URL for one slot and never puts desktop URLs in run responses", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx);
    const desktop = vi.spyOn(BoatClient.prototype, "getDesktopUrl");

    const created = await call<{ run: RunView }>(ctx, cookie, "POST", "/api/multiverse/runs", {
      baseSandboxId: BASE,
      prompt: PROMPT,
      mode: "fork",
      harnesses: THREE,
      confirmCost: true,
    });
    const run = created.json.run;
    const list = await call(ctx, cookie, "GET", "/api/multiverse/runs");
    const detail = await call(ctx, cookie, "GET", `/api/multiverse/runs/${run.id}`);
    for (const res of [created, list, detail]) {
      assertNoCanaryLeak(res.text, "run response");
      expect(res.text).not.toContain("desktopUrl");
      expect(res.text).not.toContain("stream.html");
    }
    expect(desktop).not.toHaveBeenCalled();

    const slot = run.slots[1]!;
    const res = await call<{ desktopUrl: string; sandboxId: string; provisioning: boolean }>(
      ctx,
      cookie,
      "GET",
      `/api/multiverse/runs/${run.id}/slots/${slot.id}/desktop`
    );
    expect(res.status).toBe(200);
    expect(desktop).toHaveBeenCalledTimes(1);
    expect(desktop).toHaveBeenCalledWith(slot.forkedSandboxId);
    expect(res.json.sandboxId).toBe(slot.forkedSandboxId);
    const url = new URL(res.json.desktopUrl);
    expect(url.searchParams.get("overlay")).toBe("0");
    expect(url.searchParams.get("hostId")).toBe(slot.forkedSandboxId);
    expect(url.hash).toContain("token=");

    // Still nothing in the list after a desktop was opened.
    const listAfter = await call(ctx, cookie, "GET", "/api/multiverse/runs");
    assertNoCanaryLeak(listAfter.text, "run list after desktop");

    // A deleted fork has no desktop.
    await call(ctx, cookie, "POST", `/api/multiverse/runs/${run.id}/crown`, { winnerSlotId: slot.id });
    const gone = await call<{ code: string }>(
      ctx,
      cookie,
      "GET",
      `/api/multiverse/runs/${run.id}/slots/${run.slots[0]!.id}/desktop`
    );
    expect(gone.status).toBe(410);
    expect(gone.json.code).toBe("sandbox_reaped");
  });

  it("returns 403 for the desktop when the desktop scope was unticked", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx, { untick: ["desktop"] });
    const desktop = vi.spyOn(BoatClient.prototype, "getDesktopUrl");
    const run = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    const res = await call<{ ok: boolean; code: string; details: { requiredScope: string } }>(
      ctx,
      cookie,
      "GET",
      `/api/multiverse/runs/${run.id}/slots/${run.slots[0]!.id}/desktop`
    );
    expect(res.status).toBe(403);
    expect(res.json).toMatchObject({ ok: false, code: "scope_missing", details: { requiredScope: "desktop" } });
    assertNoCanaryLeak(res.text, "desktop 403");
    expect(desktop).not.toHaveBeenCalled();
  });

  it("returns the slot's snapshot file tree, and 403 without snapshot.read", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx);
    const run = await forkRun(ctx, cookie, { harnesses: THREE.slice(0, 2) });
    const res = await call<SlotTreeResponse>(
      ctx,
      cookie,
      "GET",
      `/api/multiverse/runs/${run.id}/slots/${run.slots[0]!.id}/tree`
    );
    expect(res.status).toBe(200);
    expect(res.json.sandboxId).toBe(run.slots[0]!.forkedSandboxId);
    expect(res.json.shared).toBe(false);
    expect(res.json.treeAvailable).toBe(true);
    expect(res.json.entries.map((e) => e.path)).toContain("src/pricing.ts");
    // A fresh fork matches what it was forked from.
    expect(res.json.diff).toEqual([]);
    expect(res.json.baseSnapshotId).toBeTruthy();

    const ctx2 = makeApp();
    const denied = await signIn(ctx2, { untick: ["snapshot.read"] });
    const run2 = await forkRun(ctx2, denied.cookie, { harnesses: THREE.slice(0, 2) });
    const res2 = await call<{ code: string }>(
      ctx2,
      denied.cookie,
      "GET",
      `/api/multiverse/runs/${run2.id}/slots/${run2.slots[0]!.id}/tree`
    );
    expect(res2.status).toBe(403);
    expect(res2.json.code).toBe("scope_missing");
  });
});

describe("Live race stream", () => {
  it("subscribes once to the shared sandbox in conversations mode and routes events to the right slot", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx, { untick: ["sandbox.fork"] });
    const subscribe = vi.spyOn(ctx.hub, "subscribe");
    const run = await launch(ctx, cookie, { mode: "conversations" });

    const { msgs, eventNames } = await readStream(ctx, cookie, run.id, (seen) => {
      const promptsSeen = new Set(
        seen.flatMap((m) => {
          if (m.type === "slot_event" && m.event.type === "prompt") return [m.slotId];
          if (m.type === "run_snapshot") {
            return Object.entries(m.events)
              .filter(([, evs]) => evs.some((e) => e.type === "prompt"))
              .map(([slotId]) => slotId);
          }
          return [];
        })
      );
      const responded = new Set(
        seen.flatMap((m) => (m.type === "slot_event" && m.event.type === "response" ? [m.slotId] : []))
      );
      return promptsSeen.size === 3 && responded.size === 3;
    });

    // Three slots, one sandbox, one upstream subscription.
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(subscribe.mock.calls[0]![1]).toBe(BASE);

    expect(eventNames[0]).toBe("snapshot");
    const first = msgs[0]!;
    if (first.type !== "run_snapshot") throw new Error("expected a snapshot first");
    expect(first.run.id).toBe(run.id);
    expect(Object.keys(first.events).sort()).toEqual(run.slots.map((s) => s.id).sort());

    // Every frame uses an event name @suite/ui's useEventStream listens for.
    expect(new Set(eventNames)).toEqual(new Set(["snapshot", "slot", "status"]));

    // An event only ever reaches the slot whose conversation it belongs to,
    // and the sandbox's older history reaches nobody.
    const bySlot = new Map(run.slots.map((s) => [s.id, s]));
    const slotEvents = msgs.filter((m) => m.type === "slot_event");
    expect(slotEvents.length).toBeGreaterThanOrEqual(3);
    for (const m of slotEvents) {
      if (m.type !== "slot_event") continue;
      const slot = bySlot.get(m.slotId)!;
      expect(m.event.conversationId).toBe(slot.conversationId);
      expect(m.provider).toBe(slot.provider);
      expect(m.sandboxId).toBe(BASE);
      expect(m.runId).toBe(run.id);
      expect(m.event.id).not.toContain("seed");
    }
    for (const evs of Object.values(first.events)) {
      expect(evs.every((e) => !e.id.includes("seed"))).toBe(true);
    }

    const status = msgs.find((m) => m.type === "slot_status");
    if (status?.type !== "slot_status") throw new Error("expected a slot_status");
    expect(status.slot.eventCount).toBeGreaterThan(0);
  });

  it("streams a fork race from launch to finish and records the result", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx);
    const subscribe = vi.spyOn(ctx.hub, "subscribe");
    // These three finish soonest in the simulator (about 7.5s to 8.5s).
    const harnesses = [{ provider: "opencode" }, { provider: "kimi" }, { provider: "pi" }];
    const created = await call<{ run: RunView }>(ctx, cookie, "POST", "/api/multiverse/runs", {
      baseSandboxId: BASE,
      prompt: PROMPT,
      mode: "fork",
      harnesses,
      confirmCost: true,
      wait: false,
    });
    expect(created.status).toBe(202);
    const runId = created.json.run.id;

    const { msgs, eventNames } = await readStream(
      ctx,
      cookie,
      runId,
      (seen) => {
        const last = [...seen].reverse().find((m) => m.type === "run_updated");
        return last?.type === "run_updated" && last.run.status === "finished";
      },
      20_000
    );

    expect(eventNames[0]).toBe("snapshot");
    expect(new Set(eventNames)).toEqual(new Set(["snapshot", "slot", "status", "message"]));

    // One subscription per fork, opened as each fork appeared.
    const final = await call<{ run: RunView }>(ctx, cookie, "GET", `/api/multiverse/runs/${runId}`);
    const forkIds = final.json.run.slots.map((s) => s.forkedSandboxId!);
    expect(subscribe.mock.calls.map((c) => c[1]).sort()).toEqual([...forkIds].sort());

    // The stream showed each slot go forking -> running -> done.
    for (const slot of final.json.run.slots) {
      const seen = msgs.flatMap((m) => (m.type === "slot_status" && m.slotId === slot.id ? [m.slot.status] : []));
      expect(seen).toContain("running");
      expect(seen[seen.length - 1]).toBe("done");
      const events = msgs.flatMap((m) => (m.type === "slot_event" && m.slotId === slot.id ? [m.event] : []));
      expect(events.some((e) => e.type === "prompt")).toBe(true);
      expect(events.some((e) => e.type === "response" && e.data?.is_streaming === false)).toBe(true);
      expect(events.every((e) => e.data?.provider === slot.provider)).toBe(true);
    }

    expect(final.json.run.status).toBe("finished");
    for (const slot of final.json.run.slots) {
      expect(slot.status).toBe("done");
      expect(slot.displayStatus).toBe("done");
      expect(slot.eventCount).toBe(4);
      expect(slot.finishedAt).toBeGreaterThan(slot.startedAt!);
      expect(slot.elapsedMs).toBeGreaterThan(6000);
      expect(slot.elapsedMs).toBeLessThan(12_000);
    }
    // opencode is the quickest harness in the simulator.
    const elapsed = final.json.run.slots.map((s) => s.elapsedMs!);
    expect(elapsed[0]).toBeLessThan(elapsed[1]!);

    // The finished turn shows up as a diff against what the run started from.
    const tree = await call<SlotTreeResponse>(
      ctx,
      cookie,
      "GET",
      `/api/multiverse/runs/${runId}/slots/${final.json.run.slots[0]!.id}/tree`
    );
    const added = tree.json.diff!.filter((d) => d.change === "added").map((d) => d.path);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/^src\/opencode-/);
    expect(tree.json.diff!.find((d) => d.path === "src/pricing.ts")?.change).toBe("modified");

    // A late viewer gets the whole finished race in the first frame.
    const replay = await readStream(ctx, cookie, runId, (seen) => seen.length >= 1);
    const snap = replay.msgs[0]!;
    if (snap.type !== "run_snapshot") throw new Error("expected a snapshot");
    expect(snap.run.status).toBe("finished");
    for (const slot of snap.run.slots) expect(snap.events[slot.id]).toHaveLength(4);
  }, 30_000);

  it("picks up a finished race from a plain GET, with no stream open", async () => {
    const ctx = makeApp();
    const { cookie } = await signIn(ctx, { untick: ["sandbox.fork"] });
    const run = await launch(ctx, cookie, {
      mode: "conversations",
      harnesses: [{ provider: "opencode" }, { provider: "pi" }],
    });
    await vi.waitFor(
      async () => {
        const got = await call<{ runs: RunView[] }>(ctx, cookie, "GET", "/api/multiverse/runs");
        const mine = got.json.runs.find((r) => r.id === run.id)!;
        expect(mine.status).toBe("finished");
        expect(mine.slots.map((s) => s.status)).toEqual(["done", "done"]);
        expect(mine.slots.map((s) => s.eventCount)).toEqual([4, 4]);
      },
      { timeout: 15_000, interval: 1000 }
    );
  }, 20_000);
});

describe("Event bookkeeping", () => {
  const slot = { conversation_id: "c1", prompt_id: "p1", forked_at: 1_000_000 };

  it("matches events to a slot by conversation or prompt, and by time only for a fork", () => {
    const ev = (over: Record<string, unknown>) =>
      ({ id: "e", type: "response", timestamp: 1_000_500, ...over }) as never;
    expect(eventBelongsToSlot(ev({ conversationId: "c1" }), slot, "conversations")).toBe(true);
    expect(eventBelongsToSlot(ev({ taskId: "p1", conversationId: null }), slot, "conversations")).toBe(true);
    expect(eventBelongsToSlot(ev({ id: "p1" }), slot, "conversations")).toBe(true);
    expect(eventBelongsToSlot(ev({ conversationId: "c2" }), slot, "conversations")).toBe(false);
    // A fork is the slot's own sandbox: new events count, inherited history does not.
    expect(eventBelongsToSlot(ev({ conversationId: "c2" }), slot, "fork")).toBe(true);
    expect(eventBelongsToSlot(ev({ conversationId: "c2", timestamp: 500_000 }), slot, "fork")).toBe(false);
  });

  it("derives running, done and error from the events", () => {
    const prompt = { id: "p1", type: "prompt", timestamp: 10, conversationId: "c1", data: { status: "running" } };
    const streaming = { id: "r1", type: "response", timestamp: 20, data: { is_streaming: true } };
    const final = { id: "r2", type: "response", timestamp: 30, data: { is_streaming: false } };

    expect(deriveProgress([], "p1").phase).toBe("running");
    expect(deriveProgress([prompt, streaming], "p1")).toMatchObject({
      phase: "running",
      promptAt: 10,
      lastEventAt: 20,
      conversationId: "c1",
    });
    expect(deriveProgress([prompt, streaming, final], "p1").phase).toBe("done");
    // More streaming after a "final" message means the turn is still going.
    expect(deriveProgress([prompt, final, { ...streaming, id: "r3", timestamp: 40 }], "p1").phase).toBe("running");
    expect(deriveProgress([{ ...prompt, data: { status: "finished" } }, streaming], "p1").phase).toBe("done");
    const failed = deriveProgress([{ ...prompt, data: { status: "failed" } }], "p1");
    expect(failed.phase).toBe("error");
    expect(failed.errorMessage).toContain("failed");
  });
});

describe("Production static serving", () => {
  it("serves the built frontend with a single-page fallback and keeps API 404s as JSON", async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), "mv-dist-"));
    fs.mkdirSync(path.join(dist, "assets"));
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Multiverse</title>");
    fs.writeFileSync(path.join(dist, "assets", "app.js"), "console.log('arena')");
    try {
      const app = new Hono();
      app.get("/api/health", (c) => c.json({ ok: true }));
      attachStaticFrontend(app, dist);

      const root = await app.request("/");
      expect(root.status).toBe(200);
      expect(await root.text()).toContain("<title>Multiverse</title>");

      const asset = await app.request("/assets/app.js");
      expect(asset.status).toBe(200);
      expect(await asset.text()).toBe("console.log('arena')");

      const deep = await app.request("/runs/abc123");
      expect(deep.status).toBe(200);
      expect(deep.headers.get("content-type")).toContain("text/html");
      expect(await deep.text()).toContain("<title>Multiverse</title>");

      expect((await app.request("/api/health")).status).toBe(200);
      const unknown = await app.request("/api/nope");
      expect(unknown.status).toBe(404);
      expect(((await unknown.json()) as { code: string }).code).toBe("not_found");
      expect((await app.request("/auth/nope")).status).toBe(404);
    } finally {
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });
});
