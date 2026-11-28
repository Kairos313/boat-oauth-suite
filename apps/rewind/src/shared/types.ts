import type { BoatEvent, BoatScope, SandboxSize, SandboxState } from "@suite/boat-core";

/** What this grant lets Rewind do. Everything read-only keeps working when mutations are unticked. */
export interface RewindCapabilities {
  canInspect: boolean;
  canSaveCheckpoint: boolean;
  canForkCheckpoint: boolean;
  canForkLatest: boolean;
  canPrompt: boolean;
  canDeleteBranch: boolean;
  /** True when no checkpoint/fork mutation is granted: Rewind runs as a diff & snapshot inspector. */
  readOnly: boolean;
  /** Scopes still needed per action (empty array = granted). */
  missing: {
    inspect: BoatScope[];
    saveCheckpoint: BoatScope[];
    forkCheckpoint: BoatScope[];
    forkLatest: BoatScope[];
    prompt: BoatScope[];
    deleteBranch: BoatScope[];
  };
}

export interface SandboxInfo {
  id: string;
  name: string;
  state: SandboxState;
  type?: SandboxSize;
  labels: Record<string, string>;
  snapshotAvailable: boolean;
  snapshotCompletedAt: string | null;
  createdAt: string | null;
  archiveAfter: string | null;
  ttlSeconds: number | null;
}

export interface Allowance {
  used: number;
  max: number;
  remaining: number;
  /** Saved snapshots beyond the included allowance (billed by Boat). */
  extra: number;
}

export type CheckpointStatus = "saving" | "ready" | "failed" | "missing";

export interface CheckpointInfo {
  name: string;
  sandboxId: string;
  snapshotId: string | null;
  label: string | null;
  status: CheckpointStatus;
  kind: "manual" | "pre-prompt" | "external";
  /** True when Rewind created it (row in rw_checkpoint); false for checkpoints saved elsewhere. */
  tracked: boolean;
  forkable: boolean;
  promptId: string | null;
  createdAt: number;
  sizeBytes: number | null;
  fileCount: number | null;
}

export interface AutoSnapshotInfo {
  id: string;
  sandboxId: string;
  generation: number;
  kind: string | null;
  status: string;
  createdAt: number;
  sizeBytes: number;
  fileCount: number;
}

/** One rung of the two-tier timeline. `tier: "saved"` rungs are forkable; `"auto"` rungs are scrub-only. */
export interface TimelineNode {
  key: string;
  tier: "auto" | "saved";
  at: number;
  snapshotId: string | null;
  generation: number | null;
  snapshot: AutoSnapshotInfo | null;
  checkpoints: CheckpointInfo[];
  forkable: boolean;
  /** Snapshot to compare against for "Diff vs Previous". */
  previousSnapshotId: string | null;
  /** Agent turn that was running (or last finished) when this snapshot was captured. */
  turnId: string | null;
}

export interface TurnInfo {
  id: string;
  conversationId: string | null;
  prompt: string;
  provider: string | null;
  model: string | null;
  status: "running" | "finished";
  startedAt: number;
  endedAt: number | null;
  responseCount: number;
  toolCount: number;
  steerCount: number;
}

export interface BranchInfo {
  id: string;
  sandboxId: string;
  sandboxName: string | null;
  parentSandboxId: string;
  mode: "checkpoint" | "latest";
  checkpointName: string | null;
  provider: string | null;
  model: string | null;
  prompt: string | null;
  promptId: string | null;
  conversationId: string | null;
  status: "active" | "deleted";
  /** Live Boat state when known, null when the sandbox is gone or could not be listed. */
  state: SandboxState | null;
  tracked: boolean;
  createdAt: number;
  deletedAt: number | null;
}

export interface BranchTreeNode {
  sandboxId: string;
  name: string | null;
  state: SandboxState | null;
  isRoot: boolean;
  branch: BranchInfo | null;
  children: BranchTreeNode[];
}

export interface TimelineResponse {
  ok: true;
  sandbox: SandboxInfo;
  capabilities: RewindCapabilities;
  allowance: Allowance | null;
  nodes: TimelineNode[];
  autoSnapshots: AutoSnapshotInfo[];
  checkpoints: CheckpointInfo[];
  lineage: { parent: BranchInfo | null; children: BranchInfo[] };
  turns: TurnInfo[];
  events: BoatEvent[];
  warnings: Array<{ code: string; message: string; requiredScope?: string }>;
}

export interface BranchesResponse {
  ok: true;
  branches: BranchInfo[];
  tree: BranchTreeNode[];
}

export interface CapabilitiesResponse {
  ok: true;
  capabilities: RewindCapabilities;
  grantedScopes: BoatScope[];
  missingScopes: BoatScope[];
}

export interface CheckpointResponse {
  ok: true;
  checkpoint: CheckpointInfo;
  allowance: Allowance | null;
}

export type FileChangeStatus = "added" | "removed" | "modified" | "unchanged";

export interface FileChange {
  path: string;
  status: FileChangeStatus;
  kind: "file" | "symlink";
  fromSize: number | null;
  toSize: number | null;
  /** False when equal sizes were trusted without reading the bytes (large file or check budget spent). */
  contentChecked: boolean;
}

export interface DiffLine {
  type: "context" | "add" | "del";
  oldNo: number | null;
  newNo: number | null;
  text: string;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  status: FileChangeStatus;
  binary: boolean;
  /** One side exceeded the per-file byte cap, so no line diff was computed. */
  tooLarge: boolean;
  /** Hunks were cut at the payload line cap. */
  truncated: boolean;
  additions: number;
  deletions: number;
  fromSize: number | null;
  toSize: number | null;
  hunks: DiffHunk[];
  unified: string;
}

export interface SnapshotSide {
  snapshotId: string;
  sandboxId: string;
  generation: number;
  fileCount: number;
  totalSizeBytes: number;
  treeAvailable: boolean;
  truncated: boolean;
}

export interface DiffResponse {
  ok: true;
  from: SnapshotSide;
  to: SnapshotSide;
  summary: { added: number; removed: number; modified: number; unchanged: number; unverified: number };
  files: FileChange[];
  /** The file list was cut at the payload cap (changed files are kept first). */
  filesTruncated: boolean;
  file: FileDiff | null;
}

export interface PromptResponse {
  ok: true;
  promptId: string;
  conversationId: string | null;
  provider: string;
  model: string | null;
  marker:
    | { recorded: true; checkpoint: CheckpointInfo }
    | { recorded: false; code: string; message: string; requiredScope?: string }
    | null;
}

export type RepromptResult =
  | { sent: true; promptId: string; conversationId: string | null; provider: string; model: string | null }
  | { sent: false; code: string; message: string };

export interface ForkResponse {
  ok: true;
  replayed: boolean;
  branch: BranchInfo;
  /** Null only on an idempotent replay whose sandbox has since been deleted. */
  sandbox: SandboxInfo | null;
  reprompt: RepromptResult | null;
  estimatedHourlyUsd: number;
}

export interface ApiErrorBody {
  ok: false;
  code: string;
  message?: string;
  details?: Record<string, unknown>;
}
