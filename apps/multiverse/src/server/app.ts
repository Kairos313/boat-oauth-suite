import crypto from "node:crypto";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  appendOverlayZero,
  type BoatLimits,
  type BoatScope,
  type BoatSnapshotSummary,
  isValidSandboxId,
  SANDBOX_HOURLY_USD,
} from "@suite/boat-core";
import {
  BoatApiError,
  type BoatAppContext,
  type BoatClient,
  type ConnectionRow,
  createBoatApp,
  type CreateBoatAppConfig,
} from "@suite/boat-core/server";
import {
  ARENA_PROVIDERS,
  type CrownResponse,
  FORK_SIZE,
  FORK_TTL_SECONDS,
  type HarnessEntry,
  isArenaProvider,
  MAX_PROMPT_CHARS,
  MAX_SLOTS,
  MIN_SLOTS,
  type MultiverseConfig,
  type ReapAllResponse,
  type RunMode,
  type SlotTreeResponse,
  SSE_EVENT_NAME,
  type StreamMessage,
  type TreeDiffEntry,
} from "../shared/types.ts";
import { type EngineSettings, type OrphanReapReport, RunEngine } from "./engine.ts";
import { MULTIVERSE_MIGRATIONS, MultiverseStore, type RunRow, type SlotRow, toSlotView } from "./store.ts";

export const MULTIVERSE_APP_NAME = "Multiverse";
export const MULTIVERSE_APP_SLUG = "multiverse";

export const MULTIVERSE_SCOPES: BoatScope[] = [
  "account.read",
  "sandbox.read",
  "sandbox.fork",
  "sandbox.stop",
  "sandbox.delete-own",
  "agent.prompt",
  "desktop",
  "snapshot.read",
];

export interface MultiverseAppOverrides
  extends Partial<
    Pick<
      CreateBoatAppConfig,
      | "dbPath"
      | "allowDemo"
      | "clientId"
      | "clientSecret"
      | "redirectUri"
      | "boatOrigin"
      | "allowedOrigins"
      | "encKeyHex"
      | "liveFetch"
    >
  > {
  /**
   * App-side ceiling on how many sandboxes the account may have running after
   * a launch. The lower of this and Boat's own limit applies.
   */
  maxConcurrentSandboxes?: number;
  engine?: Partial<EngineSettings>;
}

export interface MultiverseAppContext extends BoatAppContext {
  store: MultiverseStore;
  engine: RunEngine;
  /** Deletes forks past their TTL that were never crowned or cleaned up. */
  reapOrphans: () => Promise<OrphanReapReport>;
}

interface AuthedRequest {
  client: BoatClient;
  connection: ConnectionRow;
  orgId: string | null;
  grantedScopes: BoatScope[];
}

function fail(
  c: Context,
  status: ContentfulStatusCode,
  code: string,
  message: string,
  details?: Record<string, unknown>
) {
  return c.json({ ok: false, code, message, ...(details ? { details } : {}) }, status);
}

type ParsedLaunch =
  | {
      ok: true;
      value: {
        baseSandboxId: string;
        prompt: string;
        mode: RunMode;
        harnesses: HarnessEntry[];
        confirmCost: boolean;
        wait: boolean;
      };
    }
  | { ok: false; message: string; field: string };

export function parseLaunchRequest(raw: unknown): ParsedLaunch {
  const bad = (field: string, message: string): ParsedLaunch => ({ ok: false, field, message });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("body", "Expected a JSON object");
  const body = raw as Record<string, unknown>;

  if (typeof body.baseSandboxId !== "string" || !isValidSandboxId(body.baseSandboxId)) {
    return bad("baseSandboxId", "baseSandboxId must be a sandbox id such as bx_abc123");
  }
  if (typeof body.prompt !== "string" || !body.prompt.trim()) {
    return bad("prompt", "prompt must not be empty");
  }
  if (body.prompt.length > MAX_PROMPT_CHARS) {
    return bad("prompt", `prompt must be at most ${MAX_PROMPT_CHARS} characters`);
  }
  if (body.mode !== "fork" && body.mode !== "conversations") {
    return bad("mode", 'mode must be "fork" or "conversations"');
  }
  if (!Array.isArray(body.harnesses)) return bad("harnesses", "harnesses must be an array");
  if (body.harnesses.length < MIN_SLOTS || body.harnesses.length > MAX_SLOTS) {
    return bad("harnesses", `Pick between ${MIN_SLOTS} and ${MAX_SLOTS} harnesses`);
  }

  const harnesses: HarnessEntry[] = [];
  const seen = new Set<string>();
  for (const entry of body.harnesses) {
    const e = (entry ?? {}) as Record<string, unknown>;
    if (!isArenaProvider(e.provider)) {
      return bad("harnesses", `provider must be one of: ${ARENA_PROVIDERS.join(", ")}`);
    }
    let model: string | null = null;
    if (e.model !== undefined && e.model !== null) {
      if (typeof e.model !== "string" || e.model.length > 120) {
        return bad("harnesses", "model must be a string of at most 120 characters");
      }
      model = e.model.trim() || null;
    }
    const key = `${e.provider}::${model ?? ""}`;
    if (seen.has(key)) return bad("harnesses", `Duplicate harness entry: ${e.provider}`);
    seen.add(key);
    harnesses.push({ provider: e.provider, model });
  }

  return {
    ok: true,
    value: {
      baseSandboxId: body.baseSandboxId,
      prompt: body.prompt.trim(),
      mode: body.mode,
      harnesses,
      confirmCost: body.confirmCost === true,
      wait: body.wait !== false,
    },
  };
}

/** Boat has shipped both spellings of these fields, so accept either. */
export function readCapacity(
  limits: BoatLimits,
  appCap: number | undefined
): { running: number; max: number | null; available: number | null } {
  const loose = limits as BoatLimits & {
    runningSandboxes?: number;
    maxConcurrentSandboxes?: number;
  };
  const running = Number(loose.activeSandboxes ?? loose.runningSandboxes ?? 0) || 0;
  const upstream = loose.maxActiveSandboxes ?? loose.maxConcurrentSandboxes;
  const caps = [upstream, appCap].filter((n): n is number => typeof n === "number" && Number.isFinite(n));
  const max = caps.length > 0 ? Math.min(...caps) : null;
  return { running, max, available: max === null ? null : Math.max(0, max - running) };
}

function diffTrees(
  base: Array<{ path: string; kind: string; size?: number }>,
  current: Array<{ path: string; kind: string; size?: number }>
): TreeDiffEntry[] {
  const files = (list: typeof base) =>
    new Map(list.filter((e) => e.kind !== "dir").map((e) => [e.path, e.size]));
  const before = files(base);
  const after = files(current);
  const out: TreeDiffEntry[] = [];
  for (const [path, size] of after) {
    if (!before.has(path)) out.push({ path, change: "added", size });
    else if (before.get(path) !== size) {
      out.push({ path, change: "modified", size, baseSize: before.get(path) });
    }
  }
  for (const [path, baseSize] of before) {
    if (!after.has(path)) out.push({ path, change: "removed", baseSize });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

function latestSnapshot(snaps: BoatSnapshotSummary[], notAfter?: number): BoatSnapshotSummary | null {
  const done = snaps
    .filter((s) => s.status === "completed")
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.generation - b.generation);
  if (notAfter === undefined) return done[done.length - 1] ?? null;
  const earlier = done.filter((s) => Date.parse(s.createdAt) <= notAfter);
  return earlier[earlier.length - 1] ?? done[0] ?? null;
}

export function createMultiverseApp(overrides: MultiverseAppOverrides = {}): MultiverseAppContext {
  const { maxConcurrentSandboxes: capOverride, engine: engineOverrides, ...boatOverrides } = overrides;
  const envCap = Number(process.env.MULTIVERSE_MAX_CONCURRENT_SANDBOXES);
  const appCap = capOverride ?? (Number.isFinite(envCap) && envCap > 0 ? envCap : undefined);

  const base = createBoatApp({
    appName: MULTIVERSE_APP_NAME,
    appSlug: MULTIVERSE_APP_SLUG,
    requestedScopes: MULTIVERSE_SCOPES,
    dbPath: process.env.MULTIVERSE_DB_PATH ?? ".data/multiverse.sqlite",
    migrationsNamespace: "multiverse",
    migrations: MULTIVERSE_MIGRATIONS,
    clientId: process.env.MULTIVERSE_BOAT_CLIENT_ID || process.env.MULTIVERSE_CLIENT_ID || undefined,
    clientSecret:
      process.env.MULTIVERSE_BOAT_CLIENT_SECRET || process.env.MULTIVERSE_CLIENT_SECRET || undefined,
    redirectUri: process.env.MULTIVERSE_REDIRECT_URI ?? "http://localhost:3003/auth/boat/callback",
    ...boatOverrides,
  });
  const { app, db, hub, tokenManager, getBoatClient, getBoatClientByConnection } = base;

  const settings: EngineSettings = {
    forkPacingMs: 150,
    forkTtlSeconds: FORK_TTL_SECONDS,
    forkReadyTimeoutMs: 90_000,
    forkReadyPollMs: 1500,
    retryBaseMs: 1000,
    streamResyncMs: 8000,
    now: () => Date.now(),
    ...engineOverrides,
  };
  const store = new MultiverseStore(db);
  store.failInterruptedLaunches(settings.now());
  const engine = new RunEngine({
    store,
    hub,
    tokenManager,
    getClient: getBoatClientByConnection,
    settings,
  });

  const requireAuth = (c: Context): AuthedRequest | Response => {
    const auth = getBoatClient(c);
    if (!auth) return fail(c, 401, "unauthorized", "Sign in first");
    return auth;
  };

  /**
   * Loads a run the caller owns. A run someone else owns answers 404, the same
   * as one that does not exist. Run calls use the org the run was started in.
   */
  const requireRun = (
    c: Context
  ): { auth: AuthedRequest; run: RunRow; client: BoatClient } | Response => {
    const auth = requireAuth(c);
    if (auth instanceof Response) return auth;
    const run = store.getRun(c.req.param("runId") ?? "");
    if (!run || run.connection_id !== auth.connection.id) {
      return fail(c, 404, "run_not_found", "Run not found");
    }
    return { auth, run, client: getBoatClientByConnection(auth.connection.id, run.org_id) };
  };

  const requireSlot = (
    c: Context
  ): { auth: AuthedRequest; run: RunRow; client: BoatClient; slot: SlotRow } | Response => {
    const found = requireRun(c);
    if (found instanceof Response) return found;
    const slot = store.getSlot(found.run.id, c.req.param("slotId") ?? "");
    if (!slot) return fail(c, 404, "slot_not_found", "Slot not found");
    return { ...found, slot };
  };

  const missingScope = (c: Context, scope: BoatScope, message: string, extra?: Record<string, unknown>) =>
    fail(c, 403, "scope_missing", message, { requiredScope: scope, ...extra });

  // --- Static facts the launcher needs ---

  app.get("/api/multiverse/config", (c) => {
    const body: MultiverseConfig = {
      ok: true,
      providers: [...ARENA_PROVIDERS],
      minSlots: MIN_SLOTS,
      maxSlots: MAX_SLOTS,
      forkSize: FORK_SIZE,
      forkTtlSeconds: settings.forkTtlSeconds,
      forkHourlyUsd: SANDBOX_HOURLY_USD[FORK_SIZE],
      maxConcurrentSandboxes: appCap ?? null,
    };
    return c.json(body);
  });

  // --- Runs ---

  app.get("/api/multiverse/runs", async (c) => {
    const auth = requireAuth(c);
    if (auth instanceof Response) return auth;
    const runs = store.listRuns(auth.connection.id);

    // Bring the newest still-racing runs up to date; older ones stay as stored.
    const racing = runs
      .filter((r) => store.listSlots(r.id).some((s) => s.status === "running" && !s.reaped))
      .slice(0, 3);
    await Promise.allSettled(racing.map((r) => engine.refreshRun(r.id)));

    return c.json({ ok: true, runs: runs.map((r) => engine.view(r.id)).filter(Boolean) });
  });

  app.post("/api/multiverse/runs", async (c) => {
    const auth = requireAuth(c);
    if (auth instanceof Response) return auth;

    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return fail(c, 400, "invalid_json", "Request body must be JSON");
    }
    const parsed = parseLaunchRequest(raw);
    if (!parsed.ok) return fail(c, 400, "invalid_request", parsed.message, { field: parsed.field });
    const req = parsed.value;
    const count = req.harnesses.length;
    const scopes = new Set(auth.grantedScopes);

    if (!scopes.has("agent.prompt")) {
      return missingScope(c, "agent.prompt", "Multiverse needs the agent.prompt permission to start harnesses");
    }

    if (req.mode === "fork") {
      if (!scopes.has("sandbox.fork")) {
        return missingScope(
          c,
          "sandbox.fork",
          "Isolated Forks needs the sandbox.fork permission, which was not granted. Zero-Spend Conversations mode works without it.",
          { fallbackMode: "conversations" }
        );
      }
      if (!req.confirmCost) {
        return fail(
          c,
          400,
          "cost_confirmation_required",
          `This forks ${count} ${FORK_SIZE} sandboxes billed to your account. Send confirmCost: true to proceed.`,
          {
            forkCount: count,
            size: FORK_SIZE,
            ttlSeconds: settings.forkTtlSeconds,
            estimatedHourlyUsd: Number((count * SANDBOX_HOURLY_USD[FORK_SIZE]).toFixed(4)),
          }
        );
      }
      const limits = await auth.client.getLimits();
      const cap = readCapacity(limits, appCap);
      if (limits.canStart === false || (cap.max !== null && cap.running + count > cap.max)) {
        return fail(
          c,
          409,
          "capacity_exceeded",
          cap.max === null
            ? "Your account cannot start sandboxes right now"
            : `${cap.running} of ${cap.max} sandboxes are already running, so ${count} more will not fit. Pick ${cap.available} or fewer, or use Zero-Spend Conversations mode.`,
          { running: cap.running, max: cap.max, requested: count, available: cap.available }
        );
      }
    }

    if (scopes.has("sandbox.read")) {
      try {
        await auth.client.getSandbox(req.baseSandboxId);
      } catch (err) {
        if (err instanceof BoatApiError && err.status === 404) {
          return fail(c, 404, "sandbox_not_found", `Sandbox ${req.baseSandboxId} was not found`);
        }
        throw err;
      }
    }

    const runId = `r${crypto.randomBytes(10).toString("hex")}`;
    store.createRun(
      {
        id: runId,
        connection_id: auth.connection.id,
        org_id: auth.orgId,
        base_sandbox_id: req.baseSandboxId,
        prompt: req.prompt,
        mode: req.mode,
        created_at: settings.now(),
      },
      req.harnesses.map((h, idx) => ({
        id: `${runId}-s${idx}`,
        idx,
        provider: h.provider,
        model: h.model ?? null,
        status: req.mode === "fork" ? "forking" : "pending",
        // Conversations share the base sandbox; a fork slot gets its own once forked.
        sandbox_id: req.mode === "fork" ? null : req.baseSandboxId,
      }))
    );

    const launching = engine.launch(runId);
    if (req.wait) await launching;
    return c.json({ ok: true, run: engine.view(runId) }, req.wait ? 201 : 202);
  });

  app.get("/api/multiverse/runs/:runId", async (c) => {
    const found = requireRun(c);
    if (found instanceof Response) return found;
    await engine.refreshRun(found.run.id);
    return c.json({ ok: true, run: engine.view(found.run.id) });
  });

  app.get("/api/multiverse/runs/:runId/stream", (c) => {
    const found = requireRun(c);
    if (found instanceof Response) return found;
    const runId = found.run.id;

    c.header("Cache-Control", "no-store");
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      const queue: StreamMessage[] = [];
      let wake: (() => void) | null = null;
      let open = true;
      const detach = engine.attach(runId, (msg) => {
        queue.push(msg);
        wake?.();
      });
      stream.onAbort(() => {
        open = false;
        wake?.();
      });

      const send = (msg: StreamMessage) =>
        stream.writeSSE({ event: SSE_EVENT_NAME[msg.type], data: JSON.stringify(msg) });

      try {
        await engine.refreshRun(runId, { hydrate: true });
        const run = engine.view(runId);
        if (!run) return;
        // The snapshot already covers everything queued while it was built.
        queue.length = 0;
        await send({ type: "run_snapshot", runId, run, events: engine.snapshotEvents(runId) });

        while (open && !stream.aborted) {
          while (queue.length > 0 && open) await send(queue.shift()!);
          if (!open) break;
          const timedOut = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(true), 15_000);
            wake = () => {
              clearTimeout(timer);
              resolve(false);
            };
          });
          wake = null;
          if (timedOut && open) await stream.write(": keep-alive\n\n");
        }
      } finally {
        detach();
      }
    });
  });

  // --- Per-slot actions ---

  app.get("/api/multiverse/runs/:runId/slots/:slotId/desktop", async (c) => {
    const found = requireSlot(c);
    if (found instanceof Response) return found;
    const { auth, slot, client } = found;
    if (!auth.grantedScopes.includes("desktop")) {
      return missingScope(c, "desktop", "Watching a desktop needs the desktop permission, which was not granted");
    }
    if (!slot.sandbox_id) return fail(c, 409, "slot_has_no_sandbox", "This slot has no sandbox yet");
    if (slot.reaped) return fail(c, 410, "sandbox_reaped", "This slot's sandbox was deleted");

    const res = await client.getDesktopUrl(slot.sandbox_id);
    // The URL carries a session token: hand it to this caller once and store it nowhere.
    c.header("Cache-Control", "no-store");
    return c.json({
      ok: true,
      slotId: slot.id,
      sandboxId: slot.sandbox_id,
      desktopUrl: res.desktopUrl ? appendOverlayZero(res.desktopUrl) : null,
      provisioning: Boolean(res.provisioning) || res.type === "desktop.provisioning",
      mode: res.mode ?? null,
    });
  });

  app.get("/api/multiverse/runs/:runId/slots/:slotId/tree", async (c) => {
    const found = requireSlot(c);
    if (found instanceof Response) return found;
    const { auth, run, slot, client } = found;
    if (!auth.grantedScopes.includes("snapshot.read")) {
      return missingScope(c, "snapshot.read", "Comparing files needs the snapshot.read permission, which was not granted");
    }
    if (!slot.sandbox_id) return fail(c, 409, "slot_has_no_sandbox", "This slot has no sandbox yet");
    if (slot.reaped) return fail(c, 410, "sandbox_reaped", "This slot's sandbox was deleted");

    const empty: SlotTreeResponse = {
      ok: true,
      slotId: slot.id,
      sandboxId: slot.sandbox_id,
      shared: run.mode === "conversations",
      snapshotId: null,
      generation: null,
      createdAt: null,
      treeAvailable: false,
      truncated: false,
      fileCount: 0,
      totalSizeBytes: 0,
      entries: [],
      diff: null,
      baseSnapshotId: null,
    };

    const { snapshots } = await client.listSandboxSnapshots(slot.sandbox_id);
    const latest = latestSnapshot(snapshots);
    if (!latest) return c.json({ ...empty, reason: "No completed snapshot yet" });
    const tree = await client.getSnapshotTree(latest.id);

    // What the run started from: the base sandbox's newest snapshot at launch time.
    let baseSnapshotId: string | null = null;
    let diff: TreeDiffEntry[] | null = null;
    try {
      const baseSnaps =
        slot.sandbox_id === run.base_sandbox_id
          ? snapshots
          : (await client.listSandboxSnapshots(run.base_sandbox_id)).snapshots;
      const baseSnap = latestSnapshot(baseSnaps, run.created_at);
      if (baseSnap) {
        baseSnapshotId = baseSnap.id;
        const baseTree = baseSnap.id === latest.id ? tree : await client.getSnapshotTree(baseSnap.id);
        diff = diffTrees(baseTree.entries ?? [], tree.entries ?? []);
      }
    } catch {
      // The tree is still useful without a comparison.
    }

    const body: SlotTreeResponse = {
      ...empty,
      snapshotId: latest.id,
      generation: latest.generation,
      createdAt: latest.createdAt,
      treeAvailable: tree.treeAvailable !== false,
      truncated: Boolean(tree.truncated),
      fileCount: tree.fileCount ?? 0,
      totalSizeBytes: tree.totalSizeBytes ?? 0,
      entries: tree.entries ?? [],
      diff,
      baseSnapshotId,
      ...(tree.reason ? { reason: tree.reason } : {}),
    };
    return c.json(body);
  });

  app.post("/api/multiverse/runs/:runId/slots/:slotId/interrupt", async (c) => {
    const found = requireSlot(c);
    if (found instanceof Response) return found;
    const { auth, run, slot, client } = found;
    if (!auth.grantedScopes.includes("agent.prompt")) {
      return missingScope(c, "agent.prompt", "Interrupting a harness needs the agent.prompt permission");
    }
    if (!slot.sandbox_id || slot.reaped || slot.status !== "running") {
      return fail(c, 409, "slot_not_running", "This slot is not running");
    }
    // Slots share a sandbox in conversations mode, so an interrupt without a
    // conversation could stop a different harness.
    if (run.mode === "conversations" && !slot.conversation_id) {
      return fail(c, 409, "conversation_unknown", "This slot's conversation is not known yet. Try again in a moment.");
    }

    await client.interruptSandbox(slot.sandbox_id, slot.conversation_id ?? undefined);
    store.updateSlot(slot.id, { status: "interrupted", finished_at: settings.now() });
    engine.publishSlot(run.id, slot.id);
    engine.publishRun(run.id);
    const updated = store.getSlot(run.id, slot.id)!;
    return c.json({ ok: true, slot: toSlotView(updated, settings.now()), run: engine.view(run.id) });
  });

  // --- Outcomes ---

  app.post("/api/multiverse/runs/:runId/crown", async (c) => {
    const found = requireRun(c);
    if (found instanceof Response) return found;

    let body: { winnerSlotId?: unknown; reapLosers?: unknown };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return fail(c, 400, "invalid_json", "Request body must be JSON");
    }
    if (typeof body?.winnerSlotId !== "string") {
      return fail(c, 400, "invalid_request", "winnerSlotId is required", { field: "winnerSlotId" });
    }

    // Read the run again after the await above. From here to crownRun nothing
    // yields, so two crown requests cannot both pass the checks and then
    // delete each other's winner.
    const run = store.getRun(found.run.id);
    if (!run) return fail(c, 404, "run_not_found", "Run not found");
    const winner = store.getSlot(run.id, body.winnerSlotId);
    if (!winner) return fail(c, 404, "slot_not_found", "That slot is not part of this run");
    if (run.launching) return fail(c, 409, "run_launching", "Wait for the launch to finish before crowning");
    if (winner.reaped) return fail(c, 409, "slot_reaped", "That slot's sandbox was already deleted");
    if (run.mode === "fork" && !winner.forked_sandbox_id) {
      return fail(c, 409, "slot_not_crownable", "That slot never got a sandbox, so it cannot win");
    }
    if (run.winner_slot_id && run.winner_slot_id !== winner.id) {
      return fail(c, 409, "already_crowned", "This run already has a winner", {
        winnerSlotId: run.winner_slot_id,
      });
    }

    // Crowning the same winner again is allowed: it retries any deletions that failed.
    if (!run.winner_slot_id) store.crownRun(run.id, winner.id, settings.now());
    engine.publishSlot(run.id, winner.id);

    const wantsReap = body.reapLosers !== false;
    let report = { reapedIds: [] as string[], failedIds: [] as string[], failures: [] as CrownResponse["failures"], skippedIds: [] as string[] };
    if (wantsReap && run.mode === "fork") {
      const losers = store
        .listSlots(run.id)
        .filter((s) => s.id !== winner.id && s.forked_sandbox_id && !s.reaped)
        .map((s) => ({ slotId: s.id, sandboxId: s.forked_sandbox_id! }));
      report = await engine.deleteForks(run, losers);
    } else {
      engine.publishRun(run.id);
    }

    const response: CrownResponse = {
      ok: true,
      run: engine.view(run.id)!,
      winnerSlotId: winner.id,
      winnerSandboxId: run.mode === "fork" ? winner.forked_sandbox_id : winner.sandbox_id,
      ...report,
      reapSkippedReason: !wantsReap ? "not_requested" : run.mode !== "fork" ? "conversations_mode" : null,
    };
    return c.json(response);
  });

  app.post("/api/multiverse/runs/:runId/reap-all", async (c) => {
    const found = requireRun(c);
    if (found instanceof Response) return found;
    const { run } = found;
    if (run.launching) {
      return fail(c, 409, "run_launching", "Wait for the launch to finish, then reap");
    }

    // Catch forks Boat has under this run's label that never got written down.
    const strays = await engine.adoptLabelledForks(run);
    const targets = [
      ...store
        .listSlots(run.id)
        .filter((s) => s.forked_sandbox_id && !s.reaped)
        .map((s) => ({ slotId: s.id as string | null, sandboxId: s.forked_sandbox_id! })),
      ...strays.map((sandboxId) => ({ slotId: null, sandboxId })),
    ];
    const report = await engine.deleteForks(run, targets);

    const response: ReapAllResponse = {
      ok: true,
      run: engine.view(run.id)!,
      baseSandboxId: run.base_sandbox_id,
      ...report,
    };
    return c.json(response);
  });

  return { ...base, store, engine, reapOrphans: () => engine.reapOrphans() };
}
