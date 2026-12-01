import React, { useEffect, useMemo, useState } from "react";
import {
  HARNESS_CATALOG,
  type BoatEvent,
  type BoatHarnessProvider,
  type PublicSandboxSummary,
  type SessionInfo,
} from "@suite/boat-core";
import { AppHeader, DesktopStreamFrame, EventTimeline } from "@suite/ui";
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  FastForward,
  Globe,
  Monitor,
  OctagonX,
  Pause,
  Play,
  Plus,
  Radio,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Users,
  XCircle,
  Zap,
} from "lucide-react";
import type {
  BackseatStreamMessage,
  HostRoomDto,
  ModerationMode,
} from "../shared/types.ts";

const DEMO_PRESETS = [
  {
    title: "Build a Canvas Pong Game with Chat",
    prompt: "Build a sleek HTML5 Canvas Pong game with powerups, neon trails, and a scoreboard.",
  },
  {
    title: "Crowd-Steered REST API Refactor",
    prompt: "Audit the API handlers, add input validation and rate limiting, and write unit tests.",
  },
  {
    title: "Interactive Audio Visualizer",
    prompt: "Create a generative audio-reactive shader canvas with presets controlled via hotkeys.",
  },
];

export function HostStudio({
  session,
  onSelectOrg,
  onLogout,
  onOpenSpectator,
}: {
  session: SessionInfo;
  onSelectOrg: (orgId: string) => void;
  onLogout: () => void;
  onOpenSpectator: (slug: string) => void;
}) {
  const [sandboxes, setSandboxes] = useState<PublicSandboxSummary[]>([]);
  const [rooms, setRooms] = useState<HostRoomDto[]>([]);
  const [activeSlug, setActiveSlug] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<HostRoomDto | null>(null);
  const [events, setEvents] = useState<BoatEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create room form state
  const [selectedSandboxId, setSelectedSandboxId] = useState("");
  const [title, setTitle] = useState(DEMO_PRESETS[0]!.title);
  const [provider, setProvider] = useState<BoatHarnessProvider>("claude-code");
  const [initialPrompt, setInitialPrompt] = useState(DEMO_PRESETS[0]!.prompt);
  const [moderationMode, setModerationMode] = useState<ModerationMode>("host_approve");
  const [roundDurationSec, setRoundDurationSec] = useState(20);
  const [creating, setCreating] = useState(false);

  // Live host controls
  const [copied, setCopied] = useState(false);
  const [directPrompt, setDirectPrompt] = useState("");
  const [showDesktop, setShowDesktop] = useState(false);
  const [previewPort, setPreviewPort] = useState("3000");
  const [sharePreview, setSharePreview] = useState(true);
  const [publishingPreview, setPublishingPreview] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const iv = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(iv);
  }, []);

  async function refreshInitial() {
    setLoading(true);
    setError(null);
    try {
      const [sbRes, rmRes] = await Promise.all([
        fetch("/api/sandboxes").then((r) => r.json()) as Promise<{
          ok: boolean;
          sandboxes?: PublicSandboxSummary[];
        }>,
        fetch("/api/host/rooms").then((r) => r.json()) as Promise<{
          ok: boolean;
          rooms?: HostRoomDto[];
        }>,
      ]);
      const sbList = sbRes.sandboxes ?? [];
      setSandboxes(sbList);
      if (sbList[0] && !selectedSandboxId) {
        setSelectedSandboxId(sbList[0].id);
      }
      const rmList = rmRes.rooms ?? [];
      setRooms(rmList);
      const liveFirst = rmList.find((r) => r.status !== "ended") ?? rmList[0] ?? null;
      if (liveFirst && !activeSlug) {
        setActiveSlug(liveFirst.slug);
        setActiveRoom(liveFirst);
      }
    } catch {
      setError("Failed to load sandboxes and rooms.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshInitial();
  }, [session.activeOrgId]);

  // Subscribe to SSE for active host room (skip SSE when room has already ended)
  useEffect(() => {
    if (!activeSlug) {
      setEvents([]);
      return;
    }
    let mounted = true;
    let es: EventSource | null = null;

    const connectStream = () => {
      if (!mounted || es) return;
      const source = new EventSource(`/api/rooms/${encodeURIComponent(activeSlug)}/stream`);
      es = source;
      const onMsg = (ev: MessageEvent) => {
        try {
          const msg = JSON.parse(ev.data) as BackseatStreamMessage;
          if (msg.type === "room_snapshot") {
            setActiveRoom((prev) => (prev ? { ...prev, ...msg.room } : prev));
            setEvents(msg.events);
            if (msg.room.status === "ended") source.close();
          } else if (msg.type === "room_updated") {
            setActiveRoom((prev) => (prev ? { ...prev, ...msg.room } : prev));
            if (msg.room.status === "ended") source.close();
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
            setActiveRoom((prev) => (prev ? { ...prev, spectatorCount: msg.count } : prev));
          }
        } catch {
          // Ignore malformed SSE
        }
      };
      source.addEventListener("room_snapshot", onMsg);
      source.addEventListener("room_updated", onMsg);
      source.addEventListener("agent_event", onMsg);
      source.addEventListener("spectator_count", onMsg);
    };

    fetch(`/api/host/rooms/${encodeURIComponent(activeSlug)}`)
      .then((r) => r.json())
      .then((d: { ok: boolean; room?: HostRoomDto }) => {
        if (!mounted || !d.ok || !d.room) return;
        setActiveRoom(d.room);
        if (d.room.status !== "ended") {
          connectStream();
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
      es?.close();
    };
  }, [activeSlug]);

  async function createRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSandboxId) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/host/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sandboxId: selectedSandboxId,
          title,
          provider,
          initialPrompt,
          moderationMode,
          roundDurationSec,
        }),
      });
      const data = (await res.json()) as { ok: boolean; room?: HostRoomDto; message?: string };
      if (!res.ok || !data.ok || !data.room) {
        setError(data.message ?? "Could not create room.");
        return;
      }
      setRooms((prev) => [data.room!, ...prev]);
      setActiveSlug(data.room.slug);
      setActiveRoom(data.room);
      setShowDesktop(false);
    } catch {
      setError("Network error while creating room.");
    } finally {
      setCreating(false);
    }
  }

  async function sendControl(action: "pause" | "resume" | "interrupt" | "end") {
    if (!activeRoom) return;
    setBusyAction(action);
    try {
      const res = await fetch(`/api/host/rooms/${encodeURIComponent(activeRoom.slug)}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as { ok: boolean; room?: HostRoomDto };
      if (data.ok && data.room) setActiveRoom(data.room);
    } finally {
      setBusyAction(null);
    }
  }

  async function sendRoundAction(action: "dispatch" | "veto") {
    if (!activeRoom) return;
    setBusyAction(action);
    try {
      const res = await fetch(`/api/host/rooms/${encodeURIComponent(activeRoom.slug)}/round/${action}`, {
        method: "POST",
      });
      const data = (await res.json()) as { ok: boolean; room?: HostRoomDto };
      if (data.ok && data.room) setActiveRoom(data.room);
    } finally {
      setBusyAction(null);
    }
  }

  async function sendDirectPrompt(e: React.FormEvent, steer = false) {
    e.preventDefault();
    if (!activeRoom || !directPrompt.trim()) return;
    setBusyAction("prompt");
    try {
      const res = await fetch(`/api/host/rooms/${encodeURIComponent(activeRoom.slug)}/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: directPrompt.trim(), steer }),
      });
      const data = (await res.json()) as { ok: boolean; room?: HostRoomDto };
      if (data.ok && data.room) {
        setActiveRoom(data.room);
        setDirectPrompt("");
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function updateModeration(mode: ModerationMode) {
    if (!activeRoom) return;
    const res = await fetch(`/api/host/rooms/${encodeURIComponent(activeRoom.slug)}/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ moderationMode: mode }),
    });
    const data = (await res.json()) as { ok: boolean; room?: HostRoomDto };
    if (data.ok && data.room) setActiveRoom(data.room);
  }

  async function publishPreview() {
    if (!activeRoom) return;
    setPublishingPreview(true);
    setError(null);
    try {
      const res = await fetch(`/api/host/rooms/${encodeURIComponent(activeRoom.slug)}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          port: Number(previewPort) || 3000,
          shareWithSpectators: sharePreview,
        }),
      });
      const data = (await res.json()) as { ok: boolean; room?: HostRoomDto; message?: string };
      if (!res.ok || !data.ok) {
        setError(data.message ?? "Could not expose preview port.");
      } else if (data.room) {
        setActiveRoom(data.room);
      }
    } finally {
      setPublishingPreview(false);
    }
  }

  async function simulateCrowdPitch() {
    if (!activeRoom) return;
    const samplePitches = [
      "Add neon trails and screen shake on ball impact!",
      "Add a synthwave soundtrack toggle using Web Audio API",
      "Make the paddle resize dynamically with combo streaks",
      "Add a 2-player local keyboard mode with W/S and Up/Down",
    ];
    const text = samplePitches[Math.floor(Math.random() * samplePitches.length)]!;
    const handle = `viewer_${Math.floor(10 + Math.random() * 89)}`;
    const res = await fetch(
      `/api/host/rooms/${encodeURIComponent(activeRoom.slug)}/simulate-pitch`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, handle }),
      }
    );
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; room?: HostRoomDto };
    if (data.ok && data.room) setActiveRoom(data.room);
  }

  const shareUrl = activeRoom ? `${window.location.origin}/room/${activeRoom.slug}` : "";
  const countdownSec = useMemo(() => {
    const r = activeRoom?.activeRound;
    if (!r) return 0;
    const target = r.status === "veto_window" && r.vetoUntil ? r.vetoUntil : r.closesAt;
    return Math.max(0, Math.ceil((target - nowMs) / 1000));
  }, [activeRoom?.activeRound, nowMs]);

  return (
    <div className="min-h-screen bg-[#07090f] text-slate-100 flex flex-col">
      <AppHeader
        appName="Backseat"
        subtitle="Multiplayer Live Coding Agent • Zero Spending Scopes"
        accentDotClass="bg-amber-400"
        session={session}
        onSelectOrg={onSelectOrg}
        onLogout={onLogout}
        rightSlot={
          activeRoom && (
            <button
              type="button"
              onClick={() => onOpenSpectator(activeRoom.slug)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-semibold text-amber-200 transition cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" />
              Spectator View
            </button>
          )
        }
      />

      <main className="flex-1 max-w-[1600px] w-full mx-auto p-5 space-y-5">
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="text-rose-300 hover:text-white cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Launch Room & Room Switcher */}
          <aside className="lg:col-span-4 space-y-4">
            <form
              onSubmit={createRoom}
              className="rounded-2xl border border-slate-800 bg-[#0d111b] p-5 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Plus className="w-4 h-4 text-amber-400" />
                  Launch Live Room
                </h2>
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300 font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  1 Sandbox • $0 Extra
                </span>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Target Sandbox
                </label>
                <select
                  value={selectedSandboxId}
                  onChange={(e) => setSelectedSandboxId(e.target.value)}
                  disabled={loading || sandboxes.length === 0}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                >
                  {sandboxes.length === 0 && <option value="">No sandboxes found</option>}
                  {sandboxes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name || s.id} ({s.id} • {s.state})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Agent Harness
                  </label>
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as BoatHarnessProvider)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    {Object.values(HARNESS_CATALOG).map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Round Timer
                  </label>
                  <select
                    value={roundDurationSec}
                    onChange={(e) => setRoundDurationSec(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
                  >
                    <option value={10}>10s (Chaos)</option>
                    <option value={20}>20s (Balanced)</option>
                    <option value={30}>30s (Thoughtful)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Safety / Moderation
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "veto_5s", label: "5s Veto" },
                      { id: "host_approve", label: "Host Approve" },
                      { id: "auto", label: "Full Auto" },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setModerationMode(m.id)}
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition cursor-pointer ${
                        moderationMode === m.id
                          ? "border-amber-500/60 bg-amber-500/15 text-amber-200"
                          : "border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Room Title
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={80}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Kickoff Prompt (Optional)
                  </label>
                  <div className="flex gap-1">
                    {DEMO_PRESETS.map((p, i) => (
                      <button
                        key={p.title}
                        type="button"
                        onClick={() => {
                          setTitle(p.title);
                          setInitialPrompt(p.prompt);
                        }}
                        className="text-[10px] rounded bg-slate-800 hover:bg-slate-700 px-1.5 py-0.5 text-slate-300 cursor-pointer"
                      >
                        Preset {i + 1}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={initialPrompt}
                  onChange={(e) => setInitialPrompt(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={creating || !selectedSandboxId || !session.capabilities.canPromptAgent}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-bold px-4 py-2.5 text-xs transition cursor-pointer"
              >
                <Radio className="w-4 h-4" />
                {creating ? "Starting Room…" : "Go Live & Get Spectator Link"}
              </button>
              {!session.capabilities.canPromptAgent && (
                <p className="text-[11px] text-rose-300">
                  `agent.prompt` scope was unticked — reconnect with `agent.prompt` to host a live room.
                </p>
              )}
            </form>

            {/* Previous Rooms */}
            {rooms.length > 0 && (
              <div className="rounded-2xl border border-slate-800 bg-[#0d111b] p-4 space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Your Rooms
                </div>
                <div className="space-y-1.5">
                  {rooms.map((r) => (
                    <button
                      key={r.slug}
                      type="button"
                      onClick={() => {
                        setActiveSlug(r.slug);
                        setActiveRoom(r);
                      }}
                      className={`w-full text-left rounded-xl border px-3 py-2 text-xs flex items-center justify-between transition cursor-pointer ${
                        activeSlug === r.slug
                          ? "border-amber-500/50 bg-amber-500/10 text-white"
                          : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <div className="truncate pr-2">
                        <div className="font-semibold truncate">{r.title}</div>
                        <div className="text-[10px] font-mono text-slate-500">
                          #{r.slug} • {r.sandboxId}
                        </div>
                      </div>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          r.status === "live"
                            ? "bg-emerald-500/15 text-emerald-300"
                            : r.status === "paused"
                              ? "bg-amber-500/15 text-amber-300"
                              : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {r.status}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>

          {/* Right Column: Live Host Control Room */}
          <section className="lg:col-span-8 space-y-4">
            {!activeRoom ? (
              <div className="rounded-2xl border border-dashed border-slate-800 bg-[#0d111b]/60 p-12 text-center space-y-3">
                <Radio className="w-8 h-8 text-amber-400 mx-auto" />
                <div className="text-base font-semibold text-white">No Active Broadcast Yet</div>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Pick one of your Boat sandboxes on the left and click &ldquo;Go Live&rdquo;.
                  Spectators get a public link where they watch scrubbed agent output and vote on
                  mid-turn <code className="text-amber-300">POST /steer</code> commands—without ever
                  seeing your sandbox ID, desktop URL, or credentials.
                </p>
              </div>
            ) : (
              <>
                {/* Share Link & Kill Switch Bar */}
                <div className="rounded-2xl border border-amber-500/30 bg-[#0d111b] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            activeRoom.status === "live"
                              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/40"
                              : activeRoom.status === "paused"
                                ? "bg-amber-500/15 text-amber-300 border border-amber-500/40"
                                : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {activeRoom.status}
                        </span>
                        <h3 className="text-base font-bold text-white">{activeRoom.title}</h3>
                      </div>
                      <div className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                        <span className="font-mono text-amber-300">{shareUrl}</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(shareUrl);
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 cursor-pointer"
                        >
                          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          {copied ? "Copied" : "Copy Link"}
                        </button>
                        <a
                          href={`/room/${activeRoom.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 px-2 py-0.5 text-[11px] text-sky-300"
                        >
                          Open Spectator Tab <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200">
                        <Users className="w-3.5 h-3.5 text-amber-400" />
                        {activeRoom.spectatorCount} watching
                      </span>
                      {activeRoom.status === "live" ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void sendControl("pause")}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-semibold text-amber-200 cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" /> Pause Crowd
                        </button>
                      ) : activeRoom.status === "paused" ? (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void sendControl("resume")}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 text-xs font-semibold text-emerald-200 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" /> Resume
                        </button>
                      ) : null}

                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void sendControl("interrupt")}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-1.5 text-xs font-semibold text-rose-200 cursor-pointer"
                      >
                        <OctagonX className="w-3.5 h-3.5" /> Interrupt Agent
                      </button>

                      {activeRoom.status !== "ended" && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void sendControl("end")}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-300 cursor-pointer"
                        >
                          <Square className="w-3 h-3" /> End
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Moderation & Round Control Strip */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">Round #{activeRoom.activeRound?.roundNumber ?? 1}:</span>
                      <span className="inline-flex items-center gap-1 font-mono text-amber-300">
                        <Clock className="w-3.5 h-3.5" />
                        {activeRoom.activeRound?.status === "veto_window"
                          ? activeRoom.activeRound.vetoUntil
                            ? `Veto window ${countdownSec}s`
                            : "Awaiting approval"
                          : `${countdownSec}s left`}
                      </span>
                      <select
                        value={activeRoom.moderationMode}
                        onChange={(e) => void updateModeration(e.target.value as ModerationMode)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                      >
                        <option value="veto_5s">5s Host Veto</option>
                        <option value="host_approve">Manual Approve</option>
                        <option value="auto">Auto Dispatch</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void simulateCrowdPitch()}
                        disabled={activeRoom.status !== "live"}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1 text-[11px] font-medium text-indigo-200 cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" /> Sim Crowd Pitch
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null || activeRoom.suggestions.length === 0}
                        onClick={() => void sendRoundAction("dispatch")}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-semibold px-2.5 py-1 text-[11px] cursor-pointer"
                      >
                        <FastForward className="w-3 h-3" /> Dispatch Top Now
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null || !activeRoom.activeRound}
                        onClick={() => void sendRoundAction("veto")}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1 text-[11px] text-rose-200 cursor-pointer"
                      >
                        <XCircle className="w-3 h-3" /> Veto Round
                      </button>
                    </div>
                  </div>
                </div>

                {/* Live Crowd Queue + Direct Host Steer */}
                <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
                  <div className="xl:col-span-5 rounded-2xl border border-slate-800 bg-[#0d111b] p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">Live Crowd Queue</span>
                      <span className="text-slate-500 font-mono">
                        {activeRoom.suggestions.length} proposals
                      </span>
                    </div>

                    {activeRoom.suggestions.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                        Share the spectator link or click &ldquo;Sim Crowd Pitch&rdquo; to test voting!
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {activeRoom.suggestions.map((s, idx) => (
                          <div
                            key={s.id}
                            className={`rounded-xl border p-2.5 text-xs flex items-start justify-between gap-2 ${
                              idx === 0
                                ? "border-amber-500/40 bg-amber-500/10"
                                : "border-slate-800 bg-slate-950/70"
                            }`}
                          >
                            <div>
                              <div className="text-slate-100">{s.text}</div>
                              <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                @{s.authorHandle}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-amber-300 font-bold">
                              {s.votesCount}▲
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Direct Host Prompt / Steer */}
                    <form onSubmit={(e) => void sendDirectPrompt(e, true)} className="pt-2 border-t border-slate-800 space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Direct Host Override
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={directPrompt}
                          onChange={(e) => setDirectPrompt(e.target.value)}
                          placeholder="Steer or prompt the agent directly…"
                          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-amber-500"
                        />
                        <button
                          type="submit"
                          disabled={busyAction !== null || !directPrompt.trim()}
                          className="inline-flex items-center gap-1 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          <Send className="w-3 h-3" /> Steer
                        </button>
                      </div>
                    </form>

                    {/* Host-Only Desktop & Preview Tools */}
                    <div className="pt-2 border-t border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Host-Only Tools
                        </span>
                        <button
                          type="button"
                          disabled={!session.capabilities.canDesktop}
                          onClick={() => setShowDesktop((v) => !v)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 px-2.5 py-1 text-[11px] text-slate-200 cursor-pointer"
                        >
                          <Monitor className="w-3.5 h-3.5 text-sky-400" />
                          {showDesktop ? "Hide Desktop" : "Open Moonlight Desktop"}
                        </button>
                      </div>

                      <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 space-y-2 text-xs">
                        <div className="flex items-center gap-2">
                          <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="text-slate-300 font-medium">Expose Preview Port</span>
                          <input
                            type="number"
                            value={previewPort}
                            onChange={(e) => setPreviewPort(e.target.value)}
                            className="w-20 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-xs font-mono text-white"
                          />
                          <button
                            type="button"
                            disabled={!session.capabilities.canHost || publishingPreview}
                            onClick={() => void publishPreview()}
                            className="ml-auto rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            {publishingPreview ? "Exposing…" : "Publish"}
                          </button>
                        </div>
                        <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sharePreview}
                            onChange={(e) => setSharePreview(e.target.checked)}
                            className="rounded border-slate-700"
                          />
                          Embed public preview iframe on Spectator page (opt-in; private tokens never shared)
                        </label>
                      </div>
                    </div>
                  </div>

                  {/* Live Agent Feed */}
                  <div className="xl:col-span-7 rounded-2xl border border-slate-800 bg-[#0d111b] flex flex-col overflow-hidden">
                    <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-900/60 text-xs">
                      <span className="font-semibold text-white flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-amber-400" />
                        Live Agent Event Feed ({activeRoom.sandboxId})
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {events.length} events
                      </span>
                    </div>
                    <div className="p-4 overflow-y-auto max-h-[540px] flex-1">
                      <EventTimeline
                        events={events}
                        emptyLabel="Send a kickoff prompt or dispatch a crowd steer to watch the agent live!"
                      />
                    </div>
                  </div>
                </div>

                {/* Host-Only Moonlight Desktop Stream (On-Demand!) */}
                {showDesktop && session.capabilities.canDesktop && (
                  <DesktopStreamFrame
                    sandboxId={activeRoom.sandboxId}
                    isDemo={session.mode === "demo"}
                    title={`Host-Only Moonlight Desktop (${activeRoom.sandboxId})`}
                    fetchDesktopUrl={async () => {
                      const res = await fetch(
                        `/api/host/rooms/${encodeURIComponent(activeRoom.slug)}/desktop`
                      );
                      return (await res.json()) as { desktopUrl?: string | null; provisioning?: boolean };
                    }}
                  />
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
