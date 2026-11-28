import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Bot, ChevronDown, CornerDownLeft, PanelRightClose, Send } from "lucide-react";
import { type BoatEvent, type BoatHarnessProvider, HARNESS_CATALOG } from "@suite/boat-core";
import { EventTimeline } from "@suite/ui";
import type { RewindCapabilities, TurnInfo } from "../../shared/types.ts";
import { SaveCheckpointButton } from "./Timeline.tsx";
import { Badge, Button, ScopeHint } from "./ui.tsx";

export interface PromptDraft {
  prompt: string;
  provider: BoatHarnessProvider;
  model: string;
  startNew: boolean;
  marker: boolean;
}

export interface AgentPanelProps {
  events: BoatEvent[];
  turns: TurnInfo[];
  connected: boolean;
  streamError: string | null;
  capabilities: RewindCapabilities;
  allowanceLeft: number | null;
  reauthHref: string;
  sending: boolean;
  saving: boolean;
  onSend: (draft: PromptDraft) => Promise<boolean>;
  onSaveCheckpoint: () => void;
  onDiffLastTurn: () => void;
  onCollapse: () => void;
}

export const HARNESSES = Object.values(HARNESS_CATALOG);

export function HarnessPicker({
  provider,
  model,
  onChange,
  disabled,
  idPrefix,
}: {
  provider: BoatHarnessProvider;
  model: string;
  onChange: (next: { provider: BoatHarnessProvider; model: string }) => void;
  disabled?: boolean;
  idPrefix: string;
}) {
  const harness = HARNESS_CATALOG[provider];
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
        Harness
        <span className="mt-1 flex h-8 items-center gap-2 rounded-md border border-zinc-800 bg-zinc-950 px-2 focus-within:border-sky-500/60">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: harness.accent }} />
          <select
            value={provider}
            disabled={disabled}
            data-testid={`${idPrefix}-harness`}
            onChange={(e) => {
              const next = e.target.value as BoatHarnessProvider;
              onChange({ provider: next, model: HARNESS_CATALOG[next].defaultModel });
            }}
            className="h-full w-full cursor-pointer appearance-none bg-transparent pr-5 text-xs font-medium normal-case tracking-normal text-zinc-100 focus:outline-none disabled:cursor-not-allowed"
          >
            {HARNESSES.map((h) => (
              <option key={h.id} value={h.id} className="bg-zinc-900">
                {h.label}
              </option>
            ))}
          </select>
          <ChevronDown aria-hidden className="pointer-events-none -ml-4 h-3 w-3 shrink-0 text-zinc-500" />
        </span>
      </label>
      <label className="block text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
        Model
        <input
          value={model}
          disabled={disabled}
          spellCheck={false}
          data-testid={`${idPrefix}-model`}
          onChange={(e) => onChange({ provider, model: e.target.value })}
          placeholder={harness.defaultModel}
          className="mt-1 h-8 w-full rounded-md border border-zinc-800 bg-zinc-950 px-2 font-mono text-[11px] font-normal normal-case tracking-normal text-zinc-100 placeholder:text-zinc-600 focus:border-sky-500/60 focus:outline-none disabled:cursor-not-allowed"
        />
      </label>
    </div>
  );
}

export function AgentPanel(props: AgentPanelProps) {
  const { events, turns, capabilities: caps } = props;
  const [draft, setDraft] = useState<PromptDraft>({
    prompt: "",
    provider: "claude-code",
    model: HARNESS_CATALOG["claude-code"].defaultModel,
    startNew: false,
    marker: false,
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);

  // Follow new events unless the reader has scrolled up to look at history.
  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [events]);

  const lastTurn = turns[turns.length - 1];
  const running = lastTurn?.status === "running";
  const canSend = caps.canPrompt && draft.prompt.trim().length > 0 && !props.sending;

  const send = async () => {
    if (!canSend) return;
    const ok = await props.onSend(draft);
    if (ok) setDraft((d) => ({ ...d, prompt: "", startNew: false }));
  };

  return (
    <section
      data-testid="agent-panel"
      className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-900/40"
    >
      <header className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/60 px-3 py-1.5">
        <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400">
          <Bot className="h-3.5 w-3.5 text-sky-400" />
          Agent turn stream
        </h2>
        <div className="flex items-center gap-2">
          {running && <Badge tone="sky">turn running</Badge>}
          <span
            data-testid="stream-status"
            data-connected={props.connected}
            title={props.streamError ?? (props.connected ? "Live event stream connected" : "Connecting…")}
            className="inline-flex items-center gap-1.5 text-[10px] font-medium text-zinc-400"
          >
            <span className={`h-1.5 w-1.5 rounded-full ${props.connected ? "bg-emerald-400" : "animate-pulse bg-amber-400"}`} />
            {props.connected ? "live" : "connecting"}
          </span>
          <button
            type="button"
            onClick={props.onCollapse}
            title="Collapse the agent drawer"
            aria-label="Collapse the agent drawer"
            data-testid="agent-collapse"
            className="cursor-pointer rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
          >
            <PanelRightClose className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      <div
        ref={scrollRef}
        data-testid="event-stream"
        onScroll={(e) => {
          const el = e.currentTarget;
          pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="min-h-40 flex-1 overflow-y-auto p-2.5"
      >
        <EventTimeline events={events} compact emptyLabel="No agent activity yet. Send a prompt to start a turn." />
      </div>

      {lastTurn && !running && (
        <div
          data-testid="turn-finished"
          className="rw-rise flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2"
        >
          <span className="text-[11px] text-emerald-200/90">Turn finished. Keep this state as a forkable point?</span>
          <span className="flex items-center gap-1.5">
            <Button size="xs" onClick={props.onDiffLastTurn} icon={<ArrowLeftRight className="h-3 w-3" />}>
              Diff this turn
            </Button>
            <SaveCheckpointButton
              capabilities={caps}
              allowanceLeft={props.allowanceLeft}
              saving={props.saving}
              onClick={props.onSaveCheckpoint}
              size="xs"
            />
          </span>
        </div>
      )}

      <div className="shrink-0 space-y-2 border-t border-zinc-800/80 bg-zinc-900/60 p-2.5">
        <HarnessPicker
          idPrefix="composer"
          provider={draft.provider}
          model={draft.model}
          disabled={!caps.canPrompt}
          onChange={(next) => setDraft((d) => ({ ...d, ...next }))}
        />
        <textarea
          value={draft.prompt}
          disabled={!caps.canPrompt}
          rows={3}
          data-testid="prompt-input"
          placeholder={caps.canPrompt ? "Tell the agent what to do next…" : "Prompting is disabled for this sign-in"}
          onChange={(e) => setDraft((d) => ({ ...d, prompt: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
          className="block w-full resize-none rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-2 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-600 focus:border-sky-500/60 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={draft.startNew}
                disabled={!caps.canPrompt}
                data-testid="prompt-new"
                onChange={(e) => setDraft((d) => ({ ...d, startNew: e.target.checked }))}
                className="h-3 w-3 accent-sky-500"
              />
              New conversation
            </label>
            <label
              className="flex cursor-pointer items-center gap-1.5"
              title="Save a forkable checkpoint of the current state before this prompt runs, so the turn can be undone by forking from it"
            >
              <input
                type="checkbox"
                checked={draft.marker && caps.canSaveCheckpoint}
                disabled={!caps.canPrompt || !caps.canSaveCheckpoint}
                data-testid="prompt-marker"
                onChange={(e) => setDraft((d) => ({ ...d, marker: e.target.checked }))}
                className="h-3 w-3 accent-emerald-500"
              />
              Rewind point first
            </label>
          </div>
          <Button
            variant="primary"
            busy={props.sending}
            disabled={!canSend}
            data-testid="prompt-send"
            onClick={() => void send()}
            icon={<Send className="h-3.5 w-3.5" />}
          >
            Send
            <span className="ml-0.5 hidden items-center gap-0.5 font-mono text-[10px] opacity-70 sm:inline-flex">
              ⌘<CornerDownLeft className="h-2.5 w-2.5" />
            </span>
          </Button>
        </div>
        {!caps.canPrompt && <ScopeHint scopes={caps.missing.prompt} action="Prompting the agent" reauthHref={props.reauthHref} />}
      </div>
    </section>
  );
}
