import {
  type BoatEvent,
  type BoatScope,
  isValidSandboxId,
  parseScopeString,
  scrubSecrets,
} from "@suite/boat-core";
import {
  BoatApiError,
  type BoatClient,
  type HubMessage,
  type SandboxEventHub,
  type TokenManager,
} from "@suite/boat-core/server";
import {
  type ArenaProvider,
  FORK_SIZE,
  type ReapFailure,
  type ReapReport,
  type RunView,
  type StreamMessage,
} from "../shared/types.ts";
import { deriveProgress, eventBelongsToSlot, sortEvents } from "./progress.ts";
import { type MultiverseStore, type RunRow, type SlotRow, toRunView, toSlotView } from "./store.ts";

export interface EngineSettings {
  forkPacingMs: number;
  forkTtlSeconds: number;
  /** How long to wait for a new fork to become usable before prompting it anyway. */
  forkReadyTimeoutMs: number;
  forkReadyPollMs: number;
  retryBaseMs: number;
  /** How often an open stream re-reads events from Boat, as a net under the live feed. */
  streamResyncMs: number;
  now: () => number;
}

export interface EngineDeps {
  store: MultiverseStore;
  hub: SandboxEventHub;
  tokenManager: TokenManager;
  getClient: (connectionId: string, orgId: string | null) => BoatClient;
  settings: EngineSettings;
}

export interface ForkRequest {
  idempotencyKey: string;
  body: { type: typeof FORK_SIZE; ttlSeconds: number; labels: Record<string, string> };
}

/** The exact fork call for a slot. The key is deterministic, so a retry can never fork twice. */
export function buildForkRequest(
  runId: string,
  idx: number,
  provider: ArenaProvider,
  ttlSeconds: number
): ForkRequest {
  return {
    idempotencyKey: `mv-${runId}-slot-${idx}`,
    body: {
      type: FORK_SIZE,
      ttlSeconds,
      labels: {
        app: "multiverse",
        "mv-run": runId,
        "mv-slot": String(idx),
        "mv-provider": provider,
      },
    },
  };
}

export interface OrphanReapReport {
  checkedSlots: number;
  reapedIds: string[];
  failedIds: string[];
  /** Runs left alone because their Boat connection is gone or needs sign-in. */
  skippedRunIds: string[];
}

interface CachedEvent {
  ev: BoatEvent;
  json: string;
}

interface RunRuntime {
  runId: string;
  listeners: Set<(msg: StreamMessage) => void>;
  /** slotId -> eventId -> event */
  events: Map<string, Map<string, CachedEvent>>;
  etags: Map<string, string | null>;
  multiPageSlots: Set<string>;
  hubUnsubs: Map<string, () => void>;
  /** Sandboxes Boat no longer knows; nothing more to read from them. */
  gone: Set<string>;
  refreshing: Promise<void> | null;
  lastRefreshAt: number;
  hydrated: boolean;
  poller: ReturnType<typeof setInterval> | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

const MIN_REFRESH_GAP_MS = 1500;
const RUNTIME_IDLE_MS = 60_000;
const MAX_EVENT_PAGES = 5;
const READY_STATES = new Set(["ready", "idle", "running"]);
const DEAD_STATES = new Set(["error", "cancelled", "archived", "archiving"]);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function describeError(err: unknown): string {
  if (err instanceof BoatApiError) return scrubSecrets(`${err.message} (${err.code})`);
  if (err instanceof Error) return scrubSecrets(err.message);
  return "Unknown error";
}

function errorCode(err: unknown): string {
  return err instanceof BoatApiError ? err.code : "request_failed";
}

export class RunEngine {
  readonly #store: MultiverseStore;
  readonly #hub: SandboxEventHub;
  readonly #tokenManager: TokenManager;
  readonly #getClient: (connectionId: string, orgId: string | null) => BoatClient;
  readonly #settings: EngineSettings;
  readonly #runtimes = new Map<string, RunRuntime>();

  constructor(deps: EngineDeps) {
    this.#store = deps.store;
    this.#hub = deps.hub;
    this.#tokenManager = deps.tokenManager;
    this.#getClient = deps.getClient;
    this.#settings = deps.settings;
  }

  // --- Views ---

  view(runId: string): RunView | null {
    const run = this.#store.getRun(runId);
    if (!run) return null;
    return toRunView(run, this.#store.listSlots(runId), this.#settings.now());
  }

  snapshotEvents(runId: string): Record<string, BoatEvent[]> {
    const out: Record<string, BoatEvent[]> = {};
    const rt = this.#runtimes.get(runId);
    for (const slot of this.#store.listSlots(runId)) {
      out[slot.id] = this.#slotEvents(rt, slot.id);
    }
    return out;
  }

  #slotEvents(rt: RunRuntime | undefined, slotId: string): BoatEvent[] {
    const cache = rt?.events.get(slotId);
    return cache ? sortEvents(Array.from(cache.values(), (c) => c.ev)) : [];
  }

  /** Scopes the connection was granted, whether or not it can currently be used. */
  #grantedScopes(connectionId: string): BoatScope[] {
    return parseScopeString(this.#tokenManager.getConnection(connectionId)?.scopes);
  }

  /** Scopes usable right now: none while the connection needs a new sign-in. */
  #scopes(connectionId: string): BoatScope[] {
    const conn = this.#tokenManager.getConnection(connectionId);
    if (!conn || conn.status !== "active") return [];
    return parseScopeString(conn.scopes);
  }

  // --- In-process fan-out to open streams ---

  #runtime(runId: string): RunRuntime {
    let rt = this.#runtimes.get(runId);
    if (!rt) {
      rt = {
        runId,
        listeners: new Set(),
        events: new Map(),
        etags: new Map(),
        multiPageSlots: new Set(),
        hubUnsubs: new Map(),
        gone: new Set(),
        refreshing: null,
        lastRefreshAt: 0,
        hydrated: false,
        poller: null,
        idleTimer: null,
      };
      this.#runtimes.set(runId, rt);
    }
    this.#armIdleTimer(rt);
    return rt;
  }

  /** Event caches are only worth keeping while someone is looking at the run. */
  #armIdleTimer(rt: RunRuntime): void {
    if (rt.idleTimer) clearTimeout(rt.idleTimer);
    rt.idleTimer = null;
    if (rt.listeners.size > 0) return;
    rt.idleTimer = setTimeout(() => {
      if (rt.listeners.size === 0 && !rt.refreshing && this.#runtimes.get(rt.runId) === rt) {
        this.#runtimes.delete(rt.runId);
      }
    }, RUNTIME_IDLE_MS);
    rt.idleTimer.unref?.();
  }

  #publish(runId: string, msg: StreamMessage): void {
    const rt = this.#runtimes.get(runId);
    if (!rt) return;
    for (const fn of rt.listeners) {
      try {
        fn(msg);
      } catch {
        // A broken stream must not stop the others.
      }
    }
  }

  publishSlot(runId: string, slotId: string): void {
    const slot = this.#store.getSlot(runId, slotId);
    if (!slot) return;
    this.#publish(runId, {
      type: "slot_status",
      runId,
      slotId,
      provider: slot.provider,
      sandboxId: slot.sandbox_id,
      slot: toSlotView(slot, this.#settings.now()),
    });
  }

  publishRun(runId: string): void {
    this.#store.touchRun(runId, this.#settings.now());
    const run = this.view(runId);
    if (run) this.#publish(runId, { type: "run_updated", runId, run });
  }

  /** Registers a stream on a run. Returns the function that removes it again. */
  attach(runId: string, listener: (msg: StreamMessage) => void): () => void {
    const rt = this.#runtime(runId);
    rt.listeners.add(listener);
    this.#armIdleTimer(rt);
    this.syncHubSubscriptions(runId);
    if (!rt.poller) {
      rt.poller = setInterval(() => {
        void this.refreshRun(runId).catch(() => undefined);
      }, this.#settings.streamResyncMs);
      rt.poller.unref?.();
    }
    return () => {
      rt.listeners.delete(listener);
      if (rt.listeners.size > 0) return;
      if (rt.poller) clearInterval(rt.poller);
      rt.poller = null;
      for (const unsub of rt.hubUnsubs.values()) unsub();
      rt.hubUnsubs.clear();
      this.#armIdleTimer(rt);
    };
  }

  /**
   * Keeps one hub subscription per distinct sandbox the run still uses. In
   * conversations mode that is a single subscription shared by every slot.
   */
  syncHubSubscriptions(runId: string): void {
    const rt = this.#runtimes.get(runId);
    if (!rt) return;
    const run = this.#store.getRun(runId);
    const wanted = new Set<string>();
    if (run && rt.listeners.size > 0 && this.#scopes(run.connection_id).includes("sandbox.read")) {
      for (const slot of this.#store.listSlots(runId)) {
        if (slot.sandbox_id && !slot.reaped && !rt.gone.has(slot.sandbox_id)) {
          wanted.add(slot.sandbox_id);
        }
      }
    }
    for (const [sandboxId, unsub] of rt.hubUnsubs) {
      if (wanted.has(sandboxId)) continue;
      unsub();
      rt.hubUnsubs.delete(sandboxId);
    }
    if (!run) return;
    for (const sandboxId of wanted) {
      if (rt.hubUnsubs.has(sandboxId)) continue;
      // subscribe() calls back synchronously, so register a placeholder first.
      rt.hubUnsubs.set(sandboxId, () => undefined);
      const unsub = this.#hub.subscribe(run.connection_id, sandboxId, run.org_id, (msg) =>
        this.#onHubMessage(runId, sandboxId, msg)
      );
      if (rt.hubUnsubs.has(sandboxId)) rt.hubUnsubs.set(sandboxId, unsub);
      else unsub();
    }
  }

  #onHubMessage(runId: string, sandboxId: string, msg: HubMessage): void {
    const rt = this.#runtimes.get(runId);
    if (!rt) return;
    if (msg.kind === "auth_required") {
      const reason = (msg.payload as { reason?: string } | null)?.reason ?? "unknown";
      this.#publish(runId, { type: "auth_required", runId, reason });
      return;
    }
    let events: BoatEvent[] = [];
    if (msg.kind === "event") events = [msg.payload as BoatEvent];
    else if (msg.kind === "snapshot") events = (msg.payload as { events?: BoatEvent[] }).events ?? [];
    if (events.length === 0) return;
    const run = this.#store.getRun(runId);
    if (!run) return;
    const slots = this.#store
      .listSlots(runId)
      .filter((s) => s.sandbox_id === sandboxId && !s.reaped);
    this.#ingest(rt, run, slots, events);
  }

  #ingest(rt: RunRuntime, run: RunRow, slots: SlotRow[], events: BoatEvent[]): void {
    const dirty = new Set<string>();
    for (const ev of events) {
      if (!ev || typeof ev.id !== "string") continue;
      for (const slot of slots) {
        if (!slot.sandbox_id || !eventBelongsToSlot(ev, slot, run.mode)) continue;
        let cache = rt.events.get(slot.id);
        if (!cache) {
          cache = new Map();
          rt.events.set(slot.id, cache);
        }
        const json = JSON.stringify(ev);
        if (cache.get(ev.id)?.json === json) continue;
        cache.set(ev.id, { ev, json });
        dirty.add(slot.id);
        this.#publish(run.id, {
          type: "slot_event",
          runId: run.id,
          slotId: slot.id,
          provider: slot.provider,
          sandboxId: slot.sandbox_id,
          event: ev,
        });
      }
    }
    let lifecycleChanged = false;
    for (const slotId of dirty) {
      if (this.#recompute(rt, run, slotId)) lifecycleChanged = true;
    }
    if (lifecycleChanged) this.publishRun(run.id);
  }

  /** Folds a slot's events into its stored progress. Returns true if its lifecycle status changed. */
  #recompute(rt: RunRuntime, run: RunRow, slotId: string): boolean {
    const slot = this.#store.getSlot(run.id, slotId);
    if (!slot) return false;
    const events = this.#slotEvents(rt, slotId);
    const progress = deriveProgress(events, slot.prompt_id);
    const patch: Parameters<MultiverseStore["updateSlot"]>[1] = {};

    if (events.length !== slot.event_count) patch.event_count = events.length;
    if (progress.lastEventAt !== slot.last_event_at) patch.last_event_at = progress.lastEventAt;
    if (!slot.conversation_id && progress.conversationId) {
      patch.conversation_id = progress.conversationId;
    }
    // Time the turn on Boat's clock from start to finish once the prompt event is in.
    if (progress.promptAt !== null && slot.started_at !== null && slot.started_at !== progress.promptAt) {
      patch.started_at = progress.promptAt;
    }

    let lifecycleChanged = false;
    if (slot.status === "running" && progress.phase === "done") {
      patch.status = "done";
      patch.finished_at = progress.lastEventAt ?? this.#settings.now();
      lifecycleChanged = true;
    } else if (slot.status === "running" && progress.phase === "error") {
      patch.status = "error";
      patch.error = progress.errorMessage;
      patch.finished_at = progress.lastEventAt ?? this.#settings.now();
      lifecycleChanged = true;
    } else if (slot.status === "done" && progress.phase === "running") {
      patch.status = "running";
      patch.finished_at = null;
      lifecycleChanged = true;
    } else if (slot.status === "done" && progress.lastEventAt !== slot.finished_at) {
      patch.finished_at = progress.lastEventAt;
    }

    if (Object.keys(patch).length === 0) return false;
    this.#store.updateSlot(slot.id, patch);
    this.publishSlot(run.id, slot.id);
    return lifecycleChanged;
  }

  // --- Reading progress straight from Boat ---

  /**
   * Re-reads events for the run's unfinished slots and stores what they show.
   * `hydrate` also loads finished slots, so a stream can replay their feed.
   * Calls are throttled and share one in-flight request per run.
   */
  async refreshRun(runId: string, opts: { force?: boolean; hydrate?: boolean } = {}): Promise<void> {
    const rt = this.#runtime(runId);
    let waited = false;
    while (rt.refreshing) {
      await rt.refreshing;
      waited = true;
    }
    if (waited && !opts.force && !(opts.hydrate && !rt.hydrated)) return;
    const needsHydrate = Boolean(opts.hydrate) && !rt.hydrated;
    if (!opts.force && !needsHydrate && Date.now() - rt.lastRefreshAt < MIN_REFRESH_GAP_MS) return;

    rt.refreshing = this.#doRefresh(rt, needsHydrate)
      .catch(() => undefined)
      .finally(() => {
        rt.refreshing = null;
        rt.lastRefreshAt = Date.now();
        this.#armIdleTimer(rt);
      });
    await rt.refreshing;
  }

  async #doRefresh(rt: RunRuntime, hydrate: boolean): Promise<void> {
    const run = this.#store.getRun(rt.runId);
    if (!run) return;
    if (!this.#scopes(run.connection_id).includes("sandbox.read")) return;
    const client = this.#getClient(run.connection_id, run.org_id);

    const slots = this.#store.listSlots(run.id).filter((s) => {
      if (!s.sandbox_id || s.reaped || rt.gone.has(s.sandbox_id)) return false;
      if (s.status === "running") return true;
      return hydrate && s.started_at !== null;
    });
    await Promise.allSettled(slots.map((slot) => this.#fetchSlotEvents(rt, run, slot, client)));
    if (hydrate) rt.hydrated = true;
  }

  async #fetchSlotEvents(rt: RunRuntime, run: RunRow, slot: SlotRow, client: BoatClient): Promise<void> {
    const sandboxId = slot.sandbox_id;
    if (!sandboxId) return;
    const collected: BoatEvent[] = [];
    try {
      let cursor: string | null = null;
      const usePageZeroEtag = !rt.multiPageSlots.has(slot.id);
      for (let page = 0; page < MAX_EVENT_PAGES; page++) {
        const res = await client.listEvents(sandboxId, {
          sort: "asc",
          limit: 200,
          conversation: slot.conversation_id ?? undefined,
          cursor,
          etag: page === 0 && usePageZeroEtag ? (rt.etags.get(slot.id) ?? null) : null,
        });
        if (res.notModified) return;
        if (page === 0) {
          if (res.pageInfo?.hasMore) {
            rt.multiPageSlots.add(slot.id);
            rt.etags.delete(slot.id);
          } else {
            rt.etags.set(slot.id, res.etag);
          }
        }
        collected.push(...res.events);
        if (!res.pageInfo?.hasMore || !res.pageInfo.nextCursor) break;
        cursor = res.pageInfo.nextCursor;
      }
    } catch (err) {
      if (err instanceof BoatApiError && err.status === 404) {
        rt.gone.add(sandboxId);
        const current = this.#store.getSlot(run.id, slot.id);
        if (current?.status === "running") {
          this.#store.updateSlot(slot.id, {
            status: "error",
            error: "The sandbox is no longer available (it expired or was deleted)",
            finished_at: this.#settings.now(),
          });
          this.publishSlot(run.id, slot.id);
          this.publishRun(run.id);
        }
        this.syncHubSubscriptions(run.id);
      }
      return;
    }
    const fresh = this.#store.getSlot(run.id, slot.id);
    if (fresh && !fresh.reaped) this.#ingest(rt, run, [fresh], collected);
  }

  // --- Launch ---

  /** Forks (if asked) and prompts every slot. Never rejects: failures land on the slots. */
  async launch(runId: string): Promise<void> {
    const run = this.#store.getRun(runId);
    if (!run) return;
    try {
      const client = this.#getClient(run.connection_id, run.org_id);
      if (run.mode === "fork") await this.#launchForks(run, client);
      else await this.#launchConversations(run, client);
    } catch (err) {
      const now = this.#settings.now();
      for (const slot of this.#store.listSlots(runId)) {
        if (slot.status !== "pending" && slot.status !== "forking") continue;
        this.#store.updateSlot(slot.id, { status: "error", error: describeError(err), finished_at: now });
        this.publishSlot(runId, slot.id);
      }
    } finally {
      this.#store.setRunLaunched(runId, this.#settings.now());
      this.syncHubSubscriptions(runId);
      this.publishRun(runId);
      // The live feed may have delivered a slot's first events before its
      // prompt call returned. Read them again now that every slot is known.
      if ((this.#runtimes.get(runId)?.listeners.size ?? 0) > 0) {
        void this.refreshRun(runId, { force: true }).catch(() => undefined);
      }
    }
  }

  async #launchForks(run: RunRow, client: BoatClient): Promise<void> {
    const { forkPacingMs, forkTtlSeconds, now } = this.#settings;
    const forked: Array<{ slotId: string; sandboxId: string; state: string | undefined }> = [];

    const slots = this.#store.listSlots(run.id);
    for (const [i, slot] of slots.entries()) {
      if (i > 0) await sleep(forkPacingMs);
      const forkedAt = now();
      this.#store.updateSlot(slot.id, { status: "forking", forked_at: forkedAt });
      try {
        const req = buildForkRequest(run.id, slot.idx, slot.provider, forkTtlSeconds);
        const res = await this.#withRetry(
          () => client.forkSandbox(run.base_sandbox_id, req.body, req.idempotencyKey),
          // The idempotency key makes a repeat safe even if the first try did land (including 409 idempotency_in_progress).
          (err) =>
            !(err instanceof BoatApiError) ||
            [429, 502, 503, 504].includes(err.status) ||
            (err.status === 409 && err.code === "idempotency_in_progress"),
          4
        );
        const forkedId = res.id ?? res.sandbox?.id;
        if (
          typeof forkedId !== "string" ||
          !isValidSandboxId(forkedId) ||
          forkedId === run.base_sandbox_id
        ) {
          throw new Error("The fork call did not return a new sandbox id");
        }
        // Stored before anything else can fail, so cleanup can always find it.
        this.#store.updateSlot(slot.id, {
          forked_sandbox_id: forkedId,
          sandbox_id: forkedId,
          expires_at: forkedAt + forkTtlSeconds * 1000,
        });
        forked.push({ slotId: slot.id, sandboxId: forkedId, state: res.sandbox?.state });
      } catch (err) {
        this.#store.updateSlot(slot.id, {
          status: "error",
          error: `Fork failed: ${describeError(err)}`,
          finished_at: now(),
        });
      }
      this.publishSlot(run.id, slot.id);
      this.syncHubSubscriptions(run.id);
    }

    // Start every harness together, so wait for all forks before prompting any.
    const canRead = this.#scopes(run.connection_id).includes("sandbox.read");
    const usable = await Promise.all(
      forked.map(async (f) => {
        if (READY_STATES.has(f.state ?? "") || !canRead) return f;
        const deadState = await this.#waitForReady(client, f.sandboxId);
        if (!deadState) return f;
        this.#store.updateSlot(f.slotId, {
          status: "error",
          error: `The forked sandbox ended in state "${deadState}" before it could be prompted`,
          finished_at: now(),
        });
        this.publishSlot(run.id, f.slotId);
        return null;
      })
    );

    await Promise.all(
      usable.map((f) => (f ? this.#promptSlot(client, run, f.slotId, f.sandboxId) : undefined))
    );
  }

  /** Resolves with the state that killed the fork, or null once it is usable or the wait ran out. */
  async #waitForReady(client: BoatClient, sandboxId: string): Promise<string | null> {
    const deadline = Date.now() + this.#settings.forkReadyTimeoutMs;
    while (Date.now() < deadline) {
      try {
        const sb = await client.getSandbox(sandboxId);
        if (READY_STATES.has(sb.state)) return null;
        if (DEAD_STATES.has(sb.state)) return sb.state;
      } catch {
        // A new fork may not be readable yet. Keep waiting.
      }
      await sleep(this.#settings.forkReadyPollMs);
    }
    return null;
  }

  async #launchConversations(run: RunRow, client: BoatClient): Promise<void> {
    const slots = this.#store.listSlots(run.id);
    await Promise.all(slots.map((slot) => this.#promptSlot(client, run, slot.id, run.base_sandbox_id)));
  }

  async #promptSlot(client: BoatClient, run: RunRow, slotId: string, sandboxId: string): Promise<void> {
    const slot = this.#store.getSlot(run.id, slotId);
    if (!slot) return;
    // A prompt is not idempotent, so only repeat it when Boat says it did not run:
    // rate limited, or (for a brand-new fork) not ready yet.
    const retryStatuses = run.mode === "fork" ? [409, 425, 429, 503] : [429];
    try {
      const res = await this.#withRetry(
        () =>
          client.promptSandbox(sandboxId, {
            prompt: run.prompt,
            provider: slot.provider,
            model: slot.model ?? undefined,
            new: true,
          }),
        (err) => err instanceof BoatApiError && retryStatuses.includes(err.status),
        run.mode === "fork" ? 4 : 2
      );
      this.#store.updateSlot(slot.id, {
        status: "running",
        conversation_id: res.conversationId ?? null,
        prompt_id: res.promptId ?? null,
        model: slot.model ?? res.model ?? null,
        started_at: this.#settings.now(),
        error: null,
      });
    } catch (err) {
      this.#store.updateSlot(slot.id, {
        status: "error",
        error: `Prompt failed: ${describeError(err)}`,
        finished_at: this.#settings.now(),
      });
    }
    this.publishSlot(run.id, slot.id);
  }

  async #withRetry<T>(
    fn: () => Promise<T>,
    retryable: (err: unknown) => boolean,
    attempts: number
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        if (attempt >= attempts || !retryable(err)) throw err;
        const hinted = err instanceof BoatApiError ? err.retryAfterMs : undefined;
        const backoff = this.#settings.retryBaseMs * 2 ** (attempt - 1);
        await sleep(Math.min(hinted ?? backoff, 5000));
      }
    }
  }

  // --- Reaping ---

  /**
   * Deletes forked sandboxes and records the outcome on their slots.
   * Any sandbox used as ANY run's base sandbox is refused here no matter who asks.
   */
  async deleteForks(
    run: RunRow,
    targets: Array<{ slotId: string | null; sandboxId: string }>
  ): Promise<ReapReport> {
    const report: ReapReport = { reapedIds: [], failedIds: [], failures: [], skippedIds: [] };
    const scopes = this.#grantedScopes(run.connection_id);
    const canDelete = scopes.includes("sandbox.delete-own") || scopes.includes("sandbox.delete");
    const client = this.#getClient(run.connection_id, run.org_id);
    const seen = new Set<string>();

    for (const target of targets) {
      const { sandboxId, slotId } = target;
      if (seen.has(sandboxId)) continue;
      seen.add(sandboxId);
      if (
        sandboxId === run.base_sandbox_id ||
        this.#store.isBaseSandboxForAnyRun(sandboxId) ||
        !isValidSandboxId(sandboxId)
      ) {
        report.skippedIds.push(sandboxId);
        continue;
      }

      let failure: ReapFailure | null = null;
      if (!canDelete) {
        failure = {
          slotId,
          sandboxId,
          code: "scope_missing",
          message: "Deleting forks needs the sandbox.delete-own permission, which was not granted",
        };
      } else {
        try {
          await client.deleteSandbox(sandboxId);
        } catch (err) {
          // Already gone counts as cleaned up.
          if (!(err instanceof BoatApiError && err.status === 404)) {
            failure = { slotId, sandboxId, code: errorCode(err), message: describeError(err) };
          }
        }
      }

      const now = this.#settings.now();
      if (failure) {
        report.failedIds.push(sandboxId);
        report.failures.push(failure);
        if (slotId) this.#store.updateSlot(slotId, { reap_error: failure.message });
      } else {
        report.reapedIds.push(sandboxId);
        if (slotId) {
          const slot = this.#store.getSlot(run.id, slotId);
          const unfinished =
            slot && (slot.status === "running" || slot.status === "forking" || slot.status === "pending");
          this.#store.updateSlot(slotId, {
            reaped: 1,
            reaped_at: now,
            reap_error: null,
            ...(unfinished ? { status: "interrupted" as const, finished_at: now } : {}),
          });
        }
      }
      if (slotId) this.publishSlot(run.id, slotId);
    }

    this.syncHubSubscriptions(run.id);
    this.publishRun(run.id);
    return report;
  }

  /**
   * Stops expired uncrowned forks non-destructively so billing halts without permanently
   * destroying files that a user may still want to inspect. Never touches any run's base sandbox.
   */
  async stopForks(
    run: RunRow,
    targets: Array<{ slotId: string | null; sandboxId: string }>
  ): Promise<ReapReport> {
    const report: ReapReport = { reapedIds: [], failedIds: [], failures: [], skippedIds: [] };
    const scopes = this.#grantedScopes(run.connection_id);
    const canStop = scopes.includes("sandbox.stop");
    const client = this.#getClient(run.connection_id, run.org_id);
    const seen = new Set<string>();

    for (const target of targets) {
      const { sandboxId, slotId } = target;
      if (seen.has(sandboxId)) continue;
      seen.add(sandboxId);
      if (
        sandboxId === run.base_sandbox_id ||
        this.#store.isBaseSandboxForAnyRun(sandboxId) ||
        !isValidSandboxId(sandboxId)
      ) {
        report.skippedIds.push(sandboxId);
        continue;
      }

      let failure: ReapFailure | null = null;
      if (!canStop) {
        failure = {
          slotId,
          sandboxId,
          code: "scope_missing",
          message: "Stopping expired forks needs the sandbox.stop permission, which was not granted",
        };
      } else {
        try {
          await client.stopSandbox(sandboxId);
        } catch (err) {
          if (!(err instanceof BoatApiError && err.status === 404)) {
            failure = { slotId, sandboxId, code: errorCode(err), message: describeError(err) };
          }
        }
      }

      const now = this.#settings.now();
      if (failure) {
        report.failedIds.push(sandboxId);
        report.failures.push(failure);
        if (slotId) this.#store.updateSlot(slotId, { reap_error: failure.message });
      } else {
        report.reapedIds.push(sandboxId);
        if (slotId) {
          const slot = this.#store.getSlot(run.id, slotId);
          const unfinished =
            slot && (slot.status === "running" || slot.status === "forking" || slot.status === "pending");
          this.#store.updateSlot(slotId, {
            reaped: 1,
            reaped_at: now,
            reap_error: null,
            ...(unfinished ? { status: "interrupted" as const, finished_at: now } : {}),
          });
        }
      }
      if (slotId) this.publishSlot(run.id, slotId);
    }

    this.syncHubSubscriptions(run.id);
    this.publishRun(run.id);
    return report;
  }

  /**
   * Finds forks Boat still lists under this run's label that no slot recorded
   * (a crash between the fork call and the write), and attaches them to their slot.
   */
  async adoptLabelledForks(run: RunRow): Promise<string[]> {
    if (run.mode !== "fork") return [];
    const client = this.#getClient(run.connection_id, run.org_id);
    let found: Array<{ id: string; labels?: Record<string, string> }>;
    try {
      found = (await client.listSandboxes({ label: `mv-run=${run.id}`, limit: 100 })).sandboxes;
    } catch {
      return [];
    }
    const slots = this.#store.listSlots(run.id);
    const known = new Set(slots.map((s) => s.forked_sandbox_id).filter(Boolean));
    const strays: string[] = [];
    for (const sb of found) {
      // Check the labels here too, in case the list filter was ignored upstream.
      if (sb.labels?.["mv-run"] !== run.id || sb.labels?.app !== "multiverse") continue;
      if (
        sb.id === run.base_sandbox_id ||
        this.#store.isBaseSandboxForAnyRun(sb.id) ||
        known.has(sb.id)
      ) {
        continue;
      }
      const slot = slots.find((s) => String(s.idx) === sb.labels?.["mv-slot"] && !s.forked_sandbox_id);
      if (slot) {
        this.#store.updateSlot(slot.id, { forked_sandbox_id: sb.id, sandbox_id: slot.sandbox_id ?? sb.id });
        slot.forked_sandbox_id = sb.id;
      } else {
        strays.push(sb.id);
      }
      known.add(sb.id);
    }
    return strays;
  }

  /** Stops forks whose TTL has passed and that were neither crowned nor cleaned up. */
  async reapOrphans(): Promise<OrphanReapReport> {
    const expired = this.#store.listExpiredForkSlots(this.#settings.now());
    const out: OrphanReapReport = {
      checkedSlots: expired.length,
      reapedIds: [],
      failedIds: [],
      skippedRunIds: [],
    };
    const byRun = new Map<string, typeof expired>();
    for (const slot of expired) {
      const list = byRun.get(slot.run_id) ?? [];
      list.push(slot);
      byRun.set(slot.run_id, list);
    }
    for (const [runId, slots] of byRun) {
      const run = slots[0]!.run;
      const conn = this.#tokenManager.getConnection(run.connection_id);
      if (!conn || conn.status !== "active") {
        out.skippedRunIds.push(runId);
        continue;
      }
      try {
        const report = await this.stopForks(
          run,
          slots.map((s) => ({ slotId: s.id, sandboxId: s.forked_sandbox_id! }))
        );
        out.reapedIds.push(...report.reapedIds);
        out.failedIds.push(...report.failedIds);
      } catch {
        out.skippedRunIds.push(runId);
      }
    }
    return out;
  }
}
