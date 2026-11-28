export type BoatScope =
  | "account.read"
  | "sandbox.read"
  | "sandbox.create"
  | "sandbox.resume"
  | "sandbox.fork"
  | "sandbox.update"
  | "sandbox.stop"
  | "sandbox.delete"
  | "sandbox.delete-own"
  | "agent.prompt"
  | "exec"
  | "file.read"
  | "file.write"
  | "ssh"
  | "desktop"
  | "host"
  | "network.write"
  | "snapshot.read"
  | "snapshot.write"
  | "environment.read"
  | "environment.values.read"
  | "environment.write"
  | "billing.write";

export interface ScopeMeta {
  scope: BoatScope;
  label: string;
  description: string;
  canSpend: boolean;
  readsSecrets: boolean;
}

export const SCOPE_CATALOG: Record<BoatScope, ScopeMeta> = {
  "account.read": {
    scope: "account.read",
    label: "Read account",
    description: "See profile, plan, usage, and organizations",
    canSpend: false,
    readsSecrets: false,
  },
  "sandbox.read": {
    scope: "sandbox.read",
    label: "Read sandboxes",
    description: "List and inspect sandboxes and agent events",
    canSpend: false,
    readsSecrets: false,
  },
  "sandbox.create": {
    scope: "sandbox.create",
    label: "Create sandboxes",
    description: "Provision new cloud VMs (bills your account)",
    canSpend: true,
    readsSecrets: false,
  },
  "sandbox.resume": {
    scope: "sandbox.resume",
    label: "Resume sandboxes",
    description: "Resume stopped sandboxes (bills your account)",
    canSpend: true,
    readsSecrets: false,
  },
  "sandbox.fork": {
    scope: "sandbox.fork",
    label: "Fork sandboxes",
    description: "Clone a sandbox from its latest snapshot (bills your account)",
    canSpend: true,
    readsSecrets: false,
  },
  "sandbox.update": {
    scope: "sandbox.update",
    label: "Update sandboxes",
    description: "Rename or share sandboxes",
    canSpend: false,
    readsSecrets: false,
  },
  "sandbox.stop": {
    scope: "sandbox.stop",
    label: "Stop sandboxes",
    description: "Stop running sandboxes",
    canSpend: false,
    readsSecrets: false,
  },
  "sandbox.delete": {
    scope: "sandbox.delete",
    label: "Delete any sandbox",
    description: "Permanently delete sandboxes",
    canSpend: false,
    readsSecrets: false,
  },
  "sandbox.delete-own": {
    scope: "sandbox.delete-own",
    label: "Delete own sandboxes",
    description: "Delete only sandboxes created by this app",
    canSpend: false,
    readsSecrets: false,
  },
  "agent.prompt": {
    scope: "agent.prompt",
    label: "Prompt & steer agents",
    description: "Prompt, steer, and interrupt coding agents in sandboxes",
    canSpend: false,
    readsSecrets: true,
  },
  exec: {
    scope: "exec",
    label: "Run commands",
    description: "Execute shell commands in sandboxes",
    canSpend: false,
    readsSecrets: true,
  },
  "file.read": {
    scope: "file.read",
    label: "Read files",
    description: "Read files inside sandboxes",
    canSpend: false,
    readsSecrets: true,
  },
  "file.write": {
    scope: "file.write",
    label: "Write files",
    description: "Write files inside sandboxes",
    canSpend: false,
    readsSecrets: false,
  },
  ssh: {
    scope: "ssh",
    label: "SSH access",
    description: "Configure SSH keys and connect over SSH",
    canSpend: false,
    readsSecrets: true,
  },
  desktop: {
    scope: "desktop",
    label: "Desktop stream",
    description: "Open live Moonlight/VNC desktop stream",
    canSpend: false,
    readsSecrets: true,
  },
  host: {
    scope: "host",
    label: "Host public ports",
    description: "Expose sandbox ports on public HTTPS URLs",
    canSpend: false,
    readsSecrets: false,
  },
  "network.write": {
    scope: "network.write",
    label: "Network policy",
    description: "Change sandbox outbound/inbound firewall rules",
    canSpend: false,
    readsSecrets: false,
  },
  "snapshot.read": {
    scope: "snapshot.read",
    label: "Read snapshots",
    description: "List snapshots, browse file trees, and download files",
    canSpend: false,
    readsSecrets: true,
  },
  "snapshot.write": {
    scope: "snapshot.write",
    label: "Save snapshots",
    description: "Create and delete saved snapshot checkpoints",
    canSpend: false,
    readsSecrets: false,
  },
  "environment.read": {
    scope: "environment.read",
    label: "Read environments",
    description: "List environments",
    canSpend: false,
    readsSecrets: false,
  },
  "environment.values.read": {
    scope: "environment.values.read",
    label: "Read env secrets",
    description: "Read environment secret values",
    canSpend: false,
    readsSecrets: true,
  },
  "environment.write": {
    scope: "environment.write",
    label: "Write environments",
    description: "Modify environments and secrets",
    canSpend: false,
    readsSecrets: true,
  },
  "billing.write": {
    scope: "billing.write",
    label: "Billing",
    description: "View and modify billing",
    canSpend: true,
    readsSecrets: false,
  },
};

export interface CapabilityMap {
  canReadAccount: boolean;
  canReadSandboxes: boolean;
  canCreateSandbox: boolean;
  canResumeSandbox: boolean;
  canForkSandbox: boolean;
  canStopSandbox: boolean;
  canDeleteOwn: boolean;
  canDeleteAny: boolean;
  canPromptAgent: boolean;
  canExec: boolean;
  canReadFiles: boolean;
  canWriteFiles: boolean;
  canDesktop: boolean;
  canHost: boolean;
  canReadSnapshots: boolean;
  canWriteSnapshots: boolean;
  isZeroSpend: boolean;
  readsSecrets: boolean;
}

export function parseScopeString(scopeStr: string | null | undefined): BoatScope[] {
  if (!scopeStr) return [];
  const parts = scopeStr
    .trim()
    .split(/\s+/)
    .filter((s): s is BoatScope => s in SCOPE_CATALOG);
  return Array.from(new Set(parts));
}

export function computeCapabilities(scopes: readonly string[]): CapabilityMap {
  const set = new Set(scopes);
  const has = (s: BoatScope) => set.has(s);
  const canCreateSandbox = has("sandbox.create");
  const canResumeSandbox = has("sandbox.resume");
  const canForkSandbox = has("sandbox.fork");
  const canDeleteAny = has("sandbox.delete");
  const canDeleteOwn = canDeleteAny || has("sandbox.delete-own");

  const readsSecrets = scopes.some((s) => {
    const meta = SCOPE_CATALOG[s as BoatScope];
    return meta?.readsSecrets ?? false;
  });

  return {
    canReadAccount: has("account.read"),
    canReadSandboxes: has("sandbox.read"),
    canCreateSandbox,
    canResumeSandbox,
    canForkSandbox,
    canStopSandbox: has("sandbox.stop"),
    canDeleteOwn,
    canDeleteAny,
    canPromptAgent: has("agent.prompt"),
    canExec: has("exec"),
    canReadFiles: has("file.read"),
    canWriteFiles: has("file.write"),
    canDesktop: has("desktop"),
    canHost: has("host"),
    canReadSnapshots: has("snapshot.read"),
    canWriteSnapshots: has("snapshot.write"),
    isZeroSpend: !canCreateSandbox && !canResumeSandbox && !canForkSandbox,
    readsSecrets,
  };
}

export type BoatHarnessProvider =
  | "claude-code"
  | "codex"
  | "kimi"
  | "mistral"
  | "opencode"
  | "pi"
  | "prime-agent"
  | "antigravity";

export interface HarnessInfo {
  id: BoatHarnessProvider;
  label: string;
  shortLabel: string;
  accent: string;
  nativeSteer: boolean;
  defaultModel: string;
}

export const HARNESS_CATALOG: Record<BoatHarnessProvider, HarnessInfo> = {
  "claude-code": {
    id: "claude-code",
    label: "Claude Code",
    shortLabel: "Claude",
    accent: "#f59e0b",
    nativeSteer: true,
    defaultModel: "claude-sonnet-5",
  },
  codex: {
    id: "codex",
    label: "Codex",
    shortLabel: "Codex",
    accent: "#10b981",
    nativeSteer: true,
    defaultModel: "gpt-5.4",
  },
  kimi: {
    id: "kimi",
    label: "Kimi Code",
    shortLabel: "Kimi",
    accent: "#38bdf8",
    nativeSteer: false,
    defaultModel: "kimi-k2",
  },
  mistral: {
    id: "mistral",
    label: "Mistral Vibe",
    shortLabel: "Mistral",
    accent: "#f97316",
    nativeSteer: false,
    defaultModel: "devstral-2",
  },
  opencode: {
    id: "opencode",
    label: "OpenCode",
    shortLabel: "OpenCode",
    accent: "#a855f7",
    nativeSteer: false,
    defaultModel: "openrouter:anthropic/claude-sonnet-4.5",
  },
  pi: {
    id: "pi",
    label: "Pi",
    shortLabel: "Pi",
    accent: "#ec4899",
    nativeSteer: true,
    defaultModel: "pi-coder",
  },
  "prime-agent": {
    id: "prime-agent",
    label: "Prime Agent",
    shortLabel: "Prime",
    accent: "#6366f1",
    nativeSteer: true,
    defaultModel: "prime-v2",
  },
  antigravity: {
    id: "antigravity",
    label: "Antigravity",
    shortLabel: "Agy",
    accent: "#14b8a6",
    nativeSteer: true,
    defaultModel: "gemini-4-neon",
  },
};

export interface BoatUser {
  id: string;
  email?: string | null;
  name?: string | null;
  plan?: string | null;
}

export interface BoatOrg {
  id: string; // "personal" or "team_..."
  name: string;
  isPersonal?: boolean;
  isDefault?: boolean;
  role?: string;
}

export interface BoatLimits {
  canStart?: boolean;
  activeSandboxes?: number;
  maxActiveSandboxes?: number;
  isTrial?: boolean;
  nextStartDollars?: number;
  starts?: {
    minute?: { limit: number; remaining: number; used?: number };
    hour?: { limit: number; remaining: number; used?: number };
    day?: { limit: number; remaining: number; used?: number };
  };
}

export type SandboxState =
  | "init"
  | "provisioning"
  | "provisioned"
  | "cloning"
  | "ready"
  | "idle"
  | "running"
  | "archiving"
  | "archived"
  | "error"
  | "cancelled";

export type SandboxSize = "small" | "default" | "large" | "xlarge";

export const SANDBOX_HOURLY_USD: Record<SandboxSize, number> = {
  small: 0.018,
  default: 0.036,
  large: 0.072,
  xlarge: 0.2,
};

export interface BoatSandbox {
  id: string;
  name: string;
  state: SandboxState;
  type?: SandboxSize;
  vcpu?: number;
  memoryGB?: number;
  labels?: Record<string, string>;
  desktopAvailable: boolean;
  desktopUrl?: string | null;
  snapshotAvailable: boolean;
  snapshotCompletedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  archiveAfter?: string | null;
  ttlSeconds?: number | null;
  url?: string | null;
  ip?: string | null;
  sshEndpoint?: string | null;
  createdById?: string | null;
  subdomain?: string | null;
  holdsCreatorLogins?: boolean;
}

/**
 * Safe allowlisted sandbox projection that NEVER includes desktopUrl, url, ip, or sshEndpoint.
 * Use this for any spectator or public-facing response.
 */
export interface PublicSandboxSummary {
  id: string;
  name: string;
  state: SandboxState;
  type?: SandboxSize;
  desktopAvailable: boolean;
  snapshotAvailable: boolean;
  createdAt?: string | null;
}

export function toPublicSandboxSummary(s: BoatSandbox): PublicSandboxSummary {
  return {
    id: s.id,
    name: s.name,
    state: s.state,
    type: s.type,
    desktopAvailable: s.desktopAvailable,
    snapshotAvailable: s.snapshotAvailable,
    createdAt: s.createdAt ?? null,
  };
}

export interface BoatToolUse {
  id: string;
  type?: string;
  name: string;
  input?: Record<string, unknown>;
}

export interface BoatToolResult {
  type?: string;
  tool_use_id?: string;
  is_error?: boolean;
  content?: string;
}

export interface BoatToolPair {
  use?: BoatToolUse;
  result?: BoatToolResult;
}

export interface BoatEvent {
  id: string;
  type: "prompt" | "response" | "steer" | string;
  timestamp: number;
  taskId?: string | null;
  conversationId?: string | null;
  data?: {
    prompt?: string;
    message?: string;
    content?: string;
    model?: string;
    provider?: string;
    status?: string;
    mode?: string;
    native?: boolean;
    is_streaming?: boolean;
    is_reverted?: boolean;
    tools?: BoatToolPair[];
    [key: string]: unknown;
  };
}

export interface BoatSteerResponse {
  ok: true;
  type: "prompt.steered";
  id: string;
  conversationId: string;
  promptId: string;
  native: boolean;
  mode?: "native" | "fallback" | "late";
  status: "steered";
}

export interface BoatPromptRequest {
  prompt: string;
  provider?: BoatHarnessProvider | string;
  model?: string | null;
  reasoningEffort?: string | null;
  new?: boolean;
  conversationId?: string | null;
}

export interface BoatPromptResponse {
  ok: true;
  type: "prompt.queued";
  id: string;
  promptId: string;
  conversationId: string | null;
  status: "queued";
  provider: string;
  model?: string | null;
}

export interface BoatSnapshotSummary {
  id: string;
  sandboxId: string;
  status: "completed" | string;
  kind?: "base" | "incremental" | null;
  generation: number;
  createdAt: string;
  sizeBytes: number;
  fileCount: number;
}

export interface BoatSavedSnapshot {
  name: string;
  sourceSandboxId?: string;
  sandboxId?: string;
  snapshotId?: string | null;
  status: "saving" | "ready" | "failed" | string;
  createdAt?: string;
  sizeBytes?: number;
  fileCount?: number;
}

export interface BoatSavedSnapshotsListResponse {
  ok: true;
  type: string;
  snapshots: BoatSavedSnapshot[];
  allowance?: {
    included: number;
    used: number;
    extra: number;
  };
}

export interface BoatSnapshotTreeEntry {
  path: string;
  kind: "file" | "dir" | "symlink";
  size?: number;
}

export interface BoatSnapshotTreeResponse {
  ok: true;
  type: "snapshot.tree";
  snapshotId: string;
  sandboxId: string;
  generation: number;
  treeAvailable: boolean;
  truncated: boolean;
  fileCount: number;
  totalSizeBytes: number;
  entries: BoatSnapshotTreeEntry[];
  reason?: string;
}

export interface BoatDesktopResponse {
  ok: true;
  type: "desktop.url" | "desktop.provisioning" | string;
  desktopUrl?: string | null;
  mode?: string;
  provisioning?: boolean;
  message?: string;
}

export interface BoatHostResponse {
  ok: true;
  type?: string;
  url: string;
  port: number;
  public?: boolean;
}

export interface SessionInfo {
  authenticated: boolean;
  appName: string;
  mode: "live" | "demo" | null;
  connectionStatus: "active" | "needs_reauth" | null;
  statusReason?: string | null;
  user: BoatUser | null;
  orgs: BoatOrg[];
  activeOrgId: string | null;
  requestedScopes: BoatScope[];
  grantedScopes: BoatScope[];
  missingScopes: BoatScope[];
  capabilities: CapabilityMap;
  allowDemo: boolean;
  liveOAuthConfigured: boolean;
}

export const SANDBOX_ID_REGEX = /^bx_[a-z0-9]{4,32}$/;
export const SAVED_SNAPSHOT_NAME_REGEX = /^[a-z0-9][a-z0-9-]{0,62}$/;
export const RESERVED_SNAPSHOT_NAMES = new Set([
  "latest",
  "tree",
  "pull",
  "rm",
  "save",
  "current",
  "self",
  "new",
]);

export function isValidSandboxId(id: string): boolean {
  return SANDBOX_ID_REGEX.test(id);
}

export function isValidSavedSnapshotName(name: string): boolean {
  return SAVED_SNAPSHOT_NAME_REGEX.test(name) && !RESERVED_SNAPSHOT_NAMES.has(name);
}

export function generateSavedSnapshotName(sandboxId: string): string {
  const shortId = sandboxId.replace(/^bx_/, "").toLowerCase().slice(0, 8);
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  const candidate = `rw-${shortId}-${ts}-${rand}`;
  return candidate.slice(0, 63);
}

const SECRET_PATTERNS: RegExp[] = [
  /\bboatrt_[A-Za-z0-9._-]{6,}/g,
  /\bboat_[A-Za-z0-9._-]{6,}/g,
  /\bbox_[A-Za-z0-9._-]{6,}/g,
  /\bbsh_[A-Za-z0-9._-]{6,}/g,
  /\bsk-(?:proj-|ant-[a-z0-9]+-)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bxox[baprs]-[A-Za-z0-9-]{16,}/g,
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"'<>]+/gi,
  /([#?&]token=)[^&\s"'<>]+/gi,
  /([?&]_token=)[^&\s"'<>]+/gi,
  /(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi,
];

export function scrubSecrets(input: string): string {
  let out = input;
  for (const pat of SECRET_PATTERNS) {
    out = out.replace(pat, (_match, prefix?: unknown) => {
      if (
        typeof prefix === "string" &&
        (prefix.toLowerCase().includes("token=") || prefix.toLowerCase().startsWith("bearer"))
      ) {
        return `${prefix}[redacted]`;
      }
      return "[redacted]";
    });
  }
  return out;
}

export function appendOverlayZero(desktopUrl: string): string {
  const hashIdx = desktopUrl.indexOf("#");
  const base = hashIdx >= 0 ? desktopUrl.slice(0, hashIdx) : desktopUrl;
  const fragment = hashIdx >= 0 ? desktopUrl.slice(hashIdx) : "";
  if (/[?&]overlay=0\b/.test(base)) return desktopUrl;
  const sep = base.includes("?") ? "&" : "?";
  return `${base}${sep}overlay=0${fragment}`;
}
