import type { BoatEvent, BoatHarnessProvider, SandboxSize } from "@suite/boat-core";

/** The six harnesses Multiverse can race. A subset of HARNESS_CATALOG. */
export const ARENA_PROVIDERS = [
  "claude-code",
  "codex",
  "kimi",
  "mistral",
  "opencode",
  "pi",
] as const satisfies readonly BoatHarnessProvider[];

export type ArenaProvider = (typeof ARENA_PROVIDERS)[number];

export function isArenaProvider(value: unknown): value is ArenaProvider {
  return typeof value === "string" && (ARENA_PROVIDERS as readonly string[]).includes(value);
}

export const MIN_SLOTS = 2;
export const MAX_SLOTS = 6;
export const FORK_SIZE: SandboxSize = "small";
export const FORK_TTL_SECONDS = 1800;
export const MAX_PROMPT_CHARS = 20_000;

export type RunMode = "fork" | "conversations";

/** What the slot's agent turn is doing. */
export type SlotLifecycle = "pending" | "forking" | "running" | "done" | "error" | "interrupted";

/** Lifecycle plus the two outcomes that override it on screen. */
export type SlotDisplayStatus = SlotLifecycle | "winner" | "reaped";

export type RunStatus = "launching" | "racing" | "finished" | "crowned" | "reaped";

export interface SlotView {
  id: string;
  runId: string;
  idx: number;
  provider: ArenaProvider;
  model: string | null;
  status: SlotLifecycle;
  displayStatus: SlotDisplayStatus;
  /** Sandbox the slot runs in: its own fork, or the shared base in conversations mode. */
  sandboxId: string | null;
  /** Only set in fork mode. Never equals the run's baseSandboxId. */
  forkedSandboxId: string | null;
  conversationId: string | null;
  promptId: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  elapsedMs: number | null;
  eventCount: number;
  lastEventAt: number | null;
  error: string | null;
  isWinner: boolean;
  reaped: boolean;
  reapedAt: number | null;
  reapError: string | null;
  /** When the fork's TTL runs out (fork mode only). */
  expiresAt: number | null;
}

export interface RunView {
  id: string;
  mode: RunMode;
  status: RunStatus;
  prompt: string;
  baseSandboxId: string;
  orgId: string | null;
  winnerSlotId: string | null;
  createdAt: number;
  crownedAt: number | null;
  updatedAt: number;
  /** Server clock when this view was built, so the browser can correct its timers. */
  serverNow: number;
  /** Forked sandboxes this run created that have not been deleted yet. */
  liveForkCount: number;
  slots: SlotView[];
}

export interface HarnessEntry {
  provider: ArenaProvider;
  model?: string | null;
}

export interface LaunchRunRequest {
  baseSandboxId: string;
  prompt: string;
  mode: RunMode;
  harnesses: HarnessEntry[];
  /** Fork mode bills the account, so it must be confirmed explicitly. */
  confirmCost?: boolean;
  /** false returns 202 right away and launches in the background. */
  wait?: boolean;
}

export interface ReapFailure {
  slotId: string | null;
  sandboxId: string;
  code: string;
  message: string;
}

export interface ReapReport {
  reapedIds: string[];
  failedIds: string[];
  failures: ReapFailure[];
  /** Sandbox IDs that were refused because they are the run's base sandbox. */
  skippedIds: string[];
}

export interface CrownResponse extends ReapReport {
  ok: true;
  run: RunView;
  winnerSlotId: string;
  winnerSandboxId: string | null;
  /** Why no sandbox was deleted, when none was. */
  reapSkippedReason: "conversations_mode" | "not_requested" | null;
}

export interface ReapAllResponse extends ReapReport {
  ok: true;
  run: RunView;
  baseSandboxId: string;
}

export interface MultiverseConfig {
  ok: true;
  providers: ArenaProvider[];
  minSlots: number;
  maxSlots: number;
  forkSize: SandboxSize;
  forkTtlSeconds: number;
  forkHourlyUsd: number;
  /** App-side ceiling on account concurrency, if the operator set one. */
  maxConcurrentSandboxes: number | null;
}

export interface TreeDiffEntry {
  path: string;
  change: "added" | "removed" | "modified";
  size?: number;
  baseSize?: number;
}

export interface SlotTreeResponse {
  ok: true;
  slotId: string;
  sandboxId: string;
  /** true when every slot shares this sandbox, so the changes are everyone's combined. */
  shared: boolean;
  snapshotId: string | null;
  generation: number | null;
  createdAt: string | null;
  treeAvailable: boolean;
  truncated: boolean;
  fileCount: number;
  totalSizeBytes: number;
  entries: Array<{ path: string; kind: "file" | "dir" | "symlink"; size?: number }>;
  /** Changes against the base sandbox's snapshot from when the run started. Compared by path and size. */
  diff: TreeDiffEntry[] | null;
  baseSnapshotId: string | null;
  reason?: string;
}

export type StreamMessage =
  | { type: "run_snapshot"; runId: string; run: RunView; events: Record<string, BoatEvent[]> }
  | {
      type: "slot_event";
      runId: string;
      slotId: string;
      provider: ArenaProvider;
      sandboxId: string;
      event: BoatEvent;
    }
  | {
      type: "slot_status";
      runId: string;
      slotId: string;
      provider: ArenaProvider;
      sandboxId: string | null;
      slot: SlotView;
    }
  | { type: "run_updated"; runId: string; run: RunView }
  | { type: "auth_required"; runId: string; reason: string };

/**
 * SSE `event:` name for each message. The names are the ones `useEventStream`
 * from @suite/ui listens for.
 */
export const SSE_EVENT_NAME: Record<StreamMessage["type"], string> = {
  run_snapshot: "snapshot",
  slot_event: "slot",
  slot_status: "status",
  run_updated: "message",
  auth_required: "auth_required",
};

export interface ApiErrorBody {
  ok: false;
  code: string;
  message?: string;
  details?: Record<string, unknown>;
}
