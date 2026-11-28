import crypto from "node:crypto";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import {
  type BoatSandbox,
  type BoatSavedSnapshot,
  type BoatSavedSnapshotsListResponse,
  type BoatScope,
  generateSavedSnapshotName,
  HARNESS_CATALOG,
  type BoatHarnessProvider,
  isValidSandboxId,
  isValidSavedSnapshotName,
  parseScopeString,
  SANDBOX_HOURLY_USD,
  type SandboxState,
  scrubSecrets,
} from "@suite/boat-core";
import {
  BoatApiError,
  type BoatAppContext,
  type BoatClient,
  type ConnectionRow,
  createBoatApp,
  type CreateBoatAppConfig,
  type HubMessage,
} from "@suite/boat-core/server";
import type {
  Allowance,
  AutoSnapshotInfo,
  BranchInfo,
  BranchesResponse,
  BranchTreeNode,
  CapabilitiesResponse,
  CheckpointInfo,
  CheckpointResponse,
  CheckpointStatus,
  ForkResponse,
  PromptResponse,
  RepromptResult,
  RewindCapabilities,
  SandboxInfo,
  TimelineNode,
  TimelineResponse,
} from "../shared/types.ts";
import { foldTurns } from "../shared/turns.ts";
import { computeSnapshotDiff, DiffError, type DiffLimits, isValidSnapshotId } from "./diff.ts";
import { type BranchRow, type CheckpointRow, REWIND_MIGRATIONS, RewindStore } from "./store.ts";

export const REWIND_APP_NAME = "Rewind";
export const REWIND_APP_SLUG = "rewind";

export const REWIND_SCOPES: BoatScope[] = [
  "account.read",
  "sandbox.read",
  "sandbox.create",
  "sandbox.fork",
  "sandbox.delete-own",
  "agent.prompt",
  "snapshot.read",
  "snapshot.write",
];

export interface RewindAppOverrides extends Partial<CreateBoatAppConfig> {
  /** Delay between saved-checkpoint status polls. */
  checkpointPollIntervalMs?: number;
  /** How long a create/prompt request waits for a checkpoint to become ready before returning `saving`. */
  checkpointWaitMs?: number;
  /** Optional app-level cap on saved checkpoints, applied on top of Boat's included allowance. */
  maxSavedCheckpoints?: number;
  diffLimits?: Partial<DiffLimits>;
  /** Waits before each attempt to prompt a fresh fork that is still booting. */
  repromptRetryDelaysMs?: number[];
}

export interface RewindAppContext extends BoatAppContext {
  store: RewindStore;
}

const MAX_PROMPT_CHARS = 20_000;
const TIMELINE_EVENT_LIMIT = 200;
const FORK_TTL_SECONDS = 1800;

interface Auth {
  client: BoatClient;
  connection: ConnectionRow;
  orgId: string;
  grantedScopes: BoatScope[];
  caps: RewindCapabilities;
}

function httpError(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
): BoatApiError {
  return new BoatApiError({ status, code, message, details });
}

export function computeRewindCapabilities(granted: readonly BoatScope[]): RewindCapabilities {
  const set = new Set<string>(granted);
  const need = (...scopes: BoatScope[]): BoatScope[] => scopes.filter((s) => !set.has(s));
  const missing: RewindCapabilities["missing"] = {
    inspect: need("sandbox.read", "snapshot.read"),
    saveCheckpoint: need("snapshot.write", "snapshot.read"),
    forkCheckpoint: need("sandbox.create", "snapshot.read"),
    forkLatest: need("sandbox.fork"),
    prompt: need("agent.prompt"),
    deleteBranch: set.has("sandbox.delete") || set.has("sandbox.delete-own") ? [] : ["sandbox.delete-own"],
  };
  const can = (key: keyof RewindCapabilities["missing"]) => missing[key].length === 0;
  return {
    canInspect: can("inspect"),
    canSaveCheckpoint: can("saveCheckpoint"),
    canForkCheckpoint: can("forkCheckpoint"),
    canForkLatest: can("forkLatest"),
    canPrompt: can("prompt"),
    canDeleteBranch: can("deleteBranch"),
    readOnly: !can("saveCheckpoint") && !can("forkCheckpoint") && !can("forkLatest"),
    missing,
  };
}

function requireCapability(auth: Auth, key: keyof RewindCapabilities["missing"], action: string): void {
  const missing = auth.caps.missing[key];
  if (missing.length === 0) return;
  throw httpError(
    403,
    "missing_scope",
    `Rewind cannot ${action}: ${missing.join(", ")} was not granted on the Boat consent screen.`,
    { requiredScope: missing[0], missingScopes: missing, capability: key }
  );
}

function requireSnapshotRead(auth: Auth, action: string): void {
  if (auth.grantedScopes.includes("snapshot.read")) return;
  throw httpError(403, "missing_scope", `Rewind cannot ${action}: snapshot.read was not granted on the Boat consent screen.`, {
    requiredScope: "snapshot.read",
    missingScopes: ["snapshot.read"],
    capability: "inspect",
  });
}

function toSandboxInfo(s: BoatSandbox): SandboxInfo {
  // Allowlist only: never desktopUrl, url, ip or sshEndpoint.
  return {
    id: s.id,
    name: s.name,
    state: s.state,
    type: s.type,
    labels: s.labels ?? {},
    snapshotAvailable: Boolean(s.snapshotAvailable),
    snapshotCompletedAt: s.snapshotCompletedAt ?? null,
    createdAt: s.createdAt ?? null,
    archiveAfter: s.archiveAfter ?? null,
    ttlSeconds: s.ttlSeconds ?? null,
  };
}

function scrubDeep<T>(value: T): T {
  if (typeof value === "string") return scrubSecrets(value) as T;
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubDeep(v);
    return out as T;
  }
  return value;
}

function normalizeStatus(raw: string | undefined): "saving" | "ready" | "failed" {
  if (raw === "ready" || raw === "completed") return "ready";
  if (raw === "failed" || raw === "error") return "failed";
  return "saving";
}

function parseTime(iso: string | undefined | null, fallback: number): number {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(t) ? t : fallback;
}

function rowToCheckpoint(row: CheckpointRow, status: CheckpointStatus = row.status): CheckpointInfo {
  return {
    name: row.name,
    sandboxId: row.sandbox_id,
    snapshotId: row.snapshot_id,
    label: row.label,
    status,
    kind: row.kind,
    tracked: true,
    forkable: status === "ready",
    promptId: row.prompt_id,
    createdAt: row.created_at,
    sizeBytes: row.size_bytes,
    fileCount: row.file_count,
  };
}

function externalCheckpoint(s: BoatSavedSnapshot, sandboxId: string): CheckpointInfo {
  const status = normalizeStatus(s.status);
  return {
    name: s.name,
    sandboxId,
    snapshotId: s.snapshotId ?? null,
    label: null,
    status,
    kind: "external",
    tracked: false,
    forkable: status === "ready",
    promptId: null,
    createdAt: parseTime(s.createdAt, 0),
    sizeBytes: s.sizeBytes ?? null,
    fileCount: s.fileCount ?? null,
  };
}

function rowToBranch(row: BranchRow, state: SandboxState | null): BranchInfo {
  return {
    id: row.id,
    sandboxId: row.sandbox_id,
    sandboxName: row.sandbox_name,
    parentSandboxId: row.parent_sandbox_id,
    mode: row.mode,
    checkpointName: row.checkpoint_name,
    provider: row.provider,
    model: row.model,
    prompt: row.prompt,
    promptId: row.prompt_id,
    conversationId: row.conversation_id,
    status: row.status,
    state: row.status === "deleted" ? null : state,
    tracked: true,
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}

/** A branch Rewind made elsewhere (another machine, a wiped DB), recovered from its Boat labels. */
function labelBranch(s: BoatSandbox): BranchInfo | null {
  const parent = s.labels?.["rw-parent"];
  if (s.labels?.app !== REWIND_APP_SLUG || !parent || !isValidSandboxId(parent)) return null;
  const checkpoint = s.labels["rw-checkpoint"] ?? null;
  return {
    id: `label:${s.id}`,
    sandboxId: s.id,
    sandboxName: s.name,
    parentSandboxId: parent,
    mode: checkpoint ? "checkpoint" : "latest",
    checkpointName: checkpoint,
    provider: null,
    model: null,
    prompt: null,
    promptId: null,
    conversationId: null,
    status: "active",
    state: s.state,
    tracked: false,
    createdAt: parseTime(s.createdAt, 0),
    deletedAt: null,
  };
}

function buildBranchTree(
  branches: BranchInfo[],
  live: Map<string, BoatSandbox> | null
): BranchTreeNode[] {
  const active = branches.filter((b) => b.status === "active");
  const byParent = new Map<string, BranchInfo[]>();
  for (const b of active) {
    const list = byParent.get(b.parentSandboxId) ?? [];
    list.push(b);
    byParent.set(b.parentSandboxId, list);
  }
  const childIds = new Set(active.map((b) => b.sandboxId));
  const build = (sandboxId: string, branch: BranchInfo | null, seen: Set<string>): BranchTreeNode => {
    const liveSandbox = live?.get(sandboxId);
    const next = new Set(seen).add(sandboxId);
    return {
      sandboxId,
      name: liveSandbox?.name ?? branch?.sandboxName ?? null,
      state: liveSandbox?.state ?? branch?.state ?? null,
      isRoot: branch === null,
      branch,
      children: (byParent.get(sandboxId) ?? [])
        .filter((child) => !next.has(child.sandboxId))
        .map((child) => build(child.sandboxId, child, next)),
    };
  };
  const rootIds = Array.from(new Set(active.map((b) => b.parentSandboxId))).filter((id) => !childIds.has(id));
  return rootIds.map((id) => build(id, null, new Set()));
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createRewindApp(overrides: RewindAppOverrides = {}): RewindAppContext {
  const {
    checkpointPollIntervalMs = 1000,
    checkpointWaitMs = 8000,
    maxSavedCheckpoints,
    diffLimits,
    repromptRetryDelaysMs = [0, 750, 1500, 3000],
    ...coreOverrides
  } = overrides;

  const ctx = createBoatApp({
    appName: REWIND_APP_NAME,
    appSlug: REWIND_APP_SLUG,
    requestedScopes: REWIND_SCOPES,
    dbPath: process.env.REWIND_DB_PATH ?? ".data/rewind.sqlite",
    migrationsNamespace: "rewind",
    migrations: REWIND_MIGRATIONS,
    clientId: process.env.REWIND_BOAT_CLIENT_ID ?? process.env.REWIND_CLIENT_ID ?? process.env.BOAT_CLIENT_ID,
    clientSecret:
      process.env.REWIND_BOAT_CLIENT_SECRET ?? process.env.REWIND_CLIENT_SECRET ?? process.env.BOAT_CLIENT_SECRET,
    redirectUri: process.env.REWIND_REDIRECT_URI ?? "http://localhost:3002/auth/boat/callback",
    ...coreOverrides,
  });
  const { app } = ctx;
  const store = new RewindStore(ctx.db);

  const authenticate = (c: Context): Auth => {
    const found = ctx.getBoatClient(c);
    if (!found) throw httpError(401, "unauthorized", "Sign in with Boat to use Rewind.");
    const grantedScopes = parseScopeString(found.connection.scopes);
    return {
      client: found.client,
      connection: found.connection,
      orgId: found.orgId ?? "personal",
      grantedScopes,
      caps: computeRewindCapabilities(grantedScopes),
    };
  };

  const sandboxParam = (c: Context): string => {
    const id = c.req.param("id") ?? "";
    if (!isValidSandboxId(id)) throw httpError(400, "invalid_sandbox_id", "Invalid sandbox id");
    return id;
  };

  const readJson = async (c: Context): Promise<Record<string, unknown>> => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw httpError(400, "invalid_json", "Request body must be JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw httpError(400, "invalid_json", "Request body must be a JSON object");
    }
    return body as Record<string, unknown>;
  };

  const parseHarness = (body: Record<string, unknown>): { provider?: BoatHarnessProvider; model?: string } => {
    let provider: BoatHarnessProvider | undefined;
    if (body.provider !== undefined && body.provider !== null && body.provider !== "") {
      if (typeof body.provider !== "string" || !Object.hasOwn(HARNESS_CATALOG, body.provider)) {
        throw httpError(400, "invalid_provider", "Unknown agent harness", {
          allowed: Object.keys(HARNESS_CATALOG),
        });
      }
      provider = body.provider as BoatHarnessProvider;
    }
    let model: string | undefined;
    if (body.model !== undefined && body.model !== null && body.model !== "") {
      if (typeof body.model !== "string" || body.model.length > 200) {
        throw httpError(400, "invalid_model", "model must be a string of at most 200 characters");
      }
      model = body.model.trim() || undefined;
    }
    return { provider, model };
  };

  const parsePrompt = (raw: unknown, required: boolean): string | null => {
    if (raw === undefined || raw === null || raw === "") {
      if (required) throw httpError(400, "prompt_required", "Prompt is required");
      return null;
    }
    if (typeof raw !== "string") throw httpError(400, "invalid_prompt", "prompt must be a string");
    const prompt = raw.trim();
    if (!prompt) {
      if (required) throw httpError(400, "prompt_required", "Prompt is required");
      return null;
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      throw httpError(400, "prompt_too_long", `Prompt must be at most ${MAX_PROMPT_CHARS} characters`);
    }
    return prompt;
  };

  const toAllowance = (list: BoatSavedSnapshotsListResponse): Allowance | null => {
    const used = list.allowance?.used ?? list.snapshots.length;
    const included = list.allowance?.included;
    const max =
      included !== undefined && maxSavedCheckpoints !== undefined
        ? Math.min(included, maxSavedCheckpoints)
        : (included ?? maxSavedCheckpoints);
    if (max === undefined) return null;
    return {
      used,
      max,
      remaining: Math.max(0, max - used),
      extra: list.allowance?.extra ?? Math.max(0, used - max),
    };
  };

  /** Reads the checkpoint from Boat once and mirrors its status into rw_checkpoint. */
  const refreshCheckpoint = async (auth: Auth, name: string): Promise<BoatSavedSnapshot | null> => {
    try {
      const { snapshot } = await auth.client.getSavedSnapshot(name);
      store.updateCheckpoint(auth.connection.id, name, {
        status: normalizeStatus(snapshot.status),
        snapshotId: snapshot.snapshotId ?? null,
        sizeBytes: snapshot.sizeBytes ?? null,
        fileCount: snapshot.fileCount ?? null,
      });
      return snapshot;
    } catch (err) {
      if (err instanceof BoatApiError && err.status === 404) {
        store.updateCheckpoint(auth.connection.id, name, { status: "failed" });
        return null;
      }
      throw err;
    }
  };

  const saveCheckpoint = async (
    auth: Auth,
    sandboxId: string,
    opts: { name?: string; label: string | null; kind: CheckpointRow["kind"]; wait: boolean }
  ): Promise<{ checkpoint: CheckpointInfo; allowance: Allowance | null }> => {
    const name = opts.name ?? generateSavedSnapshotName(sandboxId);
    if (!isValidSavedSnapshotName(name)) {
      throw httpError(
        400,
        "invalid_snapshot_name",
        "Checkpoint names are 1-63 chars of a-z, 0-9 and '-', start with a letter or digit, and cannot be a reserved word."
      );
    }

    const saved = await auth.client.listSavedSnapshots();
    if (saved.snapshots.some((s) => s.name === name) || store.getCheckpoint(auth.connection.id, name)) {
      throw httpError(409, "checkpoint_exists", `A saved checkpoint named '${name}' already exists`);
    }
    const allowance = toAllowance(saved);
    if (allowance && allowance.remaining <= 0) {
      throw httpError(
        409,
        "checkpoint_allowance_exhausted",
        `Saved checkpoint allowance is used up (${allowance.used} / ${allowance.max}). Delete one in Boat to save another.`,
        { allowance }
      );
    }

    const res = await auth.client.saveSavedSnapshot(sandboxId, name);
    const now = Date.now();
    store.insertCheckpoint({
      connection_id: auth.connection.id,
      name,
      org_id: auth.orgId,
      sandbox_id: sandboxId,
      snapshot_id: res.snapshot?.snapshotId ?? null,
      label: opts.label,
      kind: opts.kind,
      prompt_id: null,
      status: normalizeStatus(res.snapshot?.status ?? res.status),
      size_bytes: res.snapshot?.sizeBytes ?? null,
      file_count: res.snapshot?.fileCount ?? null,
      created_at: now,
      updated_at: now,
    });

    if (opts.wait) {
      const deadline = now + checkpointWaitMs;
      for (;;) {
        const snapshot = await refreshCheckpoint(auth, name);
        if (!snapshot || normalizeStatus(snapshot.status) !== "saving") break;
        if (Date.now() + checkpointPollIntervalMs > deadline) break;
        await sleep(checkpointPollIntervalMs);
      }
    }

    const row = store.getCheckpoint(auth.connection.id, name)!;
    return {
      checkpoint: rowToCheckpoint(row),
      allowance: allowance
        ? { ...allowance, used: allowance.used + 1, remaining: Math.max(0, allowance.remaining - 1) }
        : null,
    };
  };

  const promptWithRetry = async (
    auth: Auth,
    sandboxId: string,
    req: { prompt: string; provider?: BoatHarnessProvider; model?: string }
  ): Promise<RepromptResult> => {
    let lastError: unknown = null;
    for (const delay of repromptRetryDelaysMs.length > 0 ? repromptRetryDelaysMs : [0]) {
      if (delay > 0) await sleep(delay);
      try {
        const res = await auth.client.promptSandbox(sandboxId, { ...req, new: true });
        return {
          sent: true,
          promptId: res.promptId,
          conversationId: res.conversationId,
          provider: res.provider,
          model: res.model ?? null,
        };
      } catch (err) {
        lastError = err;
        // Only a fork that is still booting is worth retrying.
        const retryable = err instanceof BoatApiError && [409, 423, 425, 503].includes(err.status);
        if (!retryable) break;
      }
    }
    return {
      sent: false,
      code: lastError instanceof BoatApiError ? lastError.code : "prompt_failed",
      message: scrubSecrets(lastError instanceof Error ? lastError.message : "Could not prompt the fork"),
    };
  };

  /**
   * Boat's snapshot endpoints are addressed by snapshot id alone, so a diff also checks that the
   * sandbox each snapshot belongs to is one this connection can open in its active organization.
   */
  const sandboxAccess = new Map<string, number>();
  const accessKey = (auth: Auth, sandboxId: string) => `${auth.connection.id}:${auth.orgId}:${sandboxId}`;
  const assertSnapshotSandboxAccess = async (auth: Auth, sandboxId: unknown): Promise<void> => {
    if (typeof sandboxId !== "string" || !isValidSandboxId(sandboxId)) return;
    const key = accessKey(auth, sandboxId);
    if ((sandboxAccess.get(key) ?? 0) > Date.now()) return;
    try {
      await auth.client.getSandbox(sandboxId);
    } catch (err) {
      if (err instanceof BoatApiError && err.status === 404) {
        // Same answer as an unknown id, so foreign snapshots cannot be probed for existence.
        throw httpError(404, "snapshot_not_found", "Snapshot not found");
      }
      // Without sandbox.read the sandbox cannot be checked; Boat's own snapshot authorization stands.
      if (err instanceof BoatApiError && err.status === 403) return;
      throw err;
    }
    if (sandboxAccess.size > 5000) sandboxAccess.clear();
    sandboxAccess.set(key, Date.now() + 60_000);
  };

  // --- Capabilities ---

  app.get("/api/rewind/capabilities", (c) => {
    const auth = authenticate(c);
    const granted = new Set<string>(auth.grantedScopes);
    const body: CapabilitiesResponse = {
      ok: true,
      capabilities: auth.caps,
      grantedScopes: auth.grantedScopes,
      missingScopes: REWIND_SCOPES.filter((s) => !granted.has(s)),
    };
    return c.json(body);
  });

  // --- Timeline ---

  app.get("/api/rewind/sandboxes/:id/timeline", async (c) => {
    const auth = authenticate(c);
    const sandboxId = sandboxParam(c);
    const connectionId = auth.connection.id;
    // Boat scopes the token to the user's sandboxes; a foreign id is a 404 here.
    const sandbox = await auth.client.getSandbox(sandboxId);

    const warnings: TimelineResponse["warnings"] = [];
    const soft = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await fn();
      } catch (err) {
        if (err instanceof BoatApiError && err.status === 403) {
          const requiredScope = typeof err.details?.requiredScope === "string" ? err.details.requiredScope : undefined;
          warnings.push({ code: err.code, message: scrubSecrets(err.message), requiredScope });
          return fallback;
        }
        throw err;
      }
    };

    const canReadSnapshots = auth.grantedScopes.includes("snapshot.read");
    if (!canReadSnapshots) {
      warnings.push({
        code: "missing_scope",
        message: "snapshot.read was not granted, so snapshots and checkpoints cannot be listed.",
        requiredScope: "snapshot.read",
      });
    }

    const [snapshotList, savedList, eventPage] = await Promise.all([
      canReadSnapshots ? soft(() => auth.client.listSandboxSnapshots(sandboxId), null) : null,
      canReadSnapshots ? soft(() => auth.client.listSavedSnapshots(), null) : null,
      soft(() => auth.client.listEvents(sandboxId, { sort: "asc", limit: TIMELINE_EVENT_LIMIT }), null),
    ]);

    const events = eventPage && !eventPage.notModified ? eventPage.events.slice(-TIMELINE_EVENT_LIMIT) : [];
    const turns = foldTurns(events);

    const autoSnapshots: AutoSnapshotInfo[] = (snapshotList?.snapshots ?? [])
      .map((s) => ({
        id: s.id,
        sandboxId: s.sandboxId,
        generation: s.generation,
        kind: s.kind ?? null,
        status: s.status,
        createdAt: parseTime(s.createdAt, 0),
        sizeBytes: s.sizeBytes,
        fileCount: s.fileCount,
      }))
      .sort((a, b) => a.generation - b.generation || a.createdAt - b.createdAt);

    // Saved checkpoints: Rewind's own rows merged with what Boat reports for this sandbox.
    const upstream = new Map(
      (savedList?.snapshots ?? [])
        .filter((s) => (s.sourceSandboxId ?? s.sandboxId) === sandboxId)
        .map((s) => [s.name, s])
    );
    const checkpoints: CheckpointInfo[] = [];
    for (const row of store.listCheckpoints(connectionId, sandboxId)) {
      const up = upstream.get(row.name);
      upstream.delete(row.name);
      if (up) {
        const status = normalizeStatus(up.status);
        if (status !== row.status || (up.snapshotId ?? null) !== row.snapshot_id) {
          store.updateCheckpoint(connectionId, row.name, {
            status,
            snapshotId: up.snapshotId ?? null,
            sizeBytes: up.sizeBytes ?? null,
            fileCount: up.fileCount ?? null,
          });
        }
        checkpoints.push(rowToCheckpoint(store.getCheckpoint(connectionId, row.name)!));
      } else if (!savedList) {
        checkpoints.push(rowToCheckpoint(row));
      } else {
        // Boat no longer lists it: deleted elsewhere, or a save that never finished.
        const stillSaving = row.status === "saving" && Date.now() - row.created_at < 120_000;
        checkpoints.push(rowToCheckpoint(row, stillSaving ? "saving" : "missing"));
      }
    }
    for (const up of upstream.values()) checkpoints.push(externalCheckpoint(up, sandboxId));
    checkpoints.sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));

    const turnAt = (at: number): string | null => {
      let match: string | null = null;
      for (const turn of turns) {
        if (turn.startedAt > at) break;
        if (turn.endedAt === null || at <= turn.endedAt + 30_000) match = turn.id;
      }
      return match;
    };

    const pinned = new Map<string, CheckpointInfo[]>();
    const loose: CheckpointInfo[] = [];
    const snapshotIds = new Set(autoSnapshots.map((s) => s.id));
    for (const cp of checkpoints) {
      if (cp.snapshotId && snapshotIds.has(cp.snapshotId)) {
        pinned.set(cp.snapshotId, [...(pinned.get(cp.snapshotId) ?? []), cp]);
      } else {
        loose.push(cp);
      }
    }

    const nodes: TimelineNode[] = autoSnapshots.map((snap, i) => {
      const cps = pinned.get(snap.id) ?? [];
      return {
        key: `snap:${snap.id}`,
        // A rung only counts as saved while Boat still holds one of its checkpoints.
        tier: cps.some((cp) => cp.status === "ready" || cp.status === "saving") ? "saved" : "auto",
        at: snap.createdAt,
        snapshotId: snap.id,
        generation: snap.generation,
        snapshot: snap,
        checkpoints: cps,
        forkable: cps.some((cp) => cp.forkable),
        previousSnapshotId: autoSnapshots[i - 1]?.id ?? null,
        turnId: turnAt(snap.createdAt),
      };
    });
    for (const cp of loose) {
      // A checkpoint Boat no longer has (or never finished) has no snapshot left to inspect.
      const inspectable = cp.status === "ready" || cp.status === "saving";
      nodes.push({
        key: `cp:${cp.name}`,
        tier: "saved",
        at: cp.createdAt,
        snapshotId: inspectable ? cp.snapshotId : null,
        generation: null,
        snapshot: null,
        checkpoints: [cp],
        forkable: cp.forkable,
        previousSnapshotId: null,
        turnId: turnAt(cp.createdAt),
      });
    }
    // One chronological ladder; generation breaks ties between snapshots taken in the same instant.
    nodes.sort((a, b) => a.at - b.at || (a.generation ?? Number.MAX_SAFE_INTEGER) - (b.generation ?? Number.MAX_SAFE_INTEGER));
    let lastAuto: string | null = null;
    for (const node of nodes) {
      if (node.generation === null) node.previousSnapshotId = lastAuto;
      else lastAuto = node.snapshotId;
    }

    const parentRow = store.getBranchBySandbox(connectionId, sandboxId);
    const body: TimelineResponse = {
      ok: true,
      sandbox: toSandboxInfo(sandbox),
      capabilities: auth.caps,
      allowance: savedList ? toAllowance(savedList) : null,
      nodes,
      autoSnapshots,
      checkpoints,
      lineage: {
        parent: parentRow ? rowToBranch(parentRow, sandbox.state) : labelBranch(sandbox),
        children: store.listChildBranches(connectionId, sandboxId).map((row) => rowToBranch(row, null)),
      },
      turns,
      events: scrubDeep(events),
      warnings,
    };
    return c.json(body);
  });

  // --- Live agent events (SSE fan-out from the shared hub) ---

  app.get("/api/rewind/sandboxes/:id/events/stream", async (c) => {
    const auth = authenticate(c);
    const sandboxId = sandboxParam(c);
    await auth.client.getSandbox(sandboxId);

    // EventSource resends the last `id:` it saw; the hub replays only the frames after it.
    const lastRaw = c.req.header("Last-Event-ID") ?? c.req.query("lastEventId") ?? "";
    const lastEventId = /^\d{1,15}$/.test(lastRaw) ? Number(lastRaw) : undefined;

    c.header("Cache-Control", "no-cache, no-transform");
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      let closed = false;
      // The hub calls listeners synchronously; serialize writes so frames keep their order.
      let queue: Promise<unknown> = Promise.resolve();
      const enqueue = (write: () => Promise<unknown>) => {
        queue = queue.then(() => (closed ? undefined : write())).catch(() => undefined);
      };
      const unsubscribe = ctx.hub.subscribe(
        auth.connection.id,
        sandboxId,
        auth.orgId,
        (msg: HubMessage) =>
          enqueue(() =>
            stream.writeSSE({
              id: String(msg.seq),
              event: msg.kind,
              data: JSON.stringify(scrubDeep(msg.payload)),
            })
          ),
        lastEventId
      );
      const heartbeat = setInterval(() => enqueue(() => stream.write(": ping\n\n")), 15_000);
      await new Promise<void>((resolve) => {
        if (stream.aborted) return resolve();
        stream.onAbort(resolve);
        c.req.raw.signal.addEventListener("abort", () => resolve(), { once: true });
      });
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // --- Prompt composer ---

  app.post("/api/rewind/sandboxes/:id/prompt", async (c) => {
    const auth = authenticate(c);
    const sandboxId = sandboxParam(c);
    requireCapability(auth, "prompt", "prompt the agent");
    const body = await readJson(c);
    const prompt = parsePrompt(body.prompt, true)!;
    const { provider, model } = parseHarness(body);

    const startNew = body.new === true;
    let conversationId: string | undefined;
    if (body.conversationId !== undefined && body.conversationId !== null && body.conversationId !== "") {
      if (typeof body.conversationId !== "string" || !/^[A-Za-z0-9_.:-]{1,200}$/.test(body.conversationId)) {
        throw httpError(400, "invalid_conversation_id", "Invalid conversationId");
      }
      conversationId = body.conversationId;
    }
    if (startNew && conversationId) {
      throw httpError(400, "invalid_body", "Send either new: true or a conversationId, not both");
    }

    await auth.client.getSandbox(sandboxId);

    // Optional rewind point: a forkable checkpoint of the state just before this turn changes it.
    let marker: PromptResponse["marker"] = null;
    if (body.marker === true) {
      const missing = auth.caps.missing.saveCheckpoint;
      if (missing.length > 0) {
        marker = {
          recorded: false,
          code: "missing_scope",
          message: `No rewind point saved: ${missing.join(", ")} was not granted.`,
          requiredScope: missing[0],
        };
      } else {
        try {
          const saved = await saveCheckpoint(auth, sandboxId, {
            label: `Before: ${prompt.slice(0, 80)}`,
            kind: "pre-prompt",
            wait: true,
          });
          marker = { recorded: true, checkpoint: saved.checkpoint };
        } catch (err) {
          // A failed marker must not block the turn the user asked for.
          marker = {
            recorded: false,
            code: err instanceof BoatApiError ? err.code : "marker_failed",
            message: scrubSecrets(err instanceof Error ? err.message : "Could not save a rewind point"),
          };
        }
      }
    }

    const res = await auth.client.promptSandbox(sandboxId, {
      prompt,
      provider,
      model,
      ...(startNew ? { new: true } : conversationId ? { conversationId } : {}),
    });
    if (marker?.recorded) {
      store.setCheckpointPrompt(auth.connection.id, marker.checkpoint.name, res.promptId);
      marker.checkpoint.promptId = res.promptId;
    }

    const out: PromptResponse = {
      ok: true,
      promptId: res.promptId,
      conversationId: res.conversationId,
      provider: res.provider,
      model: res.model ?? null,
      marker,
    };
    return c.json(out, 202);
  });

  // --- Saved checkpoints (the forkable tier) ---

  app.post("/api/rewind/sandboxes/:id/checkpoints", async (c) => {
    const auth = authenticate(c);
    const sandboxId = sandboxParam(c);
    requireCapability(auth, "saveCheckpoint", "save a forkable checkpoint");
    const body = await readJson(c);

    let name: string | undefined;
    if (body.name !== undefined && body.name !== null && body.name !== "") {
      if (typeof body.name !== "string" || !isValidSavedSnapshotName(body.name)) {
        throw httpError(
          400,
          "invalid_snapshot_name",
          "Checkpoint names are 1-63 chars of a-z, 0-9 and '-', start with a letter or digit, and cannot be a reserved word."
        );
      }
      name = body.name;
    }
    let label: string | null = null;
    if (body.label !== undefined && body.label !== null && body.label !== "") {
      if (typeof body.label !== "string") throw httpError(400, "invalid_label", "label must be a string");
      label = body.label.trim().slice(0, 120) || null;
    }

    await auth.client.getSandbox(sandboxId);
    const saved = await saveCheckpoint(auth, sandboxId, {
      name,
      label,
      kind: "manual",
      wait: body.wait !== false,
    });
    const out: CheckpointResponse = { ok: true, ...saved };
    return c.json(out, saved.checkpoint.status === "ready" ? 201 : 202);
  });

  app.get("/api/rewind/sandboxes/:id/checkpoints/:name/status", async (c) => {
    const auth = authenticate(c);
    const sandboxId = sandboxParam(c);
    const name = c.req.param("name") ?? "";
    if (!isValidSavedSnapshotName(name)) {
      throw httpError(400, "invalid_snapshot_name", "Invalid checkpoint name");
    }
    requireSnapshotRead(auth, "read checkpoint status");

    const row = store.getCheckpoint(auth.connection.id, name);
    if (row && row.sandbox_id !== sandboxId) {
      throw httpError(404, "checkpoint_not_found", "Checkpoint not found for this sandbox");
    }

    let snapshot: BoatSavedSnapshot | null;
    if (row) {
      snapshot = await refreshCheckpoint(auth, name);
    } else {
      snapshot = (await auth.client.getSavedSnapshot(name)).snapshot;
    }
    const snapshotOwner = snapshot?.sourceSandboxId ?? snapshot?.sandboxId;
    if (snapshotOwner && snapshotOwner !== sandboxId) {
      throw httpError(404, "checkpoint_not_found", "Checkpoint not found for this sandbox");
    }

    const fresh = store.getCheckpoint(auth.connection.id, name);
    const checkpoint = fresh
      ? rowToCheckpoint(fresh, snapshot ? fresh.status : "missing")
      : externalCheckpoint(snapshot!, sandboxId);
    const out: CheckpointResponse = { ok: true, checkpoint, allowance: null };
    return c.json(out);
  });

  // --- Diff between any two snapshots ---

  app.get("/api/rewind/diff", async (c) => {
    const auth = authenticate(c);
    requireSnapshotRead(auth, "diff snapshots");
    const from = c.req.query("from") ?? "";
    const to = c.req.query("to") ?? "";
    if (!isValidSnapshotId(from) || !isValidSnapshotId(to)) {
      throw httpError(400, "invalid_snapshot_id", "from and to must be snapshot ids");
    }
    const path = c.req.query("path");

    try {
      const diff = await computeSnapshotDiff(
        {
          // Both calls use the caller's own token; trees are fetched (and checked) before any file.
          getTree: async (id) => {
            const tree = await auth.client.getSnapshotTree(id);
            await assertSnapshotSandboxAccess(auth, tree.sandboxId);
            return tree;
          },
          getFileText: (id, p) => auth.client.getSnapshotFileText(id, p),
        },
        store,
        { from, to, path: path || null, limits: diffLimits }
      );
      return c.json(diff);
    } catch (err) {
      if (err instanceof DiffError) throw httpError(err.status, err.code, err.message);
      throw err;
    }
  });

  // --- Fork (the only route that spends) ---

  app.post("/api/rewind/fork", async (c) => {
    const auth = authenticate(c);
    const body = await readJson(c);

    const mode = body.mode;
    if (mode !== "checkpoint" && mode !== "latest") {
      throw httpError(400, "invalid_mode", "mode must be 'checkpoint' or 'latest'");
    }
    const parentSandboxId = typeof body.parentSandboxId === "string" ? body.parentSandboxId : "";
    if (!isValidSandboxId(parentSandboxId)) {
      throw httpError(400, "invalid_sandbox_id", "parentSandboxId is not a sandbox id");
    }
    let savedName: string | null = null;
    if (mode === "checkpoint") {
      if (typeof body.savedSnapshotName !== "string" || !isValidSavedSnapshotName(body.savedSnapshotName)) {
        throw httpError(400, "invalid_snapshot_name", "savedSnapshotName is not a saved checkpoint name");
      }
      savedName = body.savedSnapshotName;
    }
    const prompt = parsePrompt(body.prompt, false);
    const { provider, model } = parseHarness(body);

    requireCapability(
      auth,
      mode === "checkpoint" ? "forkCheckpoint" : "forkLatest",
      mode === "checkpoint" ? "fork from a saved checkpoint" : "fork from the latest snapshot"
    );
    // Checked before spending: a fork that can never be prompted would be money for nothing.
    if (prompt) requireCapability(auth, "prompt", "re-prompt the fork");

    if (body.confirmCost !== true) {
      throw httpError(
        400,
        "cost_confirmation_required",
        "Forking starts a new sandbox billed to your Boat account. Resend with confirmCost: true.",
        { size: "small", estimatedHourlyUsd: SANDBOX_HOURLY_USD.small, ttlSeconds: FORK_TTL_SECONDS }
      );
    }

    const headerKey = c.req.header("Idempotency-Key");
    if (headerKey !== undefined && !/^[A-Za-z0-9_.:-]{8,128}$/.test(headerKey)) {
      throw httpError(400, "invalid_idempotency_key", "Idempotency-Key must be 8-128 chars of A-Z a-z 0-9 _ . : -");
    }
    const idempotencyKey = headerKey ?? crypto.randomUUID();

    const replay = store.getBranchByIdempotencyKey(auth.connection.id, idempotencyKey);
    if (replay) {
      if (replay.mode !== mode || replay.parent_sandbox_id !== parentSandboxId || replay.checkpoint_name !== savedName) {
        throw httpError(409, "idempotency_key_reused", "Idempotency-Key was already used for a different fork");
      }
      let replaySandbox: BoatSandbox | null = null;
      try {
        replaySandbox = await auth.client.getSandbox(replay.sandbox_id);
      } catch (err) {
        if (!(err instanceof BoatApiError && err.status === 404)) throw err;
      }
      const out: ForkResponse = {
        ok: true,
        replayed: true,
        branch: rowToBranch(replay, replaySandbox?.state ?? null),
        sandbox: replaySandbox ? toSandboxInfo(replaySandbox) : null,
        reprompt: null,
        estimatedHourlyUsd: SANDBOX_HOURLY_USD[replaySandbox?.type ?? "small"],
      };
      return c.json(out);
    }

    const parent = await auth.client.getSandbox(parentSandboxId);
    if (savedName) {
      const { snapshot } = await auth.client.getSavedSnapshot(savedName);
      const snapshotOwner = snapshot.sourceSandboxId ?? snapshot.sandboxId;
      if (snapshotOwner && snapshotOwner !== parentSandboxId) {
        throw httpError(409, "checkpoint_parent_mismatch", "That checkpoint was not saved from this sandbox");
      }
      if (normalizeStatus(snapshot.status) !== "ready") {
        throw httpError(409, "checkpoint_not_ready", `Checkpoint is ${snapshot.status}; it can be forked once ready`);
      }
    }

    try {
      const limits = await auth.client.getLimits();
      if (limits.canStart === false) {
        throw httpError(409, "sandbox_limit_reached", "Your Boat account cannot start another sandbox right now", {
          activeSandboxes: limits.activeSandboxes,
          maxActiveSandboxes: limits.maxActiveSandboxes,
        });
      }
    } catch (err) {
      // Limits are advisory here; Boat still enforces them on the create call itself.
      if (err instanceof BoatApiError && err.code === "sandbox_limit_reached") throw err;
    }

    const created: BoatSandbox = savedName
      ? (
          await auth.client.createSandbox(
            {
              from: savedName,
              type: "small",
              ttlSeconds: FORK_TTL_SECONDS,
              labels: { app: REWIND_APP_SLUG, "rw-parent": parentSandboxId, "rw-checkpoint": savedName },
            },
            idempotencyKey
          )
        ).sandbox
      : (
          await auth.client.forkSandbox(
            parentSandboxId,
            {
              type: "small",
              ttlSeconds: FORK_TTL_SECONDS,
              labels: { app: REWIND_APP_SLUG, "rw-parent": parentSandboxId },
            },
            idempotencyKey
          )
        ).sandbox;

    store.insertBranch({
      id: crypto.randomUUID(),
      connection_id: auth.connection.id,
      org_id: auth.orgId,
      sandbox_id: created.id,
      sandbox_name: created.name ?? null,
      parent_sandbox_id: parentSandboxId,
      mode,
      checkpoint_name: savedName,
      idempotency_key: idempotencyKey,
      provider: prompt ? (provider ?? null) : null,
      model: prompt ? (model ?? null) : null,
      prompt,
      prompt_id: null,
      conversation_id: null,
      created_at: Date.now(),
    });

    // The sandbox now exists and bills, so a prompt failure is reported inside a successful response.
    let reprompt: RepromptResult | null = null;
    if (prompt) {
      reprompt = await promptWithRetry(auth, created.id, { prompt, provider, model });
      if (reprompt.sent) store.setBranchPrompt(auth.connection.id, created.id, reprompt);
    }

    const out: ForkResponse = {
      ok: true,
      replayed: false,
      branch: rowToBranch(store.getBranchBySandbox(auth.connection.id, created.id)!, created.state),
      sandbox: toSandboxInfo(created),
      reprompt,
      estimatedHourlyUsd: SANDBOX_HOURLY_USD[created.type ?? parent.type ?? "small"],
    };
    return c.json(out, 201);
  });

  // --- Delete a branch sandbox Rewind created ---

  app.delete("/api/rewind/sandboxes/:id", async (c) => {
    const auth = authenticate(c);
    const sandboxId = sandboxParam(c);
    requireCapability(auth, "deleteBranch", "delete branch sandboxes");

    const row = store.getBranchBySandbox(auth.connection.id, sandboxId);
    let sandbox: BoatSandbox;
    try {
      sandbox = await auth.client.getSandbox(sandboxId);
    } catch (err) {
      if (row && err instanceof BoatApiError && err.status === 404) {
        store.markBranchDeleted(auth.connection.id, sandboxId);
        return c.json({ ok: true, id: sandboxId, status: "deleted", alreadyGone: true });
      }
      throw err;
    }

    const hasRewindBranchLabels =
      sandbox.labels?.app === REWIND_APP_SLUG &&
      typeof sandbox.labels?.["rw-parent"] === "string" &&
      isValidSandboxId(sandbox.labels["rw-parent"]);
    if (!row && !hasRewindBranchLabels) {
      throw httpError(
        403,
        "not_rewind_branch",
        "Rewind only deletes branch sandboxes it created. Delete this sandbox from Boat directly."
      );
    }

    const res = await auth.client.deleteSandbox(sandboxId);
    sandboxAccess.delete(accessKey(auth, sandboxId));
    if (row) store.markBranchDeleted(auth.connection.id, sandboxId);
    return c.json({ ok: true, id: sandboxId, status: res.status ?? "deleting", alreadyGone: false });
  });

  // --- Branch lineage ---

  app.get("/api/rewind/branches", async (c) => {
    const auth = authenticate(c);
    const rows = store.listBranches(auth.connection.id, auth.orgId);

    let live: Map<string, BoatSandbox> | null = null;
    try {
      const { sandboxes } = await auth.client.listSandboxes();
      live = new Map(sandboxes.map((s) => [s.id, s]));
    } catch (err) {
      if (!(err instanceof BoatApiError && err.status === 403)) throw err;
    }

    const branches = rows.map((row) => rowToBranch(row, live?.get(row.sandbox_id)?.state ?? null));
    if (live) {
      const tracked = new Set(rows.map((row) => row.sandbox_id));
      for (const sandbox of live.values()) {
        if (tracked.has(sandbox.id)) continue;
        const recovered = labelBranch(sandbox);
        if (recovered) branches.push(recovered);
      }
    }

    const body: BranchesResponse = { ok: true, branches, tree: buildBranchTree(branches, live) };
    return c.json(body);
  });

  return { ...ctx, store };
}
