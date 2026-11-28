import type { BoatLimits, BoatSandbox, SessionInfo } from "@suite/boat-core";
import type {
  CrownResponse,
  LaunchRunRequest,
  MultiverseConfig,
  ReapAllResponse,
  RunView,
  SlotTreeResponse,
  SlotView,
} from "../shared/types.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = {};
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof json.code === "string" ? json.code : `http_${res.status}`,
      typeof json.message === "string" && json.message
        ? json.message
        : `The request failed (${res.status})`,
      (json.details as Record<string, unknown> | undefined) ?? {}
    );
  }
  return json as T;
}

/** Sandbox fields the server lets the browser see. No desktop URL, IP or SSH endpoint. */
export type SandboxSummary = Pick<
  BoatSandbox,
  "id" | "name" | "state" | "type" | "labels" | "desktopAvailable" | "snapshotAvailable" | "createdAt"
>;

export interface ProviderModels {
  [provider: string]: string[];
}

/** The provider catalog's shape is not fixed upstream, so read it defensively. */
function parseProviderModels(catalog: unknown): ProviderModels {
  const out: ProviderModels = {};
  const providers = (catalog as { providers?: unknown } | null)?.providers;
  if (!Array.isArray(providers)) return out;
  for (const p of providers as Array<Record<string, unknown>>) {
    if (typeof p?.id !== "string" || !Array.isArray(p.models)) continue;
    out[p.id] = (p.models as Array<Record<string, unknown> | string>)
      .map((m) => (typeof m === "string" ? m : typeof m?.id === "string" ? m.id : ""))
      .filter(Boolean);
  }
  return out;
}

const runUrl = (runId: string) => `/api/multiverse/runs/${encodeURIComponent(runId)}`;
const slotUrl = (runId: string, slotId: string) => `${runUrl(runId)}/slots/${encodeURIComponent(slotId)}`;

export const api = {
  session: () => request<SessionInfo>("GET", "/api/session"),
  setOrg: (orgId: string) => request<{ ok: true; activeOrgId: string }>("POST", "/api/org", { orgId }),
  logout: () => request<{ ok: true }>("POST", "/auth/logout"),
  limits: async () => (await request<{ limits: BoatLimits }>("GET", "/api/limits")).limits,
  sandboxes: async () =>
    (await request<{ sandboxes: SandboxSummary[] }>("GET", "/api/sandboxes")).sandboxes,
  providerModels: async () =>
    parseProviderModels((await request<{ catalog: unknown }>("GET", "/api/provider-models")).catalog),
  config: () => request<MultiverseConfig>("GET", "/api/multiverse/config"),

  listRuns: async () => (await request<{ runs: RunView[] }>("GET", "/api/multiverse/runs")).runs,
  getRun: async (runId: string) => (await request<{ run: RunView }>("GET", runUrl(runId))).run,
  launchRun: async (body: LaunchRunRequest) =>
    (await request<{ run: RunView }>("POST", "/api/multiverse/runs", body)).run,
  streamUrl: (runId: string) => `${runUrl(runId)}/stream`,

  interrupt: (runId: string, slotId: string) =>
    request<{ slot: SlotView; run: RunView }>("POST", `${slotUrl(runId, slotId)}/interrupt`),
  desktop: (runId: string, slotId: string) =>
    request<{ desktopUrl: string | null; provisioning: boolean }>("GET", `${slotUrl(runId, slotId)}/desktop`),
  tree: (runId: string, slotId: string) => request<SlotTreeResponse>("GET", `${slotUrl(runId, slotId)}/tree`),

  crown: (runId: string, winnerSlotId: string, reapLosers = true) =>
    request<CrownResponse>("POST", `${runUrl(runId)}/crown`, { winnerSlotId, reapLosers }),
  reapAll: (runId: string) => request<ReapAllResponse>("POST", `${runUrl(runId)}/reap-all`),
};
