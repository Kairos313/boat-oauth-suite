import React, { useEffect, useState } from "react";
import {
  appendOverlayZero,
  type BoatEvent,
  type BoatOrg,
  type BoatScope,
  SCOPE_CATALOG,
  type SessionInfo,
} from "@suite/boat-core";
import {
  AlertTriangle,
  Anchor,
  Building2,
  CheckCircle2,
  DollarSign,
  LogOut,
  Monitor,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
  Zap,
} from "lucide-react";

export function SignInWithBoatCard({
  appName,
  tagline,
  accentClass = "from-sky-500 to-indigo-500",
  requestedScopes,
  liveOAuthConfigured,
  allowDemo,
  authError,
  features,
}: {
  appName: string;
  tagline: string;
  accentClass?: string;
  requestedScopes: BoatScope[];
  liveOAuthConfigured: boolean;
  allowDemo: boolean;
  authError?: string | null;
  features: Array<{ title: string; desc: string }>;
}) {
  return (
    <div className="min-h-screen bg-[#07090f] text-slate-100 flex items-center justify-center p-6">
      <div className="w-full max-w-3xl rounded-2xl border border-slate-800/90 bg-[#0d111b] shadow-2xl overflow-hidden">
        <div className={`h-1.5 w-full bg-gradient-to-r ${accentClass}`} />
        <div className="p-8 md:p-10 space-y-8">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300">
              <Anchor className="w-3.5 h-3.5" />
              Powered by Sign in with Boat (OAuth 2 + PKCE)
            </div>
            <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-white">{appName}</h1>
            <p className="text-slate-400 text-base max-w-2xl leading-relaxed">{tagline}</p>
          </div>

          {authError && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>Sign-in was interrupted ({authError}). You can try again below.</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {features.map((f) => (
              <div
                key={f.title}
                className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-1.5"
              >
                <div className="text-sm font-semibold text-white">{f.title}</div>
                <div className="text-xs text-slate-400 leading-relaxed">{f.desc}</div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-slate-800/90 bg-slate-950/50 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-sky-400" />
                Least-Privilege Scopes Requested
              </span>
              <span className="text-slate-500">You can untick any scope on Boat&apos;s consent screen</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {requestedScopes.map((s) => {
                const meta = SCOPE_CATALOG[s];
                return (
                  <span
                    key={s}
                    title={meta?.description}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-mono border ${
                      meta?.canSpend
                        ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                        : "border-slate-700 bg-slate-900 text-slate-300"
                    }`}
                  >
                    {s}
                    {meta?.canSpend && <DollarSign className="w-3 h-3" />}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <a
              href="/auth/boat/start?mode=live"
              className={`flex-1 inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-semibold text-white shadow-lg transition ${
                liveOAuthConfigured
                  ? "bg-sky-600 hover:bg-sky-500"
                  : "bg-slate-800 hover:bg-slate-700 text-slate-200"
              }`}
            >
              <Anchor className="w-4 h-4" />
              Sign in with Boat
              {!liveOAuthConfigured && (
                <span className="text-[11px] font-normal text-slate-400">(uses Simulator if env unset)</span>
              )}
            </a>

            {allowDemo && (
              <a
                href="/auth/boat/start?mode=demo"
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-5 py-3.5 text-sm font-semibold text-indigo-200 transition"
              >
                <Sparkles className="w-4 h-4" />
                Try Interactive OAuth Simulator
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function ScopeBadgeBar({ session }: { session: SessionInfo }) {
  const { capabilities, grantedScopes, missingScopes, mode } = session;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {mode === "demo" && (
        <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-0.5 font-semibold text-indigo-300">
          <Sparkles className="w-3 h-3" />
          SIMULATOR
        </span>
      )}
      {capabilities.isZeroSpend ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-300">
          <ShieldCheck className="w-3.5 h-3.5" />
          $0 Spend Mode
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 font-medium text-amber-300">
          <DollarSign className="w-3 h-3" />
          BYO Compute Enabled
        </span>
      )}
      <span
        title={`Granted: ${grantedScopes.join(", ")}${missingScopes.length ? ` | Unticked: ${missingScopes.join(", ")}` : ""}`}
        className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-slate-300"
      >
        <Shield className="w-3 h-3 text-sky-400" />
        {grantedScopes.length}/{session.requestedScopes.length} scopes
      </span>
      {missingScopes.length > 0 && (
        <span className="inline-flex items-center gap-1 rounded-full border border-slate-700/80 bg-slate-900/70 px-2.5 py-0.5 text-slate-400">
          Unticked: {missingScopes.join(", ")}
        </span>
      )}
    </div>
  );
}

export function OrgSwitcher({
  orgs,
  activeOrgId,
  onSelect,
}: {
  orgs: BoatOrg[];
  activeOrgId: string | null;
  onSelect: (orgId: string) => void;
}) {
  if (orgs.length === 0) return null;
  return (
    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200">
      <Building2 className="w-3.5 h-3.5 text-slate-400" />
      <select
        value={activeOrgId ?? orgs[0]?.id ?? "personal"}
        onChange={(e) => onSelect(e.target.value)}
        className="bg-transparent text-slate-100 focus:outline-none cursor-pointer"
      >
        {orgs.map((o) => (
          <option key={o.id} value={o.id} className="bg-slate-900 text-slate-100">
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AppHeader({
  appName,
  subtitle,
  accentDotClass = "bg-sky-400",
  session,
  onSelectOrg,
  onLogout,
  rightSlot,
}: {
  appName: string;
  subtitle: string;
  accentDotClass?: string;
  session: SessionInfo;
  onSelectOrg: (orgId: string) => void;
  onLogout: () => void;
  rightSlot?: React.ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090c14]/95 backdrop-blur px-5 py-3">
      <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${accentDotClass}`} />
            <span className="font-bold text-white tracking-tight text-base">{appName}</span>
          </div>
          <span className="hidden md:inline text-xs text-slate-500 border-l border-slate-800 pl-3">
            {subtitle}
          </span>
          <ScopeBadgeBar session={session} />
        </div>

        <div className="flex items-center gap-2.5">
          {rightSlot}
          <OrgSwitcher
            orgs={session.orgs}
            activeOrgId={session.activeOrgId}
            onSelect={onSelectOrg}
          />
          {session.user && (
            <span className="hidden sm:inline text-xs text-slate-400">
              {session.user.name || session.user.email || session.user.id}
            </span>
          )}
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 transition cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Disconnect
          </button>
        </div>
      </div>
    </header>
  );
}

export function CostGuardBanner({
  title,
  detail,
  estimatedHourlyUsd,
  actionLabel,
  onConfirm,
  onCancel,
}: {
  title: string;
  detail: string;
  estimatedHourlyUsd?: number;
  actionLabel?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
}) {
  return (
    <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <DollarSign className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
        <div>
          <div className="font-semibold text-amber-200">
            {title}
            {estimatedHourlyUsd !== undefined && (
              <span className="ml-2 font-mono text-xs text-amber-300">
                (~${estimatedHourlyUsd.toFixed(3)}/hr on your Boat account)
              </span>
            )}
          </div>
          <div className="text-xs text-amber-200/80 mt-0.5">{detail}</div>
        </div>
      </div>
      {onConfirm && (
        <div className="flex items-center gap-2 shrink-0">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-amber-500/30 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/10 cursor-pointer"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold px-3.5 py-1.5 text-xs cursor-pointer"
          >
            {actionLabel ?? "Confirm & Spend"}
          </button>
        </div>
      )}
    </div>
  );
}

export function EventTimeline({
  events,
  emptyLabel = "Waiting for agent activity…",
  showToolDetails = true,
  compact = false,
}: {
  events: BoatEvent[];
  emptyLabel?: string;
  showToolDetails?: boolean;
  compact?: boolean;
}) {
  if (events.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className={compact ? "space-y-2" : "space-y-3"}>
      {events.map((ev) => {
        const ts = ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString() : "";
        if (ev.type === "prompt") {
          return (
            <div
              key={ev.id}
              className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs space-y-1"
            >
              <div className="flex items-center justify-between text-[11px] text-sky-300 font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5" />
                  PROMPT {ev.data?.provider ? `(${ev.data.provider})` : ""}
                </span>
                <span className="text-slate-400 font-mono">{ts}</span>
              </div>
              <p className="text-slate-100 whitespace-pre-wrap leading-relaxed">
                {String(ev.data?.prompt ?? "")}
              </p>
            </div>
          );
        }

        if (ev.type === "steer") {
          return (
            <div
              key={ev.id}
              className="rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/15 p-3 text-xs space-y-1"
            >
              <div className="flex items-center justify-between text-[11px] text-fuchsia-300 font-semibold">
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5" />
                  MID-TURN STEER
                  {ev.data?.mode && (
                    <span className="rounded bg-fuchsia-500/20 px-1.5 py-0.5 font-mono text-[10px]">
                      {String(ev.data.mode)}
                    </span>
                  )}
                </span>
                <span className="text-slate-400 font-mono">{ts}</span>
              </div>
              <p className="text-fuchsia-50 whitespace-pre-wrap">{String(ev.data?.message ?? "")}</p>
            </div>
          );
        }

        const tools = ev.data?.tools ?? [];
        return (
          <div
            key={ev.id}
            className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs space-y-2"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                {ev.data?.model ? String(ev.data.model) : "Agent"}
                {ev.data?.is_streaming && (
                  <span className="text-sky-400 animate-pulse">streaming…</span>
                )}
              </span>
              <span className="font-mono">{ts}</span>
            </div>

            {ev.data?.content && (
              <p className="text-slate-200 whitespace-pre-wrap leading-relaxed">
                {String(ev.data.content)}
              </p>
            )}

            {tools.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {tools.map((t, idx) => (
                  <div
                    key={t.use?.id ?? idx}
                    className="rounded-lg border border-slate-800/90 bg-slate-900/80 px-2.5 py-1.5 font-mono text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 text-amber-300">
                      <Wrench className="w-3 h-3 shrink-0" />
                      <span>{t.use?.name ?? "Tool"}</span>
                      {showToolDetails && t.use?.input && (
                        <span className="text-slate-400 truncate">
                          {JSON.stringify(t.use.input).slice(0, 100)}
                        </span>
                      )}
                    </div>
                    {showToolDetails && t.result?.content && (
                      <div
                        className={`mt-1 truncate ${
                          t.result.is_error ? "text-rose-400" : "text-emerald-300/80"
                        }`}
                      >
                        ↳ {t.result.content.slice(0, 140)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function DesktopStreamFrame({
  sandboxId,
  fetchDesktopUrl,
  isDemo,
  title = "Live Sandbox Desktop (Host Only)",
}: {
  sandboxId: string;
  fetchDesktopUrl: () => Promise<{ desktopUrl?: string | null; provisioning?: boolean }>;
  isDemo?: boolean;
  title?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchDesktopUrl();
      if (res.desktopUrl) {
        setUrl(appendOverlayZero(res.desktopUrl));
      } else if (res.provisioning) {
        setError("Desktop stream provisioning — retry in a few seconds.");
      } else {
        setError("Desktop stream unavailable for this sandbox.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load desktop stream");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Boat desktop URLs expire after 10 min; refresh proactively every 8.5 min
    const iv = setInterval(() => void load(), 8.5 * 60_000);
    return () => clearInterval(iv);
  }, [sandboxId]);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/70 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-200">
          <Monitor className="w-3.5 h-3.5 text-sky-400" />
          {title}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1 text-slate-400 hover:text-white cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
          Refresh token
        </button>
      </div>

      {error ? (
        <div className="p-6 text-center text-xs text-rose-300">{error}</div>
      ) : isDemo ? (
        <div className="aspect-video bg-gradient-to-br from-slate-950 via-[#0d1526] to-slate-950 p-5 flex flex-col justify-between font-mono text-xs">
          <div className="flex items-center justify-between text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Ubuntu 24.04 • Moonlight Stream ({sandboxId})
            </span>
            <span className="text-[10px] text-sky-400">overlay=0 • host-only token</span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-black/70 p-4 space-y-1.5 text-emerald-300">
            <div className="text-slate-500">$ boat desktop {sandboxId} --overlay=0</div>
            <div>[desktop] connected via ephemeral Moonlight session</div>
            <div>[agent] watching live workspace edits &amp; test runner...</div>
            <div className="text-sky-300">[security] URL fetched on-demand, never logged or shared with spectators</div>
          </div>
          <div className="text-[11px] text-slate-500">
            In live Boat OAuth mode, this renders the real interactive Moonlight &lt;iframe&gt; directly.
          </div>
        </div>
      ) : url ? (
        <iframe
          src={url}
          title={title}
          allow="autoplay; fullscreen; clipboard-read; clipboard-write"
          className="w-full aspect-video border-0 bg-black"
        />
      ) : (
        <div className="aspect-video flex items-center justify-center text-xs text-slate-500">
          Connecting Moonlight stream…
        </div>
      )}
    </div>
  );
}
