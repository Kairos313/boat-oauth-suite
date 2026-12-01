import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Radio, Shield, ShieldCheck, Users } from "lucide-react";
import { V2 as B } from "../beats";
import { al, C, MONO } from "../theme";
import {
  type Cap,
  Captions,
  CLAMP,
  countTo,
  EASE_IO,
  enter,
  fadeOut,
  fmt,
  pulse,
  ramp,
  smoothRank,
  sp,
  Stage,
  SteerArc,
  Typed,
  useMeasured,
} from "../anim";
import { AgentCard, AgentFeed, type QItem, SCOPES, SteerCard, ToolChip, VotingCard, Wordmark } from "../product";
import { EndLockup, Scaled, Scene } from "../shared";

// ── Beat sheet (frames @ 30fps) — all numbers come from src/beats.ts ────────
const {
  TITLE_HIT, TITLE_UNDERLINE, TITLE_DOCK, RACE_IN, RACE_START, LEAD_CHANGE_1, LEAD_CHANGE_2,
  TICK3, TICK2, TICK1, RACE_LOCK, STEER_FLASH, STEER_LAND, PIVOT,
  BADGES_IN, BADGE_1, BADGE_2, SCOPE_FIRST, SCOPE_STAGGER, END_IN, END_LOCKUP, END_URL,
} = B;

const RACE_OUT = BADGES_IN - 10;
const WINNER = "Add neon laser powerups";

const CAPS: Cap[] = [
  { from: RACE_IN + 6, to: LEAD_CHANGE_2 - 6, text: "The crowd pitches. *The crowd votes.*" },
  { from: LEAD_CHANGE_2 - 2, to: STEER_FLASH - 6, text: "Top vote *wins the round…*" },
  { from: STEER_FLASH, to: RACE_OUT, text: "…and *hijacks the agent mid-turn.*" },
];

// Three proposals, two lead changes (C → B at LEAD_CHANGE_1, B → A at LEAD_CHANGE_2).
const KF = [RACE_START, LEAD_CHANGE_1, LEAD_CHANGE_2, RACE_LOCK];
const votesAt = (f: number): number[] => [
  Math.round(interpolate(f, KF, [12, 58, 152, 312], CLAMP)),
  Math.round(interpolate(f, KF, [25, 80, 150, 203], CLAMP)),
  Math.round(interpolate(f, KF, [40, 78, 112, 131], CLAMP)),
];

const Title: React.FC = () => {
  const f = useCurrentFrame();
  const dock = interpolate(f, [TITLE_DOCK, TITLE_DOCK + 22], [0, 1], { ...CLAMP, easing: EASE_IO });
  // Already on screen at frame 0 — the entrance is pre-rolled so the first frame reads.
  const settle = ramp(f, TITLE_HIT - 7, 16);
  const line = (i: number) => ramp(f, TITLE_HIT - 7 + i * 3, 16);
  const under = ramp(f, TITLE_UNDERLINE, 14, EASE_IO);
  return (
    <div
      style={{
        position: "absolute",
        left: 70,
        top: interpolate(dock, [0, 1], [300, 40]),
        width: 1780,
        transformOrigin: "0 0",
        transform: `scale(${(1 - 0.67 * dock) * (1.05 - 0.05 * settle)})`,
        textAlign: "center",
        fontWeight: 900,
        fontSize: 214,
        lineHeight: 0.94,
        letterSpacing: "-0.045em",
        opacity: fadeOut(f, RACE_OUT, 8),
      }}
    >
      <div style={{ color: C.white, transform: `translateY(${(1 - line(0)) * 16}px)` }}>TWITCH PLAYS</div>
      <div style={{ position: "relative", display: "inline-block", color: C.amber400, transform: `translateY(${(1 - line(1)) * 16}px)` }}>
        CLAUDE CODE.
        <div
          style={{
            position: "absolute",
            left: 0,
            bottom: -18,
            height: 16,
            width: `${under * 100}%`,
            borderRadius: 8,
            background: C.amber,
            boxShadow: `0 0 40px ${al(C.amber, 0.7)}`,
          }}
        />
      </div>
    </div>
  );
};

const Race: React.FC = () => {
  const f = useCurrentFrame();
  const { ref, rects } = useMeasured(["row-a", "activeTurn"]);
  const v = votesAt(f);
  const meta = [
    { id: "a", text: WINNER, handle: "dev_890" },
    { id: "b", text: "Rewrite the whole thing in Rust", handle: "rustacean_7" },
    { id: "c", text: "Add a 2-player keyboard mode", handle: "viewer_58" },
  ];
  const items: QItem[] = meta.map((m, i) => ({
    ...m,
    votes: v[i]!,
    rank: smoothRank(f, votesAt, i, 12),
    show: sp(f, RACE_IN + 8 + i * 4),
  }));
  const secs = Math.max(0, Math.ceil((RACE_LOCK - f) / 30));
  const tick = Math.max(pulse(f, TICK3, 3, 12), pulse(f, TICK2, 3, 12), pulse(f, TICK1, 3, 12), pulse(f, RACE_LOCK, 3, 18));
  const hot = ramp(f, TICK3, 80) * fadeOut(f, STEER_LAND, 14);
  const land = pulse(f, STEER_LAND, 3, 26);
  const flash = pulse(f, STEER_FLASH, 3, 16);
  const rowA = rects["row-a"];
  const turn = rects["activeTurn"];
  const watching = countTo(f, 1204, 1560, RACE_START, RACE_LOCK);
  return (
    <AbsoluteFill ref={ref}>
      {/* Brand + live count, top right */}
      <div style={{ position: "absolute", right: 70, top: 60, display: "flex", alignItems: "center", gap: 22, ...enter(f, RACE_IN, { y: -10 }) }}>
        <Wordmark size={46} />
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            borderRadius: 999,
            background: al(C.amber, 0.15),
            border: `2px solid ${al(C.amber, 0.4)}`,
            padding: "6px 18px",
            fontSize: 26,
            fontWeight: 800,
            color: C.amber300,
          }}
        >
          <Radio size={28} style={{ opacity: 0.6 + 0.4 * Math.abs(Math.sin((f / 30) * Math.PI)) }} />
          LIVE
        </span>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            borderRadius: 999,
            border: `2px solid ${C.s700}`,
            background: C.s900,
            padding: "6px 18px",
            fontSize: 26,
            fontWeight: 600,
            color: C.s200,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <Users size={28} color={C.amber400} />
          {fmt(watching)} watching
        </span>
      </div>

      {/* Crowd vote race */}
      <Scaled x={70} y={236} s={2} w={470}>
        <div style={enter(f, RACE_IN + 2, { y: 16 })}>
          <VotingCard
            timerText={`${secs}s`}
            timerHot={hot}
            timerPulse={tick}
            items={items}
            ideas={false}
            glow={Math.max(ramp(f, RACE_LOCK - 6, 10) * fadeOut(f, STEER_LAND + 10, 16), 0)}
            locked={ramp(f, RACE_LOCK, 8)}
          />
        </div>
      </Scaled>

      {/* The live agent turn */}
      <Scaled x={1050} y={236} s={2} w={400}>
        <div style={enter(f, RACE_IN + 8, { y: 16 })}>
          <AgentFeed
            right={<>{4 + (f >= STEER_LAND ? 1 : 0) + (f >= PIVOT ? 1 : 0)} events • secrets scrubbed</>}
            label="Live Agent Feed"
            h={326}
            scroll={118 * ramp(f, PIVOT - 2, 14, EASE_IO)}
            glow={land}
          >
            <AgentCard
              at={RACE_IN + 12}
              pt="activeTurn"
              ts="2:14:26 PM"
              streaming={fadeOut(f, PIVOT, 8)}
              tools={
                <>
                  <ToolChip at={RACE_IN + 60} name="Read" />
                  <ToolChip at={RACE_IN + 110} name="Write" />
                </>
              }
            >
              <Typed text="Wiring up paddle physics and the scoreboard for Pong." start={RACE_IN + 16} end={RACE_IN + 56} caretUntil={RACE_IN + 64} />
            </AgentCard>
            <SteerCard at={STEER_LAND} ts="2:14:31 PM" glow={land}>
              [Backseat Crowd • Round #1 • 312 votes by @dev_890]: {WINNER}
            </SteerCard>
            <AgentCard at={PIVOT} ts="2:14:32 PM" tools={<ToolChip at={PIVOT + 18} name="Write" />}>
              <Typed text="Pivoting mid-turn: building neon laser powerups now." start={PIVOT + 3} end={PIVOT + 20} caretUntil={RACE_OUT} />
            </AgentCard>
          </AgentFeed>
        </div>
      </Scaled>

      {/* Explosive amber POST /steer flash */}
      <AbsoluteFill
        style={{
          opacity: flash,
          background: `radial-gradient(1300px 800px at ${rowA ? rowA.cx : 540}px ${rowA ? rowA.cy : 600}px, ${al(C.amber, 0.55)}, ${al(C.amber, 0.12)} 55%, transparent 80%)`,
        }}
      />
      <SteerArc
        a={rowA ? { x: rowA.x + rowA.w - 60, y: rowA.cy } : undefined}
        b={turn ? { x: turn.cx, y: turn.y + turn.h + 40 } : undefined}
        start={STEER_FLASH}
        end={STEER_LAND}
        bend={-0.3}
        width={9}
        label="POST /steer"
        labelSize={46}
        labelAt={0.5}
        hold={20}
      />
    </AbsoluteFill>
  );
};

const Badges: React.FC = () => {
  const f = useCurrentFrame();
  const n = [0, 1, 2, 3, 4].filter((i) => f >= SCOPE_FIRST + i * SCOPE_STAGGER).length;
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 40 }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 34,
          padding: "26px 64px",
          borderRadius: 48,
          border: `3px solid ${al(C.emerald, 0.6)}`,
          background: al(C.emerald, 0.14),
          boxShadow: `0 0 ${60 + 60 * pulse(f, BADGE_1 + 2, 5, 24)}px ${al(C.emerald, 0.4)}`,
          ...enter(f, BADGE_1, { y: 16, s: 0.94 }),
        }}
      >
        <ShieldCheck size={150} color={C.emerald400} strokeWidth={2} />
        <span style={{ fontSize: 150, fontWeight: 900, letterSpacing: "-0.04em", color: C.emerald300, lineHeight: 1 }}>
          $0 EXTRA COMPUTE
        </span>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 26,
          fontSize: 92,
          fontWeight: 900,
          letterSpacing: "-0.035em",
          color: C.white,
          lineHeight: 1,
          ...enter(f, BADGE_2, { y: 16, s: 0.94 }),
        }}
      >
        <Shield size={92} color={C.sky} strokeWidth={2.4} />
        <span>
          <span style={{ color: C.sky, fontVariantNumeric: "tabular-nums" }}>{Math.max(1, n)}</span> LEAST-PRIVILEGE SCOPES
        </span>
      </div>
      <div style={{ display: "flex", gap: 16 }}>
        {SCOPES.map((s, i) => (
          <span
            key={s.id}
            style={{
              fontFamily: MONO,
              fontSize: 36,
              fontWeight: 500,
              color: C.s200,
              border: `2px solid ${C.s700}`,
              background: C.s900,
              borderRadius: 14,
              padding: "8px 22px",
              ...enter(f, SCOPE_FIRST + i * SCOPE_STAGGER, { y: 14 }),
            }}
          >
            {s.id}
          </span>
        ))}
      </div>
    </AbsoluteFill>
  );
};

export const XHook: React.FC = () => {
  const f = useCurrentFrame();
  const amber = Math.max(pulse(f, STEER_FLASH, 3, 34), 0.5 * fadeOut(f, 0, 30));
  const emerald = ramp(f, BADGE_1, 12) * fadeOut(f, END_IN - 8, 10) * 0.7;
  return (
    <Stage tint={emerald > amber ? C.emerald : C.amber} tintAmt={Math.max(amber, emerald)}>
      <Scene from={RACE_IN} to={RACE_OUT} fadeIn={1} fadeOutDur={8} push={0.015}>
        <Race />
      </Scene>
      {f <= RACE_OUT + 9 ? <Title /> : null}
      <Scene from={BADGES_IN} to={END_IN - 10} fadeOutDur={8}>
        <Badges />
      </Scene>
      <Scene from={END_IN} to={B.duration}>
        <EndLockup
          at={{ lockup: END_LOCKUP, tagline: END_LOCKUP + 5, pills: END_LOCKUP + 10, url: END_URL, boat: END_URL + 6 }}
          pills={false}
        />
      </Scene>
      <Captions caps={CAPS} />
    </Stage>
  );
};
