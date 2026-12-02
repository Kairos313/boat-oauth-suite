import React from "react";
import { useCurrentFrame } from "remotion";
import { Anchor, Github, Scale, ShieldCheck } from "lucide-react";
import { al, C, MONO } from "./theme";
import { enter, fadeOut, MaskedLine, pulse, ramp } from "./anim";
import {
  AgentFeed,
  AppHeaderBar,
  BigPill,
  BoatBadge,
  DirectOverride,
  EmptyBroadcast,
  HostQueue,
  LaunchCard,
  type QItem,
  RoomBar,
  type RoomBarProps,
  Win,
  Wordmark,
} from "./product";

/** Places app-px content on the stage at a scale. */
export const Scaled: React.FC<{
  x: number;
  y: number;
  s: number;
  w?: number;
  children?: React.ReactNode;
  style?: React.CSSProperties;
}> = ({ x, y, s, w, children, style }) => (
  <div
    style={{
      position: "absolute",
      left: x,
      top: y,
      width: w,
      transformOrigin: "0 0",
      transform: `scale(${s})`,
      ...style,
    }}
  >
    {children}
  </div>
);

/** A scene exists only inside [from, to] and cross-dissolves at both ends. */
export const Scene: React.FC<{
  from: number;
  to: number;
  children?: React.ReactNode;
  fadeIn?: number;
  fadeOutDur?: number;
  push?: number;
}> = ({ from, to, children, fadeIn = 9, fadeOutDur = 10, push = 0.02 }) => {
  const f = useCurrentFrame();
  if (f < from || f > to + fadeOutDur) return null;
  const i = ramp(f, from, fadeIn);
  const o = fadeOut(f, to, fadeOutDur);
  const scale = 1 + push * (1 - i) - push * (1 - o);
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        opacity: Math.min(i, o),
        transform: `scale(${scale})`,
      }}
    >
      {children}
    </div>
  );
};

export const HOST_WIN = { w: 1260, h: 700, s: 1.46, x: 40, y: 28 };

/** The full Host Studio page (header + launch form + live control room). */
export const HostStudioPage: React.FC<{
  inAt: number;
  goLivePress?: number;
  goLiveGlow?: number;
  creating?: number;
  /** 0 = "No Active Broadcast Yet", 1 = live control room. */
  live: number;
  bar: RoomBarProps;
  queue: QItem[];
  queueRowH?: number;
  queueListH?: number;
  feed?: React.ReactNode;
  feedRight?: React.ReactNode;
  feedScroll?: number;
  feedGlow?: number;
  feedGlowColor?: string;
  feedH?: number;
  mode?: "veto_5s" | "host_approve" | "auto";
  winGlow?: number;
  winGlowColor?: string;
}> = ({
  inAt,
  goLivePress,
  goLiveGlow,
  creating,
  live,
  bar,
  queue,
  queueRowH,
  queueListH,
  feed,
  feedRight,
  feedScroll,
  feedGlow,
  feedGlowColor,
  feedH,
  mode,
  winGlow,
  winGlowColor,
}) => {
  const f = useCurrentFrame();
  return (
    <Win w={HOST_WIN.w} h={HOST_WIN.h} url="localhost:3001" label="Host Studio" glowAmt={winGlow} glow={winGlowColor}>
      <div style={enter(f, inAt + 2, { y: -8, s: 1 })}>
        <AppHeaderBar live={live} />
      </div>
      <div style={{ display: "flex", gap: 20, padding: 20 }}>
        <div style={{ width: 384, flexShrink: 0, ...enter(f, inAt + 6) }}>
          <LaunchCard press={goLivePress} glow={goLiveGlow} creating={creating} mode={mode} />
        </div>
        <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
          <div style={{ position: "absolute", inset: 0, opacity: (1 - live) * ramp(f, inAt + 10, 9) }}>
            <div style={{ transform: `translateY(${(1 - ramp(f, inAt + 10, 12)) * 14}px)` }}>
              <EmptyBroadcast />
            </div>
          </div>
          <div style={{ opacity: live, display: "flex", flexDirection: "column", gap: 16, transform: `translateY(${(1 - live) * 12}px)` }}>
            <RoomBar {...bar} />
            <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
              <div style={{ width: 290, flexShrink: 0 }}>
                <HostQueue items={queue} rowH={queueRowH} listH={queueListH}>
                  <DirectOverride />
                </HostQueue>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <AgentFeed host right={feedRight} h={feedH ?? 390} scroll={feedScroll} glow={feedGlow} glowColor={feedGlowColor} pt="hostFeed">
                  {feed}
                </AgentFeed>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Win>
  );
};

/** Finale lockup shared across Backseat, Rewind, and Multiverse films. */
export const EndLockup: React.FC<{
  at: { lockup: number; tagline: number; pills: number; url: number; boat: number };
  vertical?: boolean;
  k?: number;
  pills?: boolean;
  boatButton?: boolean;
  brand?: string;
  brandColor?: string;
  taglineWords?: string[];
}> = ({
  at,
  vertical = false,
  k = 1,
  pills = true,
  boatButton = false,
  brand = "Backseat",
  brandColor = C.amber,
  taglineWords = ["Twitch", "Plays", "Coding", "Agent"],
}) => {
  const f = useCurrentFrame();
  const dot = pulse(f, at.lockup, 4, 26);
  const wordSize = (vertical ? 132 : 156) * k;
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 34 * k,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          opacity: ramp(f, at.lockup - 6, 30),
          background: `radial-gradient(${vertical ? 900 : 1100}px ${vertical ? 900 : 620}px at 50% 46%, ${al(brandColor, 0.17)}, transparent 70%)`,
        }}
      />
      <div style={{ ...enter(f, at.lockup, { y: 16, s: 0.94 }), position: "relative" }}>
        {brand === "Backseat" ? (
          <Wordmark size={wordSize} dotPulse={dot} />
        ) : (
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: wordSize * 0.24,
              fontSize: wordSize,
              fontWeight: 900,
              letterSpacing: "-0.04em",
              color: C.white,
              lineHeight: 1,
            }}
          >
            <span
              style={{
                width: wordSize * 0.24,
                height: wordSize * 0.24,
                borderRadius: 999,
                background: brandColor,
                boxShadow: `0 0 ${wordSize * (0.28 + 0.35 * dot)}px ${al(brandColor, 0.85)}`,
                transform: `scale(${1 + 0.2 * dot})`,
              }}
            />
            {brand}
          </span>
        )}
      </div>
      <div style={{ position: "relative" }}>
        <MaskedLine
          at={at.tagline}
          size={(vertical ? 50 : 56) * k}
          weight={600}
          color={C.s200}
          tracking={-0.02}
          words={taglineWords}
        />
      </div>
      {pills ? (
        <div
          style={{
            position: "relative",
            display: "flex",
            flexDirection: vertical ? "column" : "row",
            alignItems: "center",
            gap: 18 * k,
            marginTop: 8 * k,
          }}
        >
          <div style={enter(f, at.pills)}>
            <BigPill color={C.emerald} fs={(vertical ? 34 : 30) * k} icon={<ShieldCheck size={(vertical ? 38 : 34) * k} />} glow={pulse(f, at.pills + 4, 6, 22)}>
              $0 Extra Compute
            </BigPill>
          </div>
          <div style={enter(f, at.pills + 4)}>
            <BigPill color={C.s400} fs={(vertical ? 34 : 30) * k} icon={<Scale size={(vertical ? 36 : 32) * k} />}>
              Open Source (MIT)
            </BigPill>
          </div>
        </div>
      ) : null}
      <div
        style={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: 16 * k,
          fontFamily: MONO,
          fontSize: (vertical ? 35 : 38) * k,
          fontWeight: 500,
          color: C.white,
          marginTop: 10 * k,
          ...enter(f, at.url),
        }}
      >
        <Github size={(vertical ? 42 : 44) * k} color={C.s200} />
        github.com/Kairos313/boat-oauth-suite
      </div>
      <div style={{ position: "relative", ...enter(f, at.boat) }}>
        {boatButton ? (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 16 * k,
              borderRadius: 22 * k,
              background: C.sky600,
              color: C.white,
              fontSize: 38 * k,
              fontWeight: 700,
              padding: `${22 * k}px ${44 * k}px`,
              marginTop: 14 * k,
              boxShadow: `0 16px 44px ${al(C.sky600, 0.45)}, 0 0 ${50 * pulse(f, at.boat + 6, 6, 26)}px ${al(C.sky, 0.6)}`,
            }}
          >
            <Anchor size={40 * k} />
            Sign in with Boat
          </div>
        ) : (
          <BoatBadge fs={(vertical ? 30 : 26) * k} />
        )}
      </div>
    </div>
  );
};
