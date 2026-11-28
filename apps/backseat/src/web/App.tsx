import React, { useEffect, useState } from "react";
import type { SessionInfo } from "@suite/boat-core";
import { SignInWithBoatCard } from "@suite/ui";
import { HostStudio } from "./HostStudio.tsx";
import { SpectatorView } from "./SpectatorView.tsx";

function parseRoomSlugFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/room\/([a-z0-9_-]+)\/?$/i);
  return m?.[1] ?? null;
}

export function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [authError] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("auth_error")
  );

  const navigate = (to: string) => {
    window.history.pushState({}, "", to);
    setPathname(to);
  };

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const roomSlug = parseRoomSlugFromPath(pathname);

  useEffect(() => {
    if (roomSlug) return; // Spectators don't need a Boat session!
    fetch("/api/session")
      .then((r) => r.json())
      .then((s: SessionInfo) => setSession(s))
      .catch(() => {});
  }, [roomSlug]);

  if (roomSlug) {
    return <SpectatorView slug={roomSlug} onGoHome={() => navigate("/")} />;
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-[#07090f] text-slate-400 flex items-center justify-center text-sm">
        Loading Backseat…
      </div>
    );
  }

  if (!session.authenticated) {
    return (
      <SignInWithBoatCard
        appName="Backseat"
        tagline="Twitch Plays Coding Agent. Grant Backseat access to 1 Boat sandbox ($0 extra compute) and let a live crowd watch scrubbed agent output and vote on mid-turn POST /steer commands."
        accentClass="from-amber-500 via-orange-500 to-rose-500"
        requestedScopes={session.requestedScopes}
        liveOAuthConfigured={session.liveOAuthConfigured}
        allowDemo={session.allowDemo}
        authError={authError}
        features={[
          {
            title: "Zero Spending Scopes",
            desc: "Only requests sandbox.read, agent.prompt, and optional desktop/host. Never creates or forks sandboxes.",
          },
          {
            title: "Live Crowd Steer Voting",
            desc: "Spectators pitch & upvote steers every 10–30s. Winning command fires via POST /steer with automatic /prompt fallback.",
          },
          {
            title: "Strict Spectator Isolation",
            desc: "Host kill switch, 5s veto window, host-only Moonlight desktop, and zero sandbox ID or secret leakage.",
          },
        ]}
      />
    );
  }

  return (
    <HostStudio
      session={session}
      onSelectOrg={async (orgId) => {
        await fetch("/api/org", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orgId }),
        });
        const next = (await fetch("/api/session").then((r) => r.json())) as SessionInfo;
        setSession(next);
      }}
      onLogout={async () => {
        await fetch("/auth/logout", { method: "POST" });
        const next = (await fetch("/api/session").then((r) => r.json())) as SessionInfo;
        setSession(next);
      }}
      onOpenSpectator={(slug) => navigate(`/room/${slug}`)}
    />
  );
}
