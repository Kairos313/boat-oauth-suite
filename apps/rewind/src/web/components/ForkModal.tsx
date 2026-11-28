import { useEffect, useRef, useState } from "react";
import { GitFork, X } from "lucide-react";
import { type BoatHarnessProvider, HARNESS_CATALOG, SANDBOX_HOURLY_USD } from "@suite/boat-core";
import { CostGuardBanner } from "@suite/ui";
import type { RewindCapabilities, SandboxInfo } from "../../shared/types.ts";
import { HarnessPicker } from "./AgentPanel.tsx";
import type { ForkTarget } from "./Timeline.tsx";
import { Badge, ScopeHint } from "./ui.tsx";

export interface ForkRequest {
  target: ForkTarget;
  prompt: string | null;
  provider: BoatHarnessProvider | null;
  model: string | null;
}

export function ForkModal({
  target,
  sandbox,
  capabilities,
  reauthHref,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  target: ForkTarget;
  sandbox: SandboxInfo;
  capabilities: RewindCapabilities;
  reauthHref: string;
  busy: boolean;
  error: string | null;
  onConfirm: (request: ForkRequest) => void;
  onClose: () => void;
}) {
  const [reprompt, setReprompt] = useState(false);
  const [harness, setHarness] = useState<{ provider: BoatHarnessProvider; model: string }>({
    provider: "codex",
    model: HARNESS_CATALOG.codex.defaultModel,
  });
  const [prompt, setPrompt] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const fromCheckpoint = target.mode === "checkpoint";
  // Checkpoint forks are created as `small`; a HEAD fork is sized by Boat, so quote the parent's rate.
  const size = fromCheckpoint ? "small" : (sandbox.type ?? "small");
  const wantsPrompt = reprompt && capabilities.canPrompt;
  const promptMissing = wantsPrompt && prompt.trim().length === 0;

  const confirm = () => {
    if (busy || promptMissing) return;
    onConfirm({
      target,
      prompt: wantsPrompt ? prompt.trim() : null,
      provider: wantsPrompt ? harness.provider : null,
      model: wantsPrompt ? harness.model.trim() || null : null,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fork-title"
        tabIndex={-1}
        data-testid="fork-modal"
        className="rw-rise w-full max-w-xl overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/60 outline-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-zinc-800 px-5 py-4">
          <div className="min-w-0">
            <h2 id="fork-title" className="flex items-center gap-2 text-base font-semibold text-zinc-50">
              <GitFork className="h-4 w-4 text-emerald-400" />
              Fork From Here
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
              New branch of <span className="font-mono text-zinc-200">{sandbox.name}</span> from
              {fromCheckpoint ? (
                <>
                  <Badge tone="emerald">saved checkpoint</Badge>
                  <span className="font-mono text-emerald-200" data-testid="fork-source">
                    {target.checkpoint.name}
                  </span>
                </>
              ) : (
                <>
                  <Badge tone="sky">HEAD</Badge>
                  <span data-testid="fork-source">the latest snapshot</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="cursor-pointer rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 disabled:cursor-not-allowed"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="rounded-lg border border-zinc-800 bg-zinc-950/60 p-3">
            <label className="flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={wantsPrompt}
                disabled={!capabilities.canPrompt || busy}
                data-testid="fork-reprompt"
                onChange={(e) => setReprompt(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-sky-500"
              />
              <span>
                <span className="block text-sm font-medium text-zinc-100">Switch Harness &amp; Re-prompt</span>
                <span className="block text-xs text-zinc-500">
                  Start a different agent on the fork right away, so the two branches can be compared.
                </span>
              </span>
            </label>
            {!capabilities.canPrompt && (
              <ScopeHint
                scopes={capabilities.missing.prompt}
                action="Re-prompting the fork"
                reauthHref={reauthHref}
                className="mt-2"
              />
            )}
            {wantsPrompt && (
              <div className="mt-3 space-y-2">
                <HarnessPicker
                  idPrefix="fork"
                  provider={harness.provider}
                  model={harness.model}
                  disabled={busy}
                  onChange={setHarness}
                />
                <textarea
                  value={prompt}
                  rows={3}
                  disabled={busy}
                  autoFocus
                  data-testid="fork-prompt"
                  placeholder="What should the agent on the new branch do?"
                  onChange={(e) => setPrompt(e.target.value)}
                  className="block w-full resize-none rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-sky-500/60 focus:outline-none"
                />
                {promptMissing && <p className="text-[11px] text-amber-300">Write a prompt, or untick re-prompt to fork without one.</p>}
              </div>
            )}
          </div>

          {error && (
            <p data-testid="fork-error" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}

          <CostGuardBanner
            title="This starts a new billed sandbox"
            estimatedHourlyUsd={SANDBOX_HOURLY_USD[size]}
            detail={
              fromCheckpoint
                ? "A small sandbox is created from the checkpoint and auto-archives after 30 minutes idle. Delete the branch from the tree when you are done."
                : "Boat clones the sandbox from its latest snapshot. Delete the branch from the tree when you are done."
            }
            actionLabel={busy ? "Forking…" : wantsPrompt ? "Confirm, Fork & Prompt" : "Confirm & Fork"}
            onConfirm={confirm}
            onCancel={busy ? undefined : onClose}
          />
        </div>
      </div>
    </div>
  );
}
