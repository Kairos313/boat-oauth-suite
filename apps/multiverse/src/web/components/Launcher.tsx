import { useEffect, useMemo, useState } from "react";
import { HARNESS_CATALOG, isValidSandboxId, type SessionInfo } from "@suite/boat-core";
import { CostGuardBanner } from "@suite/ui";
import { Check, GitFork, Loader2, MessagesSquare, Rocket, ShieldCheck, SlidersHorizontal } from "lucide-react";
import {
  ARENA_PROVIDERS,
  type ArenaProvider,
  type MultiverseConfig,
  type RunMode,
  type RunView,
} from "../../shared/types.ts";
import { api, ApiError, type ProviderModels, type SandboxSummary } from "../api.ts";
import { type Capacity, withAlpha } from "../runState.ts";
import { ErrorNote } from "./bits.tsx";

export const DEMO_PROMPTS: Array<{ title: string; prompt: string }> = [
  {
    title: "Build a WebGL particle shader",
    prompt:
      "Build a WebGL particle shader demo: a full-screen canvas with at least 50,000 GPU-animated particles that react to the mouse, written as a single self-contained page under demo/particles/. Include a short README on how it works.",
  },
  {
    title: "Fix auth race condition + tests",
    prompt:
      "Find and fix the race condition in the auth token refresh path, where two concurrent requests can both refresh and one ends up with a revoked token. Add tests that fail before the fix and pass after it, then run the full test suite.",
  },
  {
    title: "Create an interactive Pomodoro timer",
    prompt:
      "Create an interactive Pomodoro timer: 25/5 minute work and break cycles, start, pause and reset, a progress ring, a session counter that survives a reload, and a sound when a cycle ends. Add unit tests for the timer logic.",
  },
];

const DEFAULT_SELECTION: ArenaProvider[] = ["claude-code", "codex", "kimi"];

export function Launcher({
  session,
  config,
  sandboxes,
  sandboxesError,
  capacity,
  providerModels,
  onLaunched,
}: {
  session: SessionInfo;
  config: MultiverseConfig;
  sandboxes: SandboxSummary[];
  sandboxesError: string | null;
  capacity: Capacity | null;
  providerModels: ProviderModels;
  onLaunched: (run: RunView) => void;
}) {
  const canFork = session.capabilities.canForkSandbox;
  const canPrompt = session.capabilities.canPromptAgent;

  const [mode, setMode] = useState<RunMode>(canFork ? "fork" : "conversations");
  const [baseSandboxId, setBaseSandboxId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [selected, setSelected] = useState<ArenaProvider[]>(DEFAULT_SELECTION);
  const [models, setModels] = useState<Partial<Record<ArenaProvider, string>>>({});
  const [showModels, setShowModels] = useState(false);
  const [confirmCost, setConfirmCost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Forks made by earlier runs are poor starting points, so list real sandboxes first.
  const sorted = useMemo(
    () =>
      [...sandboxes].sort(
        (a, b) =>
          Number(a.labels?.app === "multiverse") - Number(b.labels?.app === "multiverse") ||
          a.name.localeCompare(b.name)
      ),
    [sandboxes]
  );

  useEffect(() => {
    if (sorted.length === 0) return;
    if (!sorted.some((s) => s.id === baseSandboxId)) setBaseSandboxId(sorted[0]!.id);
  }, [sorted, baseSandboxId]);

  useEffect(() => {
    if (!canFork && mode === "fork") setMode("conversations");
  }, [canFork, mode]);

  // In fork mode every harness needs a free sandbox slot on the account.
  const forkRoom = capacity?.available ?? null;
  const maxSelectable =
    mode === "fork" && forkRoom !== null ? Math.min(config.maxSlots, forkRoom) : config.maxSlots;
  const forkBlocked = mode === "fork" && maxSelectable < config.minSlots;

  useEffect(() => {
    if (mode !== "fork" || forkBlocked) return;
    setSelected((cur) => (cur.length > maxSelectable ? cur.slice(0, maxSelectable) : cur));
  }, [mode, maxSelectable, forkBlocked]);

  // Any change to what would be forked needs a fresh confirmation.
  useEffect(() => {
    setConfirmCost(false);
  }, [mode, selected.length, baseSandboxId]);

  const toggle = (provider: ArenaProvider) => {
    setSelected((cur) => {
      if (cur.includes(provider)) return cur.filter((p) => p !== provider);
      if (cur.length >= maxSelectable) return cur;
      // Keep lanes in catalog order regardless of click order.
      return ARENA_PROVIDERS.filter((p) => p === provider || cur.includes(p));
    });
  };

  const count = selected.length;
  const base = sorted.find((s) => s.id === baseSandboxId);
  const baseValid = isValidSandboxId(baseSandboxId.trim());
  const problems: string[] = [];
  if (!canPrompt) problems.push("The agent.prompt permission was not granted, so harnesses cannot be started.");
  if (!baseValid) problems.push("Pick a base sandbox.");
  if (!prompt.trim()) problems.push("Enter a prompt.");
  if (count < config.minSlots) problems.push(`Pick at least ${config.minSlots} harnesses.`);
  if (forkBlocked) problems.push("Not enough free sandbox slots to fork. Use Zero-Spend mode.");
  if (mode === "fork" && !forkBlocked && !confirmCost) problems.push("Confirm the fork cost.");
  const ready = problems.length === 0 && !busy;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const run = await api.launchRun({
        baseSandboxId: baseSandboxId.trim(),
        prompt: prompt.trim(),
        mode,
        harnesses: selected.map((provider) => ({ provider, model: models[provider]?.trim() || null })),
        confirmCost: mode === "fork" ? confirmCost : undefined,
        wait: false,
      });
      setConfirmCost(false);
      onLaunched(run);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The launch failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const ttlMinutes = Math.round(config.forkTtlSeconds / 60);

  return (
    <section
      data-testid="launcher"
      aria-label="Arena launcher"
      className="rounded-2xl border border-zinc-800 bg-zinc-900/60 shadow-[0_0_60px_-30px_rgba(139,92,246,0.6)] overflow-hidden"
    >
      <div className="h-1 bg-gradient-to-r from-violet-500 via-fuchsia-500 to-violet-500" />
      <div className="p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white tracking-tight">Arena Launcher</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              One prompt, {config.minSlots} to {config.maxSlots} coding agents, started together.
            </p>
          </div>
          <span className="font-mono text-xs text-zinc-500" data-testid="selection-count">
            {count} of {maxSelectable} harnesses
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-5">
          <div className="space-y-2">
            <label htmlFor="mv-base" className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Base sandbox
            </label>
            {sorted.length > 0 ? (
              <select
                id="mv-base"
                data-testid="base-sandbox"
                value={baseSandboxId}
                onChange={(e) => setBaseSandboxId(e.target.value)}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-violet-500 cursor-pointer"
              >
                {sorted.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.id}
                    {s.labels?.app === "multiverse" ? " (fork)" : ""}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="mv-base"
                data-testid="base-sandbox"
                value={baseSandboxId}
                onChange={(e) => setBaseSandboxId(e.target.value)}
                placeholder="bx_…"
                spellCheck={false}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm font-mono text-zinc-100 focus:outline-none focus:border-violet-500"
              />
            )}
            <p className="text-[11px] text-zinc-500 leading-relaxed">
              {sandboxesError
                ? `${sandboxesError} Type a sandbox id instead.`
                : sorted.length === 0
                  ? "No sandboxes found in this organization. Type a sandbox id."
                  : base
                    ? `${base.type ?? "default"} · ${base.state}${
                        mode === "fork" && !base.snapshotAvailable
                          ? " · no snapshot yet, so forking may fail"
                          : ""
                      }`
                    : ""}
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="mv-prompt" className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Shared prompt
            </label>
            <textarea
              id="mv-prompt"
              data-testid="prompt-input"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              placeholder="What should every harness build?"
              className="w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-violet-500 resize-y"
            />
            <div className="flex flex-wrap gap-2">
              {DEMO_PROMPTS.map((p) => (
                <button
                  key={p.title}
                  type="button"
                  data-testid="demo-prompt"
                  onClick={() => setPrompt(p.prompt)}
                  className="rounded-full border border-violet-500/30 bg-violet-500/10 px-3 py-1 text-xs text-violet-200 hover:bg-violet-500/20 transition cursor-pointer"
                >
                  {p.title}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Harnesses</span>
            <button
              type="button"
              onClick={() => setShowModels((v) => !v)}
              aria-expanded={showModels}
              className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {showModels ? "Hide models" : "Choose models"}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
            {ARENA_PROVIDERS.map((provider) => {
              const info = HARNESS_CATALOG[provider];
              const on = selected.includes(provider);
              const locked = !on && count >= maxSelectable;
              const listId = `mv-models-${provider}`;
              return (
                <div
                  key={provider}
                  className="rounded-xl border transition"
                  style={{
                    borderColor: on ? info.accent : "rgb(39 39 42)",
                    backgroundColor: on ? withAlpha(info.accent, 0.1) : "rgb(9 9 11 / 0.6)",
                    boxShadow: on ? `0 0 24px -12px ${info.accent}` : undefined,
                  }}
                >
                  <button
                    type="button"
                    data-testid={`harness-card-${provider}`}
                    aria-pressed={on}
                    disabled={locked}
                    onClick={() => toggle(provider)}
                    title={locked ? `Only ${maxSelectable} harnesses fit right now` : undefined}
                    className="w-full text-left p-3 space-y-2 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <div className="flex items-center justify-between">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: info.accent }} />
                      <span
                        className="w-4 h-4 rounded border flex items-center justify-center"
                        style={{
                          borderColor: on ? info.accent : "rgb(63 63 70)",
                          backgroundColor: on ? info.accent : "transparent",
                        }}
                      >
                        {on && <Check className="w-3 h-3 text-zinc-950" strokeWidth={3} />}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-white">{info.label}</div>
                    <div className="text-[11px] font-mono text-zinc-500 truncate">
                      {models[provider]?.trim() || "default model"}
                    </div>
                  </button>
                  {showModels && on && (
                    <div className="px-3 pb-3">
                      <label className="sr-only" htmlFor={`mv-model-${provider}`}>
                        Model for {info.label}
                      </label>
                      <input
                        id={`mv-model-${provider}`}
                        list={listId}
                        value={models[provider] ?? ""}
                        onChange={(e) => setModels((m) => ({ ...m, [provider]: e.target.value }))}
                        placeholder="default"
                        spellCheck={false}
                        className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] font-mono text-zinc-100 focus:outline-none focus:border-violet-500"
                      />
                      <datalist id={listId}>
                        {(providerModels[provider] ?? []).map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-3">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Execution mode</span>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3" role="radiogroup" aria-label="Execution mode">
            <button
              type="button"
              role="radio"
              aria-checked={mode === "fork"}
              data-testid="mode-fork"
              disabled={!canFork}
              onClick={() => setMode("fork")}
              className={`text-left rounded-xl border p-4 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
                mode === "fork"
                  ? "border-violet-500 bg-violet-500/10"
                  : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700"
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <GitFork className="w-4 h-4 text-violet-400" />
                Isolated Forks
              </div>
              <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                {canFork
                  ? `Each harness gets its own ${config.forkSize} fork of the base sandbox. Clean comparison, billed to your account.`
                  : "Needs the sandbox.fork permission, which was not granted at sign-in."}
              </p>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "conversations"}
              data-testid="mode-conversations"
              onClick={() => setMode("conversations")}
              className={`text-left rounded-xl border p-4 transition cursor-pointer ${
                mode === "conversations"
                  ? "border-emerald-500 bg-emerald-500/10"
                  : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700"
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <MessagesSquare className="w-4 h-4 text-emerald-400" />
                Zero-Spend Mode ($0 extra)
              </div>
              <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                Every harness runs as its own conversation on the one base sandbox. No new sandboxes.
              </p>
            </button>
          </div>

          {mode === "fork" && forkBlocked && capacity && (
            <ErrorNote>
              {capacity.running} of {capacity.max} sandboxes are already running, which leaves room for{" "}
              {capacity.available}. A race needs at least {config.minSlots} forks. Zero-Spend mode needs none.
            </ErrorNote>
          )}

          {mode === "fork" && !forkBlocked && (
            <div className="space-y-2" data-testid="cost-guard">
              <CostGuardBanner
                title={`Fork ${count} ${config.forkSize} ${count === 1 ? "sandbox" : "sandboxes"}`}
                estimatedHourlyUsd={count * config.forkHourlyUsd}
                detail={`Each fork expires after ${ttlMinutes} minutes. Crowning a winner deletes the other ${Math.max(0, count - 1)}.${
                  forkRoom !== null && forkRoom < config.maxSlots
                    ? ` Your account has room for ${forkRoom} more right now.`
                    : ""
                }`}
              />
              <label className="flex items-center gap-2.5 text-sm text-amber-100 cursor-pointer w-fit">
                <input
                  type="checkbox"
                  data-testid="confirm-cost"
                  checked={confirmCost}
                  onChange={(e) => setConfirmCost(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 cursor-pointer"
                />
                I understand this starts {count} billed {count === 1 ? "sandbox" : "sandboxes"} on my account
              </label>
            </div>
          )}

          {mode === "conversations" && (
            <div
              data-testid="shared-sandbox-note"
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100 flex items-start gap-2.5"
            >
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold text-emerald-200">No forks, no extra spend</div>
                <div className="text-xs text-emerald-200/80 mt-0.5">
                  All {count} harnesses share the files of one sandbox, so they can overwrite each other&apos;s
                  work. Use Isolated Forks when you need to compare results file by file.
                </div>
              </div>
            </div>
          )}
        </div>

        {error && <ErrorNote onDismiss={() => setError(null)}>{error}</ErrorNote>}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <span className="text-xs text-zinc-500" data-testid="launch-hint">
            {problems[0] ?? `Ready: ${count} harnesses, ${mode === "fork" ? "isolated forks" : "one shared sandbox"}.`}
          </span>
          <button
            type="button"
            data-testid="launch-button"
            onClick={() => void submit()}
            disabled={!ready}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-fuchsia-900/30 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <Rocket className="w-4 h-4" />
            )}
            Launch Multiverse
          </button>
        </div>
      </div>
    </section>
  );
}
