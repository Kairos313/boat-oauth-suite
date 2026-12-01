import React, { useEffect, useMemo, useState } from "react";
import { HARNESS_CATALOG, type BoatEvent } from "@suite/boat-core";
import { EventTimeline } from "@suite/ui";
import {
  Check,
  Clock,
  ExternalLink,
  Flame,
  Radio,
  Send,
  ShieldAlert,
  ThumbsUp,
  Users,
  Zap,
} from "lucide-react";
import type { BackseatStreamMessage, PublicRoomDto } from "../shared/types.ts";

const QUICK_IDEAS = [
  "Add confetti particles when the score increases",
  "Switch the color palette to cyberpunk neon",
  "Add keyboard shortcuts & a dark glass HUD",
  "Write unit tests for edge cases and run them",
];

export function SpectatorView({
  slug,
  onGoHome,
}: {
  slug: string;
  onGoHome?: () => void;
}) {
  const [room, setRoom] = useState<PublicRoomDto | null>(null);
  const [events, setEvents] = useState<BoatEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const [handle, setHandle] = useState<string>(() => {
    try {
      return localStorage.getItem("backseat_handle") || `dev_${Math.floor(100 + Math.random() * 900)}`;
    } catch {
      return "anon";
    }
  });
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("backseat_handle", handle);
    } catch {
      // Ignore storage errors
    }
  }, [handle]);

  // Initial fetch + SSE live subscription
  useEffect(() => {
    let active = true;
    let es: EventSource | null = null;

    const connectStream = () => {
      if (!active || es) return;
      const source = new EventSource(`/api/rooms/${encodeURIComponent(slug)}/stream`);
      es = source;
      source.onopen = () => setConnected(true);
      source.onerror = () => {
        setConnected(false);
        // Reconcile room state so an ended room closes cleanly instead of showing Reconnecting.
        fetch(`/api/rooms/${encodeURIComponent(slug)}`)
          .then((r) => r.json())
          .then((data: { ok: boolean; room?: PublicRoomDto; events?: BoatEvent[] }) => {
            if (!active || !data.ok || !data.room) return;
            setRoom((prev) => ({
              ...data.room!,
              myVoteSuggestionId: data.room!.myVoteSuggestionId ?? prev?.myVoteSuggestionId ?? null,
            }));
            if (data.room.status === "ended") {
              source.close();
            }
          })
          .catch(() => {});
      };

      const handleMessage = (ev: MessageEvent) => {
        try {
          const msg = JSON.parse(ev.data) as BackseatStreamMessage;
          if (msg.type === "room_snapshot") {
            setRoom((prev) => ({
              ...msg.room,
              myVoteSuggestionId: msg.room.myVoteSuggestionId ?? prev?.myVoteSuggestionId ?? null,
            }));
            setEvents(msg.events);
            if (msg.room.status === "ended") {
              setConnected(false);
              source.close();
            }
          } else if (msg.type === "room_updated") {
            setRoom((prev) => ({
              ...msg.room,
              myVoteSuggestionId:
                prev && prev.activeRound?.id === msg.room.activeRound?.id
                  ? prev.myVoteSuggestionId
                  : null,
            }));
            if (msg.room.status === "ended") {
              setConnected(false);
              source.close();
            }
          } else if (msg.type === "agent_event") {
            setEvents((prev) => {
              const idx = prev.findIndex((e) => e.id === msg.event.id);
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = msg.event;
                return copy;
              }
              return [...prev, msg.event].slice(-200);
            });
          } else if (msg.type === "spectator_count") {
            setRoom((prev) => (prev ? { ...prev, spectatorCount: msg.count } : prev));
          }
        } catch {
          // Ignore malformed frame
        }
      };

      source.addEventListener("room_snapshot", handleMessage);
      source.addEventListener("room_updated", handleMessage);
      source.addEventListener("agent_event", handleMessage);
      source.addEventListener("spectator_count", handleMessage);
    };

    fetch(`/api/rooms/${encodeURIComponent(slug)}`)
      .then((r) => r.json())
      .then((data: { ok: boolean; room?: PublicRoomDto; events?: BoatEvent[]; code?: string }) => {
        if (!active) return;
        if (!data.ok || !data.room) {
          setError(data.code === "room_not_found" ? "Room not found or expired." : "Could not load room.");
          return;
        }
        setRoom(data.room);
        setEvents(data.events ?? []);
        if (data.room.status !== "ended") {
          connectStream();
        }
      })
      .catch(() => {
        if (active) setError("Could not connect to Backseat server.");
      });

    return () => {
      active = false;
      es?.close();
    };
  }, [slug]);

  const totalVotes = useMemo(
    () => (room?.suggestions ?? []).reduce((sum, s) => sum + s.votesCount, 0),
    [room?.suggestions]
  );

  const countdownSec = useMemo(() => {
    const r = room?.activeRound;
    if (!r) return 0;
    const target = r.status === "veto_window" && r.vetoUntil ? r.vetoUntil : r.closesAt;
    return Math.max(0, Math.ceil((target - nowMs) / 1000));
  }, [room?.activeRound, nowMs]);

  async function submitSuggestion(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(slug)}/suggestions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, handle }),
      });
      const data = (await res.json()) as { ok: boolean; room?: PublicRoomDto; message?: string };
      if (!res.ok || !data.ok) {
        setSubmitError(data.message ?? "Could not submit suggestion.");
        return;
      }
      if (data.room) setRoom(data.room);
      setDraft("");
    } catch {
      setSubmitError("Network error submitting suggestion.");
    } finally {
      setSubmitting(false);
    }
  }

  async function castVote(suggestionId: string) {
    setSubmitError(null);
    const res = await fetch(`/api/rooms/${encodeURIComponent(slug)}/vote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ suggestionId }),
    });
    const data = (await res.json()) as { ok: boolean; room?: PublicRoomDto; message?: string };
    if (res.ok && data.ok && data.room) {
      setRoom(data.room);
    } else if (data.message) {
      setSubmitError(data.message);
    }
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#07090f] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-[#0d111b] p-6 text-center space-y-4">
          <ShieldAlert className="w-8 h-8 text-amber-400 mx-auto" />
          <div className="text-lg font-semibold text-white">{error}</div>
          {onGoHome && (
            <button
              type="button"
              onClick={onGoHome}
              className="rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold px-4 py-2 text-sm cursor-pointer"
            >
              Back to Host Studio
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!room) {
    return (
      <div className="min-h-screen bg-[#07090f] text-slate-400 flex items-center justify-center text-sm">
        Connecting to Backseat room <span className="font-mono text-amber-300 ml-1.5">#{slug}</span>…
      </div>
    );
  }

  const harness = HARNESS_CATALOG[room.provider];
  const round = room.activeRound;

  return (
    <div className="min-h-screen bg-[#07090f] text-slate-100 flex flex-col">
      {/* Spectator Top Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-[#090c14]/95 backdrop-blur px-5 py-3">
        <div className="max-w-[1500px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/40 px-2.5 py-0.5 text-xs font-bold text-amber-300">
              <Radio className={`w-3.5 h-3.5 ${room.status === "live" ? "animate-pulse" : ""}`} />
              {room.status.toUpperCase()}
            </span>
            <h1 className="font-bold text-white text-base tracking-tight">{room.title}</h1>
            <span className="hidden md:inline text-xs text-slate-500">
              hosted by <span className="text-slate-300 font-medium">{room.hostName}</span> •{" "}
              <span className="font-mono text-slate-400">{harness?.label ?? room.provider}</span>
            </span>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200">
              <Users className="w-3.5 h-3.5 text-amber-400" />
              {room.spectatorCount} watching
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
                room.status === "ended"
                  ? "border-slate-700 bg-slate-900 text-slate-400"
                  : connected
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-rose-500/30 bg-rose-500/10 text-rose-300"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  room.status === "ended" ? "bg-slate-500" : connected ? "bg-emerald-400" : "bg-rose-400"
                }`}
              />
              {room.status === "ended" ? "Broadcast Ended" : connected ? "Live SSE" : "Reconnecting"}
            </span>
            {onGoHome && (
              <button
                type="button"
                onClick={onGoHome}
                className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1 text-slate-300 cursor-pointer"
              >
                Host Studio
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Split Arena */}
      <main className="flex-1 max-w-[1500px] w-full mx-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Live Agent Activity + Opt-In Preview */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          {room.publicPreviewUrl && (
            <div className="rounded-2xl border border-slate-800 bg-[#0d111b] overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-800 bg-slate-900/70 text-xs">
                <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5" />
                  Live Hosted App Preview (Host Opt-In)
                </span>
                <a
                  href={room.publicPreviewUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300"
                >
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <iframe
                src={room.publicPreviewUrl}
                title="Live Hosted App Preview"
                sandbox="allow-scripts allow-forms"
                className="w-full h-64 bg-white border-0"
              />
            </div>
          )}

          <div className="rounded-2xl border border-slate-800 bg-[#0d111b] flex flex-col overflow-hidden flex-1 min-h-[520px]">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-900/60">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Flame className="w-4 h-4 text-amber-400" />
                Live Agent Feed ({room.sandboxLabel})
              </div>
              <span className="text-[11px] text-slate-500 font-mono">
                {events.length} events • secrets scrubbed
              </span>
            </div>
            <div className="p-4 overflow-y-auto max-h-[620px] flex-1">
              <EventTimeline
                events={events}
                emptyLabel="Waiting for the host or crowd to steer the coding agent…"
              />
            </div>
          </div>
        </section>

        {/* Right: Crowd Steer Voting & Dispatch Feed */}
        <section className="lg:col-span-5 flex flex-col gap-4">
          {/* Active Round Card */}
          <div className="rounded-2xl border border-amber-500/30 bg-[#0d111b] p-4 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                  {round ? `Voting Round #${round.roundNumber}` : "Waiting for round"}
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Top-voted steer fires live into the running agent turn!
                </div>
              </div>
              <div className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-mono text-sm font-bold text-amber-200">
                <Clock className="w-4 h-4 text-amber-400" />
                {round?.status === "veto_window"
                  ? round.vetoUntil
                    ? `VETO ${countdownSec}s`
                    : "HOST REVIEW"
                  : `${countdownSec}s`}
              </div>
            </div>

            {round?.status === "veto_window" && round.winningText && (
              <div className="rounded-xl border border-amber-400/50 bg-amber-500/15 p-3 text-xs space-y-1">
                <div className="font-bold text-amber-200">
                  Winner Selected — {round.vetoUntil ? "Host 5s veto window…" : "Awaiting host approval…"}
                </div>
                <div className="text-white font-medium">&ldquo;{round.winningText}&rdquo;</div>
              </div>
            )}

            {/* Suggestion Composer */}
            <form onSubmit={submitSuggestion} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={handle}
                  onChange={(e) => setHandle(e.target.value)}
                  maxLength={24}
                  placeholder="handle"
                  className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-mono text-amber-300 focus:outline-none focus:border-amber-500"
                />
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={280}
                  disabled={room.status !== "live" || round?.status !== "open"}
                  placeholder="Propose a live steer for the coding agent…"
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={submitting || room.status !== "live" || round?.status !== "open" || draft.trim().length < 2}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold px-3 py-2 text-xs transition cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Pitch
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_IDEAS.map((idea) => (
                  <button
                    key={idea}
                    type="button"
                    onClick={() => setDraft(idea)}
                    className="rounded-md border border-slate-800 bg-slate-900/80 hover:border-amber-500/40 hover:text-amber-200 px-2 py-1 text-[11px] text-slate-400 transition cursor-pointer"
                  >
                    + {idea.slice(0, 34)}…
                  </button>
                ))}
              </div>
              {submitError && <div className="text-xs text-rose-400">{submitError}</div>}
            </form>

            {/* Live Leaderboard */}
            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-0.5">
              {room.suggestions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-500">
                  No steer suggestions yet in Round #{round?.roundNumber ?? 1}. Be the first to pitch one!
                </div>
              ) : (
                room.suggestions.map((s, idx) => {
                  const pct = totalVotes > 0 ? Math.round((s.votesCount / totalVotes) * 100) : 0;
                  const voted = room.myVoteSuggestionId === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={room.status !== "live" || round?.status !== "open"}
                      onClick={() => void castVote(s.id)}
                      className={`relative w-full text-left rounded-xl border p-3 overflow-hidden transition cursor-pointer disabled:cursor-default ${
                        voted
                          ? "border-amber-400/70 bg-amber-500/10"
                          : idx === 0
                            ? "border-amber-500/30 bg-slate-900/90 hover:border-amber-500/50"
                            : "border-slate-800 bg-slate-950/70 hover:border-slate-700"
                      }`}
                    >
                      <div
                        className="absolute inset-y-0 left-0 bg-amber-500/10 transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                      <div className="relative flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="text-xs font-medium text-white leading-snug break-words">
                            {idx === 0 && <span className="text-amber-400 font-bold mr-1.5">#1</span>}
                            {s.text}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">@{s.authorHandle}</div>
                        </div>
                        <div className="shrink-0 flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950/80 px-2.5 py-1 text-xs font-mono font-semibold text-amber-300">
                          {voted ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <ThumbsUp className="w-3 h-3" />}
                          {s.votesCount}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Recent Dispatches */}
          <div className="rounded-2xl border border-slate-800 bg-[#0d111b] p-4 space-y-2.5">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Crowd Steer History
            </div>
            {room.recentDispatches.length === 0 ? (
              <div className="text-xs text-slate-500">No steers dispatched yet.</div>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {room.recentDispatches.map((d) => (
                  <div
                    key={d.id}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-mono text-[10px] px-1.5 py-0.5 rounded border ${
                          d.method === "steer"
                            ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                            : d.method === "prompt_fallback"
                              ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                              : d.method === "interrupt"
                                ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                                : "border-slate-700 bg-slate-900 text-slate-300"
                        }`}
                      >
                        {d.method}
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {new Date(d.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <div className="text-slate-200">{d.promptText}</div>
                    {d.detail && <div className="text-[11px] text-slate-500">{d.detail}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
