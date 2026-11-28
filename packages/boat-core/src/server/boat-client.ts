import {
  type BoatDesktopResponse,
  type BoatEvent,
  type BoatHostResponse,
  type BoatLimits,
  type BoatOrg,
  type BoatPromptRequest,
  type BoatPromptResponse,
  type BoatSandbox,
  type BoatSavedSnapshot,
  type BoatSavedSnapshotsListResponse,
  type BoatSnapshotSummary,
  type BoatSnapshotTreeResponse,
  type BoatSteerResponse,
  type BoatUser,
  isValidSandboxId,
  isValidSavedSnapshotName,
  type SandboxSize,
  scrubSecrets,
} from "../index.ts";
import { type TokenLease, TokenManager } from "./token-manager.ts";

export class BoatApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  readonly requestId?: string;
  readonly retryAfterMs?: number;

  constructor(params: {
    status: number;
    code: string;
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
    retryAfterMs?: number;
  }) {
    super(scrubSecrets(params.message));
    this.name = "BoatApiError";
    this.status = params.status;
    this.code = params.code;
    this.details = params.details;
    this.requestId = params.requestId;
    this.retryAfterMs = params.retryAfterMs;
  }
}

export interface RateLimitSnapshot {
  policy?: string;
  rateLimit?: string;
  updatedAt: number;
}

export interface BoatClientOptions {
  connectionId: string;
  tokenManager: TokenManager;
  orgId?: string | null;
  liveFetch?: typeof fetch;
  demoFetch?: typeof fetch;
  onRateLimit?: (rl: RateLimitSnapshot) => void;
}

export interface NdjsonStreamFrame {
  type: "text_delta" | "event" | "heartbeat" | "reconnect" | "done" | "error" | string;
  event?: BoatEvent;
  delta?: string;
  cursor?: string;
  message?: string;
  [key: string]: unknown;
}

interface RequestRawInit {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  includeOrg?: boolean;
  retryOnGet?: boolean;
  signal?: AbortSignal;
  acceptNdjson?: boolean;
}

export class BoatClient {
  readonly #connectionId: string;
  readonly #tokenManager: TokenManager;
  readonly #orgId: string | null;
  readonly #liveFetch: typeof fetch;
  readonly #demoFetch?: typeof fetch;
  readonly #onRateLimit?: (rl: RateLimitSnapshot) => void;

  constructor(opts: BoatClientOptions) {
    this.#connectionId = opts.connectionId;
    this.#tokenManager = opts.tokenManager;
    this.#orgId = opts.orgId ?? null;
    this.#liveFetch = opts.liveFetch ?? fetch;
    this.#demoFetch = opts.demoFetch;
    this.#onRateLimit = opts.onRateLimit;
  }

  withOrg(orgId: string | null): BoatClient {
    return new BoatClient({
      connectionId: this.#connectionId,
      tokenManager: this.#tokenManager,
      orgId,
      liveFetch: this.#liveFetch,
      demoFetch: this.#demoFetch,
      onRateLimit: this.#onRateLimit,
    });
  }

  #assertSandboxId(sandboxId: string): void {
    if (!isValidSandboxId(sandboxId)) {
      throw new BoatApiError({
        status: 400,
        code: "invalid_sandbox_id",
        message: `Invalid sandbox id format: ${sandboxId}`,
      });
    }
  }

  async #requestRaw(
    path: string,
    init: RequestRawInit = {}
  ): Promise<{ res: Response; lease: TokenLease }> {
    const method = init.method ?? "GET";
    const includeOrg = init.includeOrg ?? true;

    let failedGeneration: number | undefined;
    for (let authAttempt = 0; authAttempt < 2; authAttempt++) {
      const lease = await this.#tokenManager.getAccessToken(
        this.#connectionId,
        failedGeneration !== undefined ? { failedGeneration } : undefined
      );
      const fetcher = lease.mode === "demo" && this.#demoFetch ? this.#demoFetch : this.#liveFetch;
      const base = `${lease.issuer.replace(/\/$/, "")}/api/v1`;
      const url = `${base}${path}`;

      const headers: Record<string, string> = {
        Authorization: `Bearer ${lease.accessToken.expose()}`,
        Accept: init.acceptNdjson ? "application/x-ndjson, application/json" : "application/json",
        ...init.headers,
      };
      if (includeOrg && this.#orgId) {
        headers["X-Boat-Org"] = this.#orgId;
      }
      if (init.idempotencyKey) {
        headers["Idempotency-Key"] = init.idempotencyKey;
      }
      let serializedBody: string | undefined;
      if (init.body !== undefined) {
        headers["Content-Type"] = "application/json";
        serializedBody = JSON.stringify(init.body);
      }

      const fetchSignal = init.acceptNdjson
        ? init.signal
        : init.signal
          ? AbortSignal.any([init.signal, AbortSignal.timeout(30_000)])
          : AbortSignal.timeout(30_000);

      const res = await fetcher(url, {
        method,
        headers,
        body: serializedBody,
        signal: fetchSignal,
      });

      const rlPolicy = res.headers.get("RateLimit-Policy") ?? undefined;
      const rlVal = res.headers.get("RateLimit") ?? undefined;
      if (rlPolicy || rlVal) {
        this.#onRateLimit?.({ policy: rlPolicy, rateLimit: rlVal, updatedAt: Date.now() });
      }

      // 401 means request did not execute — rotate once with failedGeneration and retry!
      if (res.status === 401 && authAttempt === 0) {
        failedGeneration = lease.generation;
        continue;
      }

      return { res, lease };
    }

    throw new BoatApiError({
      status: 401,
      code: "unauthorized",
      message: "Boat API rejected credentials after refresh",
    });
  }

  async #requestJson<T>(path: string, init?: RequestRawInit): Promise<T> {
    const { res } = await this.#requestRaw(path, init);
    if (res.status === 304) {
      return { notModified: true } as unknown as T;
    }
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = {};
    }

    if (!res.ok) {
      const errObj = (data.error as Record<string, unknown> | undefined) ?? {};
      const retryHeader = res.headers.get("Retry-After");
      const retrySec =
        retryHeader !== null
          ? Number(retryHeader)
          : typeof data.retryAfterSeconds === "number"
            ? data.retryAfterSeconds
            : typeof data.retryAfter === "number"
              ? data.retryAfter
              : undefined;

      throw new BoatApiError({
        status: res.status,
        code: String(errObj.code ?? data.code ?? `http_${res.status}`),
        message: String(errObj.message ?? data.message ?? `Boat API error (${res.status})`),
        details: (errObj.details as Record<string, unknown> | undefined) ?? undefined,
        requestId: typeof data.requestId === "string" ? data.requestId : undefined,
        retryAfterMs: retrySec !== undefined && Number.isFinite(retrySec) ? retrySec * 1000 : undefined,
      });
    }

    return data as T;
  }

  // --- Account & Discovery ---

  async getMe(): Promise<{ ok: true; user: BoatUser }> {
    const data = await this.#requestJson<Record<string, unknown>>("/me", { includeOrg: false });
    const rawUser = (data.user as Record<string, unknown> | undefined) ?? data;
    return {
      ok: true,
      user: {
        id: String(rawUser.id ?? rawUser.userId ?? "user_unknown"),
        email: (rawUser.email as string | null) ?? null,
        name:
          (rawUser.displayName as string | null) ??
          (rawUser.name as string | null) ??
          (rawUser.login as string | null) ??
          null,
        plan: (rawUser.plan as string | null) ?? null,
      },
    };
  }

  async listOrgs(): Promise<BoatOrg[]> {
    const data = await this.#requestJson<Record<string, unknown>>("/orgs", { includeOrg: false });
    const list = (data.orgs ?? data.organizations ?? []) as Array<Record<string, unknown>>;
    return list.map((o) => ({
      id: String(o.id ?? "personal"),
      name: String(o.name ?? "Personal"),
      isPersonal: Boolean(o.isPersonal ?? (o.type === "personal" || o.id === "personal")),
      isDefault: Boolean(o.active ?? o.isDefault),
      role: typeof o.role === "string" ? o.role : undefined,
    }));
  }

  async getLimits(): Promise<BoatLimits> {
    const data = await this.#requestJson<Record<string, unknown>>("/limits");
    return (data.limits as BoatLimits | undefined) ?? (data as unknown as BoatLimits);
  }

  async getProviderModels(): Promise<Record<string, unknown>> {
    return this.#requestJson<Record<string, unknown>>("/provider-models");
  }

  // --- Sandboxes ---

  async listSandboxes(params?: {
    limit?: number;
    state?: string;
    label?: string;
    namePrefix?: string;
  }): Promise<{ sandboxes: BoatSandbox[] }> {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.state) qs.set("state", params.state);
    if (params?.label) qs.set("label", params.label);
    if (params?.namePrefix) qs.set("namePrefix", params.namePrefix);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const data = await this.#requestJson<{ sandboxes?: BoatSandbox[] }>(`/sandboxes${suffix}`);
    return { sandboxes: data.sandboxes ?? [] };
  }

  async getSandbox(sandboxId: string): Promise<BoatSandbox> {
    this.#assertSandboxId(sandboxId);
    const data = await this.#requestJson<{ sandbox?: BoatSandbox } & BoatSandbox>(
      `/sandboxes/${sandboxId}`
    );
    return data.sandbox ?? data;
  }

  async createSandbox(
    body: {
      name?: string;
      from?: string;
      type?: SandboxSize;
      ttlSeconds?: number | null;
      noEnv?: boolean;
      environment?: string;
      labels?: Record<string, string>;
      env?: Record<string, string>;
      failFast?: boolean;
    },
    idempotencyKey?: string
  ): Promise<{ sandbox: BoatSandbox; status: string }> {
    const data = await this.#requestJson<{ sandbox: BoatSandbox; status: string }>("/sandboxes", {
      method: "POST",
      body,
      idempotencyKey,
    });
    return data;
  }

  async forkSandbox(
    sandboxId: string,
    body: {
      type?: SandboxSize;
      ttlSeconds?: number | null;
      labels?: Record<string, string>;
      noEnv?: boolean;
      failFast?: boolean;
    } = {},
    idempotencyKey?: string
  ): Promise<{ id: string; status: string; sandbox: BoatSandbox }> {
    this.#assertSandboxId(sandboxId);
    return this.#requestJson<{ id: string; status: string; sandbox: BoatSandbox }>(
      `/sandboxes/${sandboxId}/fork`,
      { method: "POST", body, idempotencyKey }
    );
  }

  async stopSandbox(sandboxId: string): Promise<{ id: string; status: string }> {
    this.#assertSandboxId(sandboxId);
    return this.#requestJson<{ id: string; status: string }>(`/sandboxes/${sandboxId}/stop`, {
      method: "POST",
    });
  }

  async resumeSandbox(
    sandboxId: string,
    body?: { type?: SandboxSize; ttlSeconds?: number | null }
  ): Promise<{ id: string; status: string; sandbox?: BoatSandbox }> {
    this.#assertSandboxId(sandboxId);
    return this.#requestJson(`/sandboxes/${sandboxId}/resume`, {
      method: "POST",
      body: body ?? {},
    });
  }

  /**
   * Boat requires header `X-Ascii-Confirm-Delete: <sandboxId>` on DELETE /sandboxes/{id}.
   */
  async deleteSandbox(sandboxId: string): Promise<{ ok: true; status?: string }> {
    this.#assertSandboxId(sandboxId);
    return this.#requestJson(`/sandboxes/${sandboxId}`, {
      method: "DELETE",
      headers: {
        "X-Ascii-Confirm-Delete": sandboxId,
      },
    });
  }

  // --- Integrated Agents ---

  async promptSandbox(sandboxId: string, req: BoatPromptRequest): Promise<BoatPromptResponse> {
    this.#assertSandboxId(sandboxId);
    return this.#requestJson<BoatPromptResponse>(`/sandboxes/${sandboxId}/prompt`, {
      method: "POST",
      body: req,
    });
  }

  async steerSandbox(
    sandboxId: string,
    req: { message: string; conversation?: string | null }
  ): Promise<BoatSteerResponse> {
    this.#assertSandboxId(sandboxId);
    return this.#requestJson<BoatSteerResponse>(`/sandboxes/${sandboxId}/steer`, {
      method: "POST",
      body: req,
    });
  }

  async interruptSandbox(
    sandboxId: string,
    conversationId?: string
  ): Promise<{ ok: true; conversationId?: string }> {
    this.#assertSandboxId(sandboxId);
    const qs = conversationId ? `?conversation=${encodeURIComponent(conversationId)}` : "";
    return this.#requestJson(`/sandboxes/${sandboxId}/interrupt${qs}`, {
      method: "POST",
    });
  }

  async listConversations(
    sandboxId: string
  ): Promise<{ conversations: Array<{ id: string; title?: string; updatedAt?: string }> }> {
    this.#assertSandboxId(sandboxId);
    const data = await this.#requestJson<{
      conversations?: Array<{ id: string; title?: string; updatedAt?: string }>;
    }>(`/sandboxes/${sandboxId}/conversations`);
    return { conversations: data.conversations ?? [] };
  }

  async listEvents(
    sandboxId: string,
    opts?: {
      cursor?: string | null;
      limit?: number;
      sort?: "asc" | "desc";
      type?: string;
      conversation?: string;
      etag?: string | null;
    }
  ): Promise<
    | { notModified: true; etag: string | null }
    | {
        notModified: false;
        etag: string | null;
        events: BoatEvent[];
        pageInfo?: { nextCursor: string | null; hasMore: boolean; limit: number };
      }
  > {
    this.#assertSandboxId(sandboxId);
    const qs = new URLSearchParams();
    if (opts?.cursor) qs.set("cursor", opts.cursor);
    if (opts?.limit) qs.set("limit", String(opts.limit));
    if (opts?.sort) qs.set("sort", opts.sort);
    if (opts?.type) qs.set("type", opts.type);
    if (opts?.conversation) qs.set("conversation", opts.conversation);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";

    const headers: Record<string, string> = {};
    if (opts?.etag) headers["If-None-Match"] = opts.etag;

    const { res } = await this.#requestRaw(`/sandboxes/${sandboxId}/events${suffix}`, {
      method: "GET",
      headers,
    });
    const etag = res.headers.get("ETag");

    if (res.status === 304) {
      return { notModified: true, etag };
    }

    const text = await res.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      const errObj = (data.error as Record<string, unknown> | undefined) ?? {};
      throw new BoatApiError({
        status: res.status,
        code: String(errObj.code ?? data.code ?? `http_${res.status}`),
        message: String(errObj.message ?? data.message ?? `Boat events error (${res.status})`),
        details: errObj.details as Record<string, unknown> | undefined,
        requestId: typeof data.requestId === "string" ? data.requestId : undefined,
      });
    }

    return {
      notModified: false,
      etag,
      events: (data.events as BoatEvent[] | undefined) ?? [],
      pageInfo: data.pageInfo as
        | { nextCursor: string | null; hasMore: boolean; limit: number }
        | undefined,
    };
  }

  /**
   * Streams upstream `application/x-ndjson` frames from GET /sandboxes/{id}/events/stream.
   */
  async *streamEvents(
    sandboxId: string,
    opts?: { cursor?: string | null; conversation?: string; signal?: AbortSignal }
  ): AsyncGenerator<NdjsonStreamFrame> {
    this.#assertSandboxId(sandboxId);
    const qs = new URLSearchParams();
    if (opts?.cursor) qs.set("cursor", opts.cursor);
    if (opts?.conversation) qs.set("conversation", opts.conversation);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";

    const { res } = await this.#requestRaw(`/sandboxes/${sandboxId}/events/stream${suffix}`, {
      method: "GET",
      signal: opts?.signal,
      acceptNdjson: true,
    });

    if (!res.ok) {
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        data = {};
      }
      const errObj = (data.error as Record<string, unknown> | undefined) ?? {};
      throw new BoatApiError({
        status: res.status,
        code: String(errObj.code ?? data.code ?? `http_${res.status}`),
        message: String(errObj.message ?? data.message ?? `Event stream error (${res.status})`),
      });
    }

    if (!res.body) return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            yield JSON.parse(line) as NdjsonStreamFrame;
          } catch {
            // Skip malformed NDJSON frame safely
          }
        }
      }
      const tail = buf.trim();
      if (tail) {
        try {
          yield JSON.parse(tail) as NdjsonStreamFrame;
        } catch {
          // ignore
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  // --- Desktop & Host ---

  async getDesktopUrl(
    sandboxId: string,
    opts?: { theme?: "light" | "dark"; vnc?: boolean }
  ): Promise<BoatDesktopResponse> {
    this.#assertSandboxId(sandboxId);
    const qs = new URLSearchParams();
    if (opts?.theme) qs.set("theme", opts.theme);
    if (opts?.vnc) qs.set("vnc", "1");
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.#requestJson<BoatDesktopResponse>(`/sandboxes/${sandboxId}/desktop${suffix}`, {
      method: "POST",
      body: {},
    });
  }

  async exposePort(
    sandboxId: string,
    port: number,
    isPublic = false
  ): Promise<BoatHostResponse> {
    this.#assertSandboxId(sandboxId);
    return this.#requestJson<BoatHostResponse>(`/sandboxes/${sandboxId}/host`, {
      method: "POST",
      body: { port, public: isPublic },
    });
  }

  // --- Snapshots & Saved Snapshots ---

  async listSandboxSnapshots(sandboxId: string): Promise<{ snapshots: BoatSnapshotSummary[] }> {
    this.#assertSandboxId(sandboxId);
    const all: BoatSnapshotSummary[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page++) {
      const qs = new URLSearchParams({ limit: "200", sort: "asc" });
      if (cursor) qs.set("cursor", cursor);
      const data = await this.#requestJson<{
        snapshots?: BoatSnapshotSummary[];
        pageInfo?: { nextCursor?: string | null; hasMore?: boolean };
      }>(`/sandboxes/${sandboxId}/snapshots?${qs.toString()}`);
      all.push(...(data.snapshots ?? []));
      const next = data.pageInfo?.nextCursor ?? null;
      if (!data.pageInfo?.hasMore || !next) break;
      cursor = next;
    }
    return { snapshots: all };
  }

  async getSnapshotTree(snapshotId: string): Promise<BoatSnapshotTreeResponse> {
    return this.#requestJson<BoatSnapshotTreeResponse>(
      `/snapshots/${encodeURIComponent(snapshotId)}/tree`
    );
  }

  async getSnapshotFileText(snapshotId: string, filePath: string): Promise<string> {
    const qs = new URLSearchParams({ path: filePath });
    const { res } = await this.#requestRaw(
      `/snapshots/${encodeURIComponent(snapshotId)}/files?${qs.toString()}`,
      { method: "GET" }
    );
    if (!res.ok) {
      throw new BoatApiError({
        status: res.status,
        code: `snapshot_file_${res.status}`,
        message: `Could not read snapshot file ${filePath} (${res.status})`,
      });
    }
    return await res.text();
  }

  async listSavedSnapshots(name?: string): Promise<BoatSavedSnapshotsListResponse> {
    const qs = name ? `?name=${encodeURIComponent(name)}` : "";
    return this.#requestJson<BoatSavedSnapshotsListResponse>(`/saved-snapshots${qs}`);
  }

  async saveSavedSnapshot(
    sandboxId: string,
    name: string
  ): Promise<{ ok: true; status: string; snapshot: BoatSavedSnapshot }> {
    this.#assertSandboxId(sandboxId);
    if (!isValidSavedSnapshotName(name)) {
      throw new BoatApiError({
        status: 400,
        code: "invalid_snapshot_name",
        message: `Invalid saved snapshot name: ${name}`,
      });
    }
    return this.#requestJson(`/saved-snapshots`, {
      method: "POST",
      body: { sandboxId, name },
    });
  }

  async getSavedSnapshot(name: string): Promise<{ snapshot: BoatSavedSnapshot }> {
    return this.#requestJson(`/saved-snapshots/${encodeURIComponent(name)}`);
  }

  async deleteSavedSnapshot(name: string): Promise<{ ok: true }> {
    return this.#requestJson(`/saved-snapshots/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
  }
}
