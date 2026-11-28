import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { BoatLimits, SessionInfo } from "@suite/boat-core";
import { AppHeader, SignInWithBoatCard } from "@suite/ui";
import { ChevronDown, ChevronUp, Loader2, Swords } from "lucide-react";
import type { MultiverseConfig, RunView } from "../shared/types.ts";
import { api, ApiError, type ProviderModels, type SandboxSummary } from "./api.ts";
import { Arena, type ReapOutcome } from "./components/Arena.tsx";
import { ErrorNote } from "./components/bits.tsx";
import { ConcurrencyMeter } from "./components/ConcurrencyMeter.tsx";
import { Launcher } from "./components/Launcher.tsx";
import { RunHistoryBar } from "./components/RunHistoryBar.tsx";
import { readCapacity } from "./runState.ts";
import { useRunStream } from "./useRunStream.ts";

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function readUrlParam(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}

function setUrlParam(name: string, value: string | null): void {
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  window.history.replaceState(null, "", url);
}

function SignedIn({
  session,
  reloadSession,
}: {
  session: SessionInfo;
  reloadSession: () => Promise<void>;
}) {
  const [config, setConfig] = useState<MultiverseConfig | null>(null);
  const [sandboxes, setSandboxes] = useState<SandboxSummary[]>([]);
  const [sandboxesError, setSandboxesError] = useState<string | null>(null);
  const [limits, setLimits] = useState<BoatLimits | null>(null);
  const [limitsError, setLimitsError] = useState<string | null>(null);
  const [providerModels, setProviderModels] = useState<ProviderModels>({});
  const [runs, setRuns] = useState<RunView[] | null>(null);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [launcherOpen, setLauncherOpen] = useState(true);
  const [outcome, setOutcome] = useState<ReapOutcome | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const launcherRef = useRef<HTMLDivElement>(null);

  const stream = useRunStream(activeRunId);
  const streamRun = stream.run && stream.run.id === activeRunId ? stream.run : null;
  const activeRun = streamRun ?? runs?.find((r) => r.id === activeRunId) ?? null;

  const refreshLimits = useCallback(async () => {
    try {
      setLimits(await api.limits());
      setLimitsError(null);
    } catch (e) {
      setLimitsError(message(e, "Could not read account limits."));
    }
  }, []);

  const refreshSandboxes = useCallback(async () => {
    try {
      setSandboxes(await api.sandboxes());
      setSandboxesError(null);
    } catch (e) {
      setSandboxes([]);
      setSandboxesError(
        e instanceof ApiError && e.status === 403
          ? "The sandbox.read permission was not granted, so sandboxes cannot be listed."
          : message(e, "Could not list sandboxes.")
      );
    }
  }, []);

  const refreshRuns = useCallback(async () => {
    try {
      const list = await api.listRuns();
      setRuns(list);
      return list;
    } catch (e) {
      setPageError(message(e, "Could not load run history."));
      return null;
    }
  }, []);

  const applyRun = useCallback(
    (run: RunView) => {
      setRuns((cur) => (cur ? cur.map((r) => (r.id === run.id ? run : r)) : cur));
      stream.applyRun(run);
    },
    // stream.applyRun is a new function each render but only varies with the run it follows.
    [activeRunId]
  );

  // First load.
  useEffect(() => {
    api.config().then(setConfig).catch((e) => setPageError(message(e, "Could not load the arena settings.")));
    api.providerModels().then(setProviderModels).catch(() => setProviderModels({}));
    void refreshRuns().then((list) => {
      if (!list) return;
      const wanted = readUrlParam("run");
      const initial = list.find((r) => r.id === wanted) ?? list[0] ?? null;
      setActiveRunId(initial?.id ?? null);
      setLauncherOpen(initial === null);
    });
  }, [refreshRuns]);

  // Sandboxes and limits belong to the active organization.
  useEffect(() => {
    void refreshSandboxes();
    void refreshLimits();
  }, [session.activeOrgId, refreshSandboxes, refreshLimits]);

  useEffect(() => {
    const iv = setInterval(() => void refreshLimits(), 15_000);
    return () => clearInterval(iv);
  }, [refreshLimits]);

  // Keep history in step with the live run.
  useEffect(() => {
    if (!streamRun) return;
    setRuns((cur) => (cur ? cur.map((r) => (r.id === streamRun.id ? streamRun : r)) : cur));
  }, [streamRun]);

  // Forks appearing or disappearing change both the meter and the sandbox list.
  const forkSignal = `${activeRun?.id}:${activeRun?.status}:${activeRun?.liveForkCount}`;
  useEffect(() => {
    if (!activeRun) return;
    void refreshLimits();
    void refreshSandboxes();
  }, [forkSignal]);

  // Runs racing in the background only change when asked about.
  const othersRacing = Boolean(
    runs?.some((r) => r.id !== activeRunId && (r.status === "racing" || r.status === "launching"))
  );
  useEffect(() => {
    if (!othersRacing) return;
    const iv = setInterval(() => void refreshRuns(), 10_000);
    return () => clearInterval(iv);
  }, [othersRacing, refreshRuns]);

  const selectRun = (runId: string | null) => {
    setActiveRunId(runId);
    setOutcome(null);
    setUrlParam("run", runId);
  };

  const openLauncher = () => {
    setLauncherOpen(true);
    requestAnimationFrame(() => launcherRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const capacity = useMemo(
    () => readCapacity(limits, config?.maxConcurrentSandboxes ?? null),
    [limits, config]
  );

  const onSelectOrg = async (orgId: string) => {
    try {
      await api.setOrg(orgId);
      await reloadSession();
    } catch (e) {
      setPageError(message(e, "Could not switch organization."));
    }
  };

  const onLogout = async () => {
    try {
      await api.logout();
    } finally {
      await reloadSession();
    }
  };

  return (
    <div className="arena-canvas min-h-screen bg-zinc-950 text-zinc-100">
      <AppHeader
        appName="Multiverse"
        subtitle="1 prompt, 2 to 6 coding agents, side by side"
        accentDotClass="bg-fuchsia-400"
        session={session}
        onSelectOrg={(orgId) => void onSelectOrg(orgId)}
        onLogout={() => void onLogout()}
        rightSlot={<ConcurrencyMeter capacity={capacity} error={limitsError} />}
      />

      <main className="max-w-[1600px] mx-auto px-4 md:px-5 py-6 space-y-5">
        {stream.authRequired && (
          <ErrorNote>
            Your Boat connection needs a new sign-in before live updates can continue.{" "}
            <a href="/auth/boat/start" className="underline font-semibold">
              Sign in again
            </a>
          </ErrorNote>
        )}
        {pageError && <ErrorNote onDismiss={() => setPageError(null)}>{pageError}</ErrorNote>}

        <div ref={launcherRef} className="scroll-mt-20">
          {launcherOpen && config ? (
            <div className="space-y-2">
              <Launcher
                session={session}
                config={config}
                sandboxes={sandboxes}
                sandboxesError={sandboxesError}
                capacity={capacity}
                providerModels={providerModels}
                onLaunched={(run) => {
                  setRuns((cur) => [run, ...(cur ?? []).filter((r) => r.id !== run.id)]);
                  selectRun(run.id);
                  setLauncherOpen(false);
                }}
              />
              {activeRun && (
                <button
                  type="button"
                  onClick={() => setLauncherOpen(false)}
                  className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  Hide launcher
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              data-testid="open-launcher"
              onClick={openLauncher}
              disabled={!config}
              className="w-full flex items-center justify-between rounded-2xl border border-zinc-800 bg-zinc-900/60 hover:border-violet-500/50 px-5 py-3.5 text-sm text-zinc-200 transition cursor-pointer disabled:cursor-wait"
            >
              <span className="inline-flex items-center gap-2 font-semibold">
                <Swords className="w-4 h-4 text-violet-400" />
                Arena Launcher
                <span className="font-normal text-zinc-500">Start another race with a new prompt</span>
              </span>
              <ChevronDown className="w-4 h-4 text-zinc-500" />
            </button>
          )}
        </div>

        <RunHistoryBar
          runs={runs ?? []}
          activeRunId={activeRunId}
          onSelect={selectRun}
          onNewRun={openLauncher}
          onReaped={(report) => {
            applyRun(report.run);
            setOutcome({ kind: "reap-all", report });
          }}
        />

        {activeRun ? (
          <Arena
            key={activeRun.id}
            run={activeRun}
            events={streamRun ? stream.events : {}}
            session={session}
            clockOffsetMs={stream.clockOffsetMs}
            connected={stream.connected}
            streamError={stream.streamError}
            onRunChanged={applyRun}
            outcome={outcome}
            onOutcome={setOutcome}
          />
        ) : runs === null ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-zinc-500">
            <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" />
            Loading runs…
          </div>
        ) : (
          <div
            data-testid="arena-empty"
            className="rounded-2xl border border-dashed border-zinc-800 py-16 text-center text-sm text-zinc-500"
          >
            The arena is empty. Pick harnesses above and launch your first race.
          </div>
        )}
      </main>
    </div>
  );
}

export function App() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authError] = useState(() => readUrlParam("auth_error"));

  const reloadSession = useCallback(async () => {
    try {
      setSession(await api.session());
      setLoadError(null);
    } catch (e) {
      setLoadError(message(e, "Could not reach the Multiverse server."));
    }
  }, []);

  useEffect(() => {
    if (authError) setUrlParam("auth_error", null);
    void reloadSession();
  }, [authError, reloadSession]);

  if (!session) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-400 flex flex-col items-center justify-center gap-3 text-sm">
        {loadError ? (
          <>
            <span className="text-rose-300">{loadError}</span>
            <button
              type="button"
              onClick={() => void reloadSession()}
              className="rounded-lg border border-zinc-700 px-3 py-1.5 text-zinc-200 hover:bg-zinc-900 cursor-pointer"
            >
              Try again
            </button>
          </>
        ) : (
          <>
            <Loader2 className="w-5 h-5 animate-spin motion-reduce:animate-none" />
            Loading Multiverse…
          </>
        )}
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <SignInWithBoatCard
        appName="Multiverse"
        tagline="Send one prompt to 2 to 6 coding agent harnesses at once, watch them race side by side, crown a winner and delete the rest."
        accentClass="from-violet-500 to-fuchsia-500"
        requestedScopes={session.requestedScopes}
        liveOAuthConfigured={session.liveOAuthConfigured}
        allowDemo={session.allowDemo}
        authError={
          authError ?? (session.connectionStatus === "needs_reauth" ? "your connection expired" : null)
        }
        features={[
          {
            title: "Parallel race",
            desc: "Claude Code, Codex, Kimi, Mistral, OpenCode and Pi answer the same prompt at the same time.",
          },
          {
            title: "Isolated or $0",
            desc: "Give each harness its own forked sandbox, or untick sandbox.fork and race them on one sandbox for no extra spend.",
          },
          {
            title: "Crown and reap",
            desc: "Pick the winner and every losing fork is deleted. Your base sandbox is never touched.",
          },
        ]}
      />
    );
  }

  // Remount on organization change so sandbox and launcher state start clean.
  return <SignedIn key={session.activeOrgId ?? "personal"} session={session} reloadSession={reloadSession} />;
}
