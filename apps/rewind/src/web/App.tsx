import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, ChevronDown, Eye, GitBranch, GitCompareArrows, History, Loader2, PanelRightOpen, X } from "lucide-react";
import type { BoatEvent, BoatSandbox, SessionInfo } from "@suite/boat-core";
import { AppHeader, SignInWithBoatCard, useEventStream } from "@suite/ui";
import { foldTurns } from "../shared/turns.ts";
import type {
  BranchesResponse,
  CheckpointResponse,
  DiffResponse,
  ForkResponse,
  PromptResponse,
  TimelineNode,
  TimelineResponse,
} from "../shared/types.ts";
import { api, ApiError, errorMessage } from "./api.ts";
import { AgentPanel, type PromptDraft } from "./components/AgentPanel.tsx";
import { BranchTree } from "./components/BranchTree.tsx";
import { DiffPanel, type DiffView } from "./components/DiffPanel.tsx";
import { ForkModal, type ForkRequest } from "./components/ForkModal.tsx";
import { AllowanceMeter, type ForkTarget, SaveCheckpointButton, Timeline } from "./components/Timeline.tsx";
import { EmptyState, Panel, ScopeHint } from "./components/ui.tsx";
import { truncate } from "./format.ts";

type SandboxListItem = Pick<BoatSandbox, "id" | "name" | "state" | "type" | "labels">;

interface Toast {
  id: number;
  tone: "ok" | "warn" | "error";
  text: string;
  action?: { label: string; run: () => void };
}

const NO_NODES: TimelineNode[] = [];

/** Settles a value before it is used, so a mount/unmount/mount burst opens one stream instead of two. */
function useSettled<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID needs a secure context; plain http on a LAN address does not have one.
  return `rw-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

function sandboxFromHash(): string | null {
  const id = window.location.hash.replace(/^#/, "");
  return /^bx_[a-z0-9]{4,32}$/.test(id) ? id : null;
}

function readStoredView(): DiffView {
  try {
    return window.localStorage.getItem("rewind.view") === "unified" ? "unified" : "split";
  } catch {
    return "split";
  }
}

export function App() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authError] = useState<string | null>(() => new URLSearchParams(window.location.search).get("auth_error"));

  const loadSession = useCallback(async () => {
    try {
      setSession(await api<SessionInfo>("/api/session"));
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void loadSession();
    if (authError) {
      // Keep the error visible on the card but drop it from the URL so a reload is clean.
      window.history.replaceState(null, "", window.location.pathname + window.location.hash);
    }
  }, [loadSession, authError]);

  if (loadError && !session) {
    return (
      <div className="flex h-full items-center justify-center bg-zinc-950">
        <EmptyState title="Rewind could not reach its server" detail={loadError} />
      </div>
    );
  }
  if (!session) {
    return (
      <div className="flex h-full items-center justify-center bg-zinc-950 text-zinc-500">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }
  if (!session.authenticated) {
    return (
      <SignInWithBoatCard
        appName="Rewind"
        tagline="Time-travel undo and branching for coding agents. Scrub through every snapshot your agent left behind, diff any two, and fork a new sandbox from the exact point where it went wrong."
        accentClass="from-sky-500 via-cyan-400 to-emerald-400"
        requestedScopes={session.requestedScopes}
        liveOAuthConfigured={session.liveOAuthConfigured}
        allowDemo={session.allowDemo}
        authError={authError ?? (session.connectionStatus === "needs_reauth" ? "session expired" : null)}
        features={[
          {
            title: "Two-tier timeline",
            desc: "Auto snapshots are scrub points to inspect and diff. Saved checkpoints are the ones you can fork.",
          },
          {
            title: "File-tree + line diff",
            desc: "Compare any two snapshots, split or unified, including same-size edits a size-only tree would miss.",
          },
          {
            title: "Fork & re-prompt",
            desc: "Branch from a checkpoint, hand the fork to a different harness, and keep the lineage in one tree.",
          },
        ]}
      />
    );
  }
  return <Workspace session={session} reloadSession={loadSession} />;
}

function Workspace({ session, reloadSession }: { session: SessionInfo; reloadSession: () => Promise<void> }) {
  const reauthHref = `/auth/boat/start?mode=${session.mode === "demo" ? "demo" : "live"}`;

  const [sandboxes, setSandboxes] = useState<SandboxListItem[] | null>(null);
  const [sandboxError, setSandboxError] = useState<ApiError | Error | null>(null);
  const [sandboxId, setSandboxId] = useState<string | null>(sandboxFromHash);
  const [timeline, setTimeline] = useState<TimelineResponse | null>(null);
  const [timelineError, setTimelineError] = useState<string | null>(null);
  const [branches, setBranches] = useState<BranchesResponse | null>(null);

  const [baseId, setBaseId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [view, setView] = useState<DiffView>(readStoredView);

  const [events, setEvents] = useState<BoatEvent[]>([]);
  const [forkTarget, setForkTarget] = useState<ForkTarget | null>(null);
  const [forkBusy, setForkBusy] = useState(false);
  const [forkError, setForkError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(true);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const sandboxRef = useRef(sandboxId);
  sandboxRef.current = sandboxId;
  // While true, the diff follows HEAD: a new snapshot becomes the Target with its predecessor as Base.
  const followHeadRef = useRef(true);
  // True once the reader picked a file by hand: it then stays selected while they scrub.
  const pathPinnedRef = useRef(false);
  // File shown before the Base/Target pair changed; re-selected if the new pair still has it.
  const preferredPathRef = useRef<string | null>(null);
  const selectedPathRef = useRef<string | null>(null);
  selectedPathRef.current = selectedPath;
  const forkKeyRef = useRef("");
  const toastSeq = useRef(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissToast = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const toast = useCallback(
    (tone: Toast["tone"], text: string, action?: Toast["action"]) => {
      const id = ++toastSeq.current;
      setToasts((list) => [...list.slice(-3), { id, tone, text, action }]);
      setTimeout(() => dismissToast(id), action ? 12_000 : 6_000);
    },
    [dismissToast]
  );

  const mergeEvents = useCallback((incoming: readonly BoatEvent[]) => {
    if (incoming.length === 0) return;
    setEvents((prev) => {
      const byId = new Map(prev.map((e) => [e.id, e]));
      for (const ev of incoming) byId.set(ev.id, ev);
      return Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
    });
  }, []);

  // --- Loading ---

  const loadSandboxes = useCallback(async () => {
    try {
      const res = await api<{ sandboxes: SandboxListItem[] }>("/api/sandboxes");
      setSandboxes(res.sandboxes);
      setSandboxError(null);
      setSandboxId((current) =>
        current && res.sandboxes.some((s) => s.id === current) ? current : (res.sandboxes[0]?.id ?? null)
      );
    } catch (err) {
      setSandboxes([]);
      setSandboxError(err instanceof Error ? err : new Error("Could not list sandboxes"));
    }
  }, []);

  const loadBranches = useCallback(async () => {
    try {
      setBranches(await api<BranchesResponse>("/api/rewind/branches"));
    } catch {
      // The tree is secondary; the timeline still works without it.
    }
  }, []);

  const loadTimeline = useCallback(
    async (id: string) => {
      try {
        const res = await api<TimelineResponse>(`/api/rewind/sandboxes/${id}/timeline`);
        if (sandboxRef.current !== id) return;
        setTimeline(res);
        setTimelineError(null);
        mergeEvents(res.events);
      } catch (err) {
        if (sandboxRef.current !== id) return;
        setTimelineError(errorMessage(err));
        if (err instanceof ApiError && err.status === 401) void reloadSession();
      }
    },
    [mergeEvents, reloadSession]
  );

  useEffect(() => {
    void loadSandboxes();
    void loadBranches();
  }, [loadSandboxes, loadBranches, session.activeOrgId]);

  useEffect(() => {
    const onHash = () => {
      const id = sandboxFromHash();
      if (id) setSandboxId(id);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // Switching sandbox resets every per-sandbox view, then loads the new timeline.
  useEffect(() => {
    setTimeline(null);
    setTimelineError(null);
    setDiff(null);
    setDiffError(null);
    setBaseId(null);
    setTargetId(null);
    setSelectedPath(null);
    setEvents([]);
    followHeadRef.current = true;
    pathPinnedRef.current = false;
    preferredPathRef.current = null;
    if (!sandboxId) return;
    if (window.location.hash !== `#${sandboxId}`) window.history.replaceState(null, "", `#${sandboxId}`);
    void loadTimeline(sandboxId);
    const poll = setInterval(() => void loadTimeline(sandboxId), 20_000);
    return () => clearInterval(poll);
  }, [sandboxId, loadTimeline]);

  const scheduleRefresh = useCallback(
    (delayMs: number) => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        const id = sandboxRef.current;
        if (id) void loadTimeline(id);
      }, delayMs);
    },
    [loadTimeline]
  );
  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
    },
    []
  );

  // --- Live agent events ---

  const streamUrl = useSettled(sandboxId ? `/api/rewind/sandboxes/${sandboxId}/events/stream` : null, 120);
  const stream = useEventStream<unknown>(
    streamUrl,
    (name, data) => {
      if (name === "snapshot") {
        mergeEvents((data as { events?: BoatEvent[] }).events ?? []);
      } else if (name === "event") {
        const ev = data as BoatEvent;
        mergeEvents([ev]);
        // A new prompt changes the turn list; a finished response means Boat just took a snapshot.
        if (ev.type === "prompt" || (ev.type === "response" && ev.data?.is_streaming === false)) scheduleRefresh(700);
      } else if (name === "auth_required") {
        void reloadSession();
      }
    }
  );

  const turns = useMemo(() => foldTurns(events), [events]);

  // --- Base / Target selection ---

  const nodes = timeline?.nodes ?? NO_NODES;
  const selectableNodes = useMemo(() => nodes.filter((n) => n.snapshotId !== null), [nodes]);
  const latestNode = useMemo(
    () => [...selectableNodes].reverse().find((n) => n.generation !== null) ?? selectableNodes[selectableNodes.length - 1],
    [selectableNodes]
  );

  /**
   * Every Base/Target change goes through here. The file selection is cleared so the next request
   * asks for the tree first; a path is only requested once it is known to exist in the new pair.
   */
  const applyPair = useCallback((base: string | null, target: string | null) => {
    preferredPathRef.current = selectedPathRef.current ?? preferredPathRef.current;
    setSelectedPath(null);
    setBaseId(base);
    setTargetId(target);
  }, []);

  useEffect(() => {
    if (!latestNode) return;
    const ids = new Set(selectableNodes.map((n) => n.snapshotId));
    const targetValid = targetId !== null && ids.has(targetId);
    if (!targetValid || (followHeadRef.current && targetId !== latestNode.snapshotId)) {
      applyPair(latestNode.previousSnapshotId ?? latestNode.snapshotId, latestNode.snapshotId);
    } else if (baseId === null || !ids.has(baseId)) {
      applyPair(latestNode.previousSnapshotId ?? latestNode.snapshotId, targetId);
    }
  }, [latestNode, selectableNodes, targetId, baseId, applyPair]);

  const scrubTo = useCallback(
    (node: TimelineNode) => {
      if (!node.snapshotId) return;
      followHeadRef.current = node.snapshotId === latestNode?.snapshotId;
      applyPair(node.previousSnapshotId ?? node.snapshotId, node.snapshotId);
    },
    [latestNode, applyPair]
  );
  const pickBase = useCallback(
    (id: string) => {
      followHeadRef.current = false;
      applyPair(id, targetId);
    },
    [applyPair, targetId]
  );
  const pickTarget = useCallback(
    (id: string) => {
      followHeadRef.current = false;
      applyPair(baseId, id);
    },
    [applyPair, baseId]
  );
  const swap = useCallback(() => {
    followHeadRef.current = false;
    applyPair(targetId, baseId);
  }, [applyPair, baseId, targetId]);
  const diffPrevious = useCallback(() => {
    const node = selectableNodes.find((n) => n.snapshotId === targetId);
    if (node) scrubTo(node);
  }, [selectableNodes, targetId, scrubTo]);
  const diffLastTurn = useCallback(() => {
    if (latestNode) scrubTo(latestNode);
  }, [latestNode, scrubTo]);

  // --- Diff ---

  useEffect(() => {
    if (!baseId || !targetId) return;
    const controller = new AbortController();
    setDiffLoading(true);
    const qs = new URLSearchParams({ from: baseId, to: targetId });
    if (selectedPath) qs.set("path", selectedPath);
    api<DiffResponse>(`/api/rewind/diff?${qs.toString()}`, { signal: controller.signal })
      .then((res) => {
        setDiffError(null);
        if (!selectedPath) {
          // Tree-only answer: keep the reader's pinned file if this pair has it, else show a change.
          const preferred = res.files.find((f) => f.path === preferredPathRef.current);
          const keep = preferred && (pathPinnedRef.current || preferred.status !== "unchanged");
          const next = keep ? preferred : res.files.find((f) => f.status !== "unchanged");
          if (!keep) pathPinnedRef.current = false;
          if (next) {
            // The follow-up request returns this tree plus the file; commit both together.
            setSelectedPath(next.path);
            return;
          }
        }
        setDiff(res);
        setDiffLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.code === "path_not_in_snapshots") {
          // The selected file does not exist in this pair of snapshots; fall back to the tree.
          setSelectedPath(null);
          return;
        }
        setDiffError(errorMessage(err));
        setDiffLoading(false);
      });
    return () => controller.abort();
  }, [baseId, targetId, selectedPath]);

  const selectPath = useCallback((path: string) => {
    pathPinnedRef.current = true;
    setSelectedPath(path);
  }, []);

  const changeView = useCallback((next: DiffView) => {
    setView(next);
    try {
      window.localStorage.setItem("rewind.view", next);
    } catch {
      // Private mode: the choice just does not persist.
    }
  }, []);

  // --- Actions ---

  const selectSandbox = useCallback((id: string) => setSandboxId(id), []);

  const selectOrg = useCallback(
    async (orgId: string) => {
      try {
        await api("/api/org", { method: "POST", body: { orgId } });
        setSandboxId(null);
        await reloadSession();
      } catch (err) {
        toast("error", errorMessage(err));
      }
    },
    [reloadSession, toast]
  );

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      window.location.assign("/");
    }
  }, []);

  const pollCheckpoint = useCallback(
    async (id: string, name: string) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        await new Promise((r) => setTimeout(r, 1500));
        if (sandboxRef.current !== id) return;
        try {
          const res = await api<CheckpointResponse>(`/api/rewind/sandboxes/${id}/checkpoints/${name}/status`);
          if (res.checkpoint.status === "saving") continue;
          if (res.checkpoint.status === "ready") toast("ok", `Checkpoint ${name} is ready to fork.`);
          else toast("error", `Checkpoint ${name} ${res.checkpoint.status === "missing" ? "disappeared" : "failed to save"}.`);
          void loadTimeline(id);
          return;
        } catch {
          // Transient failure: keep polling until the attempt budget runs out.
        }
      }
    },
    [loadTimeline, toast]
  );

  const saveCheckpoint = useCallback(async () => {
    const id = sandboxRef.current;
    if (!id || saving) return;
    setSaving(true);
    try {
      const lastTurn = turns[turns.length - 1];
      const res = await api<CheckpointResponse>(`/api/rewind/sandboxes/${id}/checkpoints`, {
        method: "POST",
        body: { label: lastTurn?.prompt ? `After: ${truncate(lastTurn.prompt, 90)}` : undefined },
      });
      if (res.checkpoint.status === "ready") {
        toast("ok", `Saved checkpoint ${res.checkpoint.name}. You can fork from it now.`);
      } else {
        toast("warn", `Checkpoint ${res.checkpoint.name} is still saving…`);
        void pollCheckpoint(id, res.checkpoint.name);
      }
      await loadTimeline(id);
    } catch (err) {
      toast("error", errorMessage(err));
    } finally {
      setSaving(false);
    }
  }, [saving, turns, toast, loadTimeline, pollCheckpoint]);

  const openFork = useCallback((target: ForkTarget) => {
    // One key per opened dialog: retrying a failed confirm cannot create a second sandbox.
    forkKeyRef.current = newIdempotencyKey();
    setForkError(null);
    setForkTarget(target);
  }, []);

  const confirmFork = useCallback(
    async (request: ForkRequest) => {
      const id = sandboxRef.current;
      if (!id) return;
      setForkBusy(true);
      setForkError(null);
      try {
        const res = await api<ForkResponse>("/api/rewind/fork", {
          method: "POST",
          headers: { "Idempotency-Key": forkKeyRef.current },
          body: {
            mode: request.target.mode,
            parentSandboxId: id,
            ...(request.target.mode === "checkpoint" ? { savedSnapshotName: request.target.checkpoint.name } : {}),
            ...(request.prompt ? { prompt: request.prompt, provider: request.provider, model: request.model } : {}),
            confirmCost: true,
          },
        });
        setForkTarget(null);
        const forkId = res.branch.sandboxId;
        toast("ok", `Branch ${res.branch.sandboxName ?? forkId} created.`, {
          label: "Open branch",
          run: () => selectSandbox(forkId),
        });
        if (res.reprompt && !res.reprompt.sent) {
          toast("warn", `The fork is up, but the prompt was not delivered: ${res.reprompt.message}`);
        }
        await Promise.all([loadSandboxes(), loadBranches(), loadTimeline(id)]);
      } catch (err) {
        setForkError(errorMessage(err));
      } finally {
        setForkBusy(false);
      }
    },
    [toast, selectSandbox, loadSandboxes, loadBranches, loadTimeline]
  );

  const deleteBranch = useCallback(
    async (id: string) => {
      setDeletingId(id);
      try {
        await api(`/api/rewind/sandboxes/${id}`, { method: "DELETE" });
        toast("ok", `Deleted branch ${id}.`);
        if (sandboxRef.current === id) {
          const parent = branches?.branches.find((b) => b.sandboxId === id)?.parentSandboxId ?? null;
          setSandboxId(parent);
        }
        await Promise.all([loadSandboxes(), loadBranches()]);
      } catch (err) {
        toast("error", errorMessage(err));
      } finally {
        setDeletingId(null);
      }
    },
    [branches, toast, loadSandboxes, loadBranches]
  );

  const sendPrompt = useCallback(
    async (draft: PromptDraft): Promise<boolean> => {
      const id = sandboxRef.current;
      if (!id) return false;
      setSending(true);
      try {
        const conversationId = draft.startNew ? null : (turns[turns.length - 1]?.conversationId ?? null);
        const res = await api<PromptResponse>(`/api/rewind/sandboxes/${id}/prompt`, {
          method: "POST",
          body: {
            prompt: draft.prompt,
            provider: draft.provider,
            model: draft.model.trim() || undefined,
            ...(draft.startNew ? { new: true } : conversationId ? { conversationId } : {}),
            marker: draft.marker || undefined,
          },
        });
        if (res.marker?.recorded) toast("ok", `Rewind point ${res.marker.checkpoint.name} saved before the turn.`);
        else if (res.marker) toast("warn", res.marker.message);
        scheduleRefresh(300);
        return true;
      } catch (err) {
        toast("error", errorMessage(err));
        return false;
      } finally {
        setSending(false);
      }
    },
    [turns, toast, scheduleRefresh]
  );

  // --- Render ---

  const caps = timeline?.capabilities ?? null;
  const allowanceLeft = timeline?.allowance?.remaining ?? null;
  const openableIds = useMemo(() => new Set((sandboxes ?? []).map((s) => s.id)), [sandboxes]);
  const currentSandbox = sandboxes?.find((s) => s.id === sandboxId) ?? null;
  const missingSandboxRead = sandboxError instanceof ApiError && sandboxError.status === 403;

  return (
    <div className="flex min-h-full flex-col bg-zinc-950 text-zinc-100 lg:h-screen lg:overflow-hidden">
      <AppHeader
        appName="Rewind"
        subtitle="Time-travel undo & branching for coding agents"
        accentDotClass="bg-sky-400 shadow-[0_0_10px_2px_rgba(56,189,248,0.6)]"
        session={session}
        onSelectOrg={(orgId) => void selectOrg(orgId)}
        onLogout={() => void logout()}
        rightSlot={
          sandboxes && sandboxes.length > 0 ? (
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200">
              <GitBranch className="h-3.5 w-3.5 text-sky-400" />
              <select
                value={sandboxId ?? ""}
                data-testid="sandbox-select"
                aria-label="Sandbox"
                onChange={(e) => selectSandbox(e.target.value)}
                className="max-w-[220px] cursor-pointer appearance-none truncate bg-transparent pr-5 font-mono text-slate-100 focus:outline-none"
              >
                {sandboxes.map((s) => (
                  <option key={s.id} value={s.id} className="bg-slate-900">
                    {s.labels?.app === "rewind" ? "↳ " : ""}
                    {s.name} · {s.id}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden className="pointer-events-none -ml-4 h-3 w-3 shrink-0 text-slate-400" />
            </label>
          ) : null
        }
      />

      {caps?.readOnly && (
        <div
          data-testid="readonly-banner"
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-sky-500/20 bg-sky-500/[0.07] px-5 py-1.5 text-xs text-sky-100"
        >
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <Eye className="h-3.5 w-3.5 text-sky-400" />
            Read-only inspector
          </span>
          <span className="text-sky-200/70">
            Timeline, snapshots and diffs all work. Saving checkpoints and forking are off for this sign-in.
          </span>
          <a href={reauthHref} className="font-medium text-sky-300 underline-offset-2 hover:underline">
            Re-authorize to enable them
          </a>
        </div>
      )}

      {sandboxes === null ? (
        <div className="flex flex-1 items-center justify-center text-zinc-500">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : !sandboxId ? (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState
            icon={<History className="h-9 w-9" />}
            title={missingSandboxRead ? "Rewind cannot see your sandboxes" : "No sandboxes in this organization"}
            detail={
              missingSandboxRead ? (
                <ScopeHint scopes={["sandbox.read"]} action="Listing sandboxes" reauthHref={reauthHref} />
              ) : (
                (sandboxError?.message ??
                  "Create a sandbox in Boat (or switch organization above) and it will show up here with its snapshot timeline.")
              )
            }
          />
        </div>
      ) : (
        <main
          className={`grid min-h-0 flex-1 grid-cols-1 gap-3 p-3 lg:grid-cols-[320px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)_auto] xl:grid-rows-1 ${
            agentOpen ? "xl:grid-cols-[340px_minmax(0,1fr)_380px]" : "xl:grid-cols-[340px_minmax(0,1fr)_auto]"
          }`}
        >
          <div className="flex min-h-0 flex-col gap-3">
            <Panel
              title="Branch tree"
              icon={<GitBranch className="h-3.5 w-3.5 text-emerald-400" />}
              className="max-h-64 shrink-0 lg:max-h-[34%]"
              bodyClassName="overflow-y-auto"
            >
              <BranchTree
                tree={branches?.tree ?? []}
                currentSandboxId={sandboxId}
                currentSandboxName={currentSandbox?.name ?? timeline?.sandbox.name ?? null}
                openableIds={openableIds}
                capabilities={caps}
                reauthHref={reauthHref}
                deletingId={deletingId}
                onSelect={selectSandbox}
                onDelete={(id) => void deleteBranch(id)}
              />
            </Panel>

            <Panel
              title="Timeline"
              icon={<History className="h-3.5 w-3.5 text-sky-400" />}
              testId="panel-timeline"
              className="max-h-[640px] min-h-80 flex-1 lg:max-h-none"
              actions={
                timeline && (
                  <>
                    <AllowanceMeter timeline={timeline} />
                    <SaveCheckpointButton
                      capabilities={timeline.capabilities}
                      allowanceLeft={allowanceLeft}
                      saving={saving}
                      onClick={() => void saveCheckpoint()}
                    />
                  </>
                )
              }
            >
              {timeline ? (
                <Timeline
                  timeline={timeline}
                  baseId={baseId}
                  targetId={targetId}
                  reauthHref={reauthHref}
                  onFork={openFork}
                  onScrub={scrubTo}
                  onSetBase={pickBase}
                  onSetTarget={pickTarget}
                />
              ) : timelineError ? (
                <EmptyState title="Could not load this timeline" detail={timelineError} />
              ) : (
                <div className="flex h-full items-center justify-center text-zinc-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                </div>
              )}
            </Panel>
          </div>

          <Panel
            title="Snapshot diff"
            icon={<GitCompareArrows className="h-3.5 w-3.5 text-sky-400" />}
            className="h-[680px] lg:h-auto"
            testId="diff-section"
          >
            {timeline && !timeline.capabilities.canInspect && timeline.nodes.length === 0 ? (
              <EmptyState
                icon={<GitCompareArrows className="h-8 w-8" />}
                title="Snapshots are not available to Rewind"
                detail={
                  <ScopeHint
                    scopes={timeline.capabilities.missing.inspect}
                    action="Inspecting and diffing snapshots"
                    reauthHref={reauthHref}
                  />
                }
              />
            ) : (
              <DiffPanel
                nodes={nodes}
                baseId={baseId}
                targetId={targetId}
                diff={diff}
                loading={diffLoading}
                error={diffError}
                selectedPath={selectedPath}
                view={view}
                onSelectBase={pickBase}
                onSelectTarget={pickTarget}
                onSwap={swap}
                onDiffPrevious={diffPrevious}
                onSelectPath={selectPath}
                onViewChange={changeView}
              />
            )}
          </Panel>

          <div
            className={`min-h-0 lg:col-span-2 xl:col-span-1 ${agentOpen ? "h-[520px] lg:h-[340px] xl:h-auto" : ""}`}
          >
            {agentOpen && caps ? (
              <AgentPanel
                events={events}
                turns={turns}
                connected={stream.connected}
                streamError={stream.error}
                capabilities={caps}
                allowanceLeft={allowanceLeft}
                reauthHref={reauthHref}
                sending={sending}
                saving={saving}
                onSend={sendPrompt}
                onSaveCheckpoint={() => void saveCheckpoint()}
                onDiffLastTurn={diffLastTurn}
                onCollapse={() => setAgentOpen(false)}
              />
            ) : (
              <button
                type="button"
                onClick={() => setAgentOpen(true)}
                data-testid="agent-expand"
                title="Open the agent turn stream"
                className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-zinc-800/80 bg-zinc-900/40 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-100 xl:h-full xl:w-10 xl:flex-col xl:[writing-mode:vertical-rl]"
              >
                <PanelRightOpen className="h-3.5 w-3.5 xl:rotate-90" />
                <Bot className="h-3.5 w-3.5 text-sky-400 xl:rotate-90" />
                Agent stream
              </button>
            )}
          </div>
        </main>
      )}

      {forkTarget && timeline && (
        <ForkModal
          target={forkTarget}
          sandbox={timeline.sandbox}
          capabilities={timeline.capabilities}
          reauthHref={reauthHref}
          busy={forkBusy}
          error={forkError}
          onConfirm={(request) => void confirmFork(request)}
          onClose={() => setForkTarget(null)}
        />
      )}

      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            data-testid="toast"
            data-tone={t.tone}
            className={`rw-rise pointer-events-auto flex items-start gap-3 rounded-lg border px-3 py-2.5 text-xs shadow-xl shadow-black/50 backdrop-blur ${
              t.tone === "ok"
                ? "border-emerald-500/40 bg-emerald-950/90 text-emerald-100"
                : t.tone === "warn"
                  ? "border-amber-500/40 bg-amber-950/90 text-amber-100"
                  : "border-rose-500/40 bg-rose-950/90 text-rose-100"
            }`}
          >
            <span className="min-w-0 flex-1 leading-relaxed">{t.text}</span>
            {t.action && (
              <button
                type="button"
                data-testid="toast-action"
                onClick={() => {
                  t.action!.run();
                  dismissToast(t.id);
                }}
                className="shrink-0 cursor-pointer rounded bg-white/10 px-2 py-1 font-semibold hover:bg-white/20"
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => dismissToast(t.id)}
              className="shrink-0 cursor-pointer rounded p-0.5 opacity-60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
