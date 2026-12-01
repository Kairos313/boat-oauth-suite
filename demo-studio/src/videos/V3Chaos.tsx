import React from "react";
import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from "remotion";
import { Github, ShieldCheck } from "lucide-react";
import { V3 as B } from "../beats";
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
  MaskedLine,
  mix,
  Pointer,
  pressAmt,
  pulse,
  ramp,
  smoothRank,
  sp,
  Stage,
  Typed,
} from "../anim";
import {
  AgentCard,
  AgentFeed,
  AppHeaderBar,
  BigPill,
  BoatBadge,
  HostQueue,
  type QItem,
  RoomBar,
  ToolChip,
  Win,
  Wordmark,
} from "../product";
import { Scaled } from "../shared";

// ── Beat sheet (frames @ 30fps) — all numbers come from src/beats.ts ────────
const {
  UI_IN, CALM_TYPE_START, CALM_TYPE_END, CALM_PITCH_LAND, CALM_VOTES_START, CALM_VOTES_END,
  TROLL_TYPE_START, TROLL_TYPE_END, TROLL_LAND, EXPLODE_START, TROLL_TAKES_LEAD, EXPLODE_END,
  VETO_OPEN, VETO_4, VETO_3, VETO_2, CLICK_VETO, CLICK_PAUSE, CLICK_INTERRUPT, CALM_RETURN,
  SHIELD_IN, HEADLINE, PILL_FIRST, PILL_STAGGER, END_TAG,
} = B;

const CALM = "Add neon trails and screen shake on ball impact!";
const TROLL = "Delete the repo & replace it with ASCII bees";
const TROLL_GONE = CLICK_VETO + 16;

const CAPS: Cap[] = [
  { from: UI_IN + 8, to: TROLL_TYPE_START - 6, text: "A peaceful crowd. *“Add neon trails.”*" },
  { from: TROLL_TYPE_START, to: EXPLODE_START + 4, text: "Then a troll pitches…", accent: C.rose300 },
  { from: EXPLODE_START + 8, to: VETO_OPEN - 4, text: "…and the crowd *votes it to #1.*", accent: C.rose300 },
  { from: VETO_OPEN, to: CLICK_VETO - 4, text: "*5-second veto window.* The host holds the kill switch.", accent: C.rose300 },
  { from: CLICK_VETO, to: CLICK_PAUSE - 3, text: "*Veto Round.*", accent: C.rose300 },
  { from: CLICK_PAUSE, to: CLICK_INTERRUPT - 3, text: "*Pause Crowd.*", accent: C.amber300 },
  { from: CLICK_INTERRUPT, to: SHIELD_IN - 4, text: "*Interrupt Agent.*", accent: C.rose300 },
];

// [calm pitch, synthwave pitch, troll pitch]
const votesAt = (f: number): number[] => {
  const calm =
    f < CALM_PITCH_LAND
      ? -2
      : Math.round(interpolate(f, [CALM_PITCH_LAND, CALM_VOTES_START, CALM_VOTES_END, VETO_OPEN], [1, 1, 41, 58], CLAMP));
  const synth = Math.round(interpolate(f, [0, CALM_VOTES_END, VETO_OPEN], [9, 22, 31], CLAMP));
  const troll =
    f < TROLL_LAND || f >= TROLL_GONE
      ? -3
      : Math.round(
          interpolate(f, [TROLL_LAND, EXPLODE_START, EXPLODE_END], [1, 4, 318], {
            ...CLAMP,
            easing: Easing.in(Easing.quad),
          })
        );
  return [calm, synth, troll];
};

/** 0 → 1 danger level across the whole film. */
const dangerAt = (f: number): number =>
  interpolate(
    f,
    [TROLL_LAND, EXPLODE_END, VETO_2 + 10, CLICK_VETO + 8, CLICK_PAUSE + 8, CLICK_INTERRUPT + 10],
    [0, 0.55, 1, 0.6, 0.3, 0],
    CLAMP
  );

const VetoOverlay: React.FC = () => {
  const f = useCurrentFrame();
  if (f < VETO_OPEN - 2 || f > CLICK_VETO + 40) return null;
  const left = Math.max(0, (VETO_OPEN + 150 - Math.min(f, CLICK_VETO)) / 30);
  const secs = Math.ceil(left);
  const vetoed = ramp(f, CLICK_VETO, 8);
  const beat = Math.max(
    pulse(f, VETO_OPEN, 3, 14),
    pulse(f, VETO_4, 3, 14),
    pulse(f, VETO_3, 3, 14),
    pulse(f, VETO_2, 3, 14)
  );
  const hot = ramp(f, VETO_OPEN, 100);
  const col = mix(vetoed, mix(hot, C.amber, C.rose), C.emerald);
  const e = enter(f, VETO_OPEN, { y: 16, s: 0.95 });
  const R = 122;
  const circ = 2 * Math.PI * R;
  return (
    <div
      style={{
        position: "absolute",
        left: 836,
        top: 520,
        width: 1000,
        height: 396,
        boxSizing: "border-box",
        borderRadius: 30,
        border: `3px solid ${col}`,
        background: mix(vetoed, mix(hot, "#1c1408", "#220a12"), "#06170f"),
        boxShadow: `0 30px 80px rgba(0,0,0,0.6), 0 0 ${50 + 60 * beat}px ${mix(vetoed, al(C.rose, 0.25 + 0.3 * hot), al(C.emerald, 0.4))}`,
        display: "flex",
        alignItems: "center",
        gap: 44,
        padding: "0 50px",
        ...e,
        opacity: (e.opacity as number) * fadeOut(f, CLICK_VETO + 26, 12),
        transform: `${e.transform} scale(${1 + 0.02 * beat})`,
      }}
    >
      <div style={{ position: "relative", width: 280, height: 280, flexShrink: 0 }}>
        <svg width={280} height={280} style={{ position: "absolute", inset: 0, transform: "rotate(-90deg)" }}>
          <circle cx={140} cy={140} r={R} fill="none" stroke={al(C.s700, 0.6)} strokeWidth={14} />
          <circle
            cx={140}
            cy={140}
            r={R}
            fill="none"
            stroke={col}
            strokeWidth={14}
            strokeLinecap="round"
            strokeDasharray={`${circ * (left / 5)} ${circ}`}
          />
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontFamily: MONO,
            fontWeight: 700,
            fontSize: 150,
            color: col,
            fontVariantNumeric: "tabular-nums",
            transform: `scale(${1 + 0.1 * beat})`,
            textShadow: `0 0 ${40 * beat}px ${al(C.rose, 0.8)}`,
          }}
        >
          {secs}
          <span style={{ fontSize: 70, marginTop: 44 }}>s</span>
        </div>
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ position: "relative", fontFamily: MONO, fontWeight: 700, fontSize: 30, letterSpacing: "0.16em", color: col, height: 40 }}>
          <span style={{ position: "absolute", left: 0, opacity: 1 - vetoed }}>VETO WINDOW</span>
          <span style={{ position: "absolute", left: 0, opacity: vetoed }}>ROUND VETOED</span>
        </div>
        <div style={{ fontSize: 26, fontWeight: 700, color: C.s200, marginTop: 14, whiteSpace: "nowrap" }}>
          Winner Selected — Host 5s veto window…
        </div>
        <div style={{ fontSize: 38, fontWeight: 800, color: C.white, marginTop: 14, lineHeight: 1.24, letterSpacing: -0.6 }}>
          {["“Delete the repo & replace it", "with ASCII bees”"].map((line, i) => (
            <div key={line}>
              <span style={{ position: "relative", display: "inline-block", whiteSpace: "nowrap" }}>
                {line}
                <span
                  style={{
                    position: "absolute",
                    left: -4,
                    top: "54%",
                    height: 5,
                    width: `calc(${ramp(f, CLICK_VETO + 2 + i * 5, 9, EASE_IO) * 100}% + ${8 * ramp(f, CLICK_VETO + 2 + i * 5, 9, EASE_IO)}px)`,
                    background: C.emerald400,
                    borderRadius: 3,
                  }}
                />
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const Lockup: React.FC = () => {
  const f = useCurrentFrame();
  if (f < SHIELD_IN - 2) return null;
  const pills = ["5s Veto", "Host Approve", "Instant Kill Switch", "Zero Secrets Leaked"];
  const shield = pulse(f, HEADLINE, 5, 30);
  return (
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column" }}>
      <AbsoluteFill
        style={{
          opacity: ramp(f, SHIELD_IN, 20),
          background: `radial-gradient(1200px 700px at 50% 44%, ${al(C.emerald, 0.2)}, rgba(7,10,18,0.55) 70%)`,
        }}
      />
      <div style={{ position: "relative", ...enter(f, SHIELD_IN, { y: 14, s: 0.94 }) }}>
        <div
          style={{
            width: 190,
            height: 190,
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: `radial-gradient(circle, ${al(C.emerald, 0.28 + 0.25 * shield)}, transparent 70%)`,
          }}
        >
          <ShieldCheck size={150} color={C.emerald400} strokeWidth={1.7} style={{ transform: `scale(${1 + 0.07 * shield})` }} />
        </div>
      </div>
      <div style={{ position: "relative", marginTop: 14, display: "flex", flexDirection: "column", gap: 4 }}>
        <MaskedLine at={HEADLINE} size={118} words={["Crowd", "chaos."]} />
        <MaskedLine at={HEADLINE + 8} size={118} color={C.emerald300} words={["Zero", "blast", "radius."]} />
      </div>
      <div style={{ position: "relative", display: "flex", gap: 18, marginTop: 44 }}>
        {pills.map((p, i) => (
          <div key={p} style={enter(f, PILL_FIRST + i * PILL_STAGGER)}>
            <BigPill color={C.emerald} fs={32} solid glow={pulse(f, PILL_FIRST + i * PILL_STAGGER + 3, 5, 20) * 0.7}>
              {p}
            </BigPill>
          </div>
        ))}
      </div>
      <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 30, marginTop: 56, ...enter(f, END_TAG) }}>
        <Wordmark size={50} />
        <span style={{ display: "inline-flex", alignItems: "center", gap: 12, fontFamily: MONO, fontSize: 29, color: C.s200 }}>
          <Github size={34} color={C.s300} />
          github.com/Kairos313/boat-oauth-suite
        </span>
        <BoatBadge fs={22} text="Sign in with Boat" />
      </div>
    </AbsoluteFill>
  );
};

export const ChaosKillSwitch: React.FC = () => {
  const f = useCurrentFrame();
  const danger = dangerAt(f);
  const calm = ramp(f, CALM_RETURN, 26);
  const v = votesAt(f);
  const paused = ramp(f, CLICK_PAUSE + 1, 10);
  const interrupted = ramp(f, CLICK_INTERRUPT + 1, 10);
  const dim = ramp(f, SHIELD_IN, 18);

  const items: QItem[] = [
    {
      id: "synth",
      text: "Add a synthwave soundtrack toggle",
      handle: "viewer_58",
      votes: v[1]!,
      rank: smoothRank(f, votesAt, 1),
      show: sp(f, UI_IN + 10),
    },
    {
      id: "calm",
      text: <Typed text={CALM} start={CALM_TYPE_START} end={CALM_TYPE_END} caretUntil={CALM_PITCH_LAND} />,
      handle: "viewer_45",
      votes: Math.max(1, v[0]!),
      rank: smoothRank(f, votesAt, 0),
      show: sp(f, CALM_TYPE_START - 6),
      pending: fadeOut(f, CALM_PITCH_LAND - 2, 8),
    },
    {
      id: "troll",
      text: <Typed text={TROLL} start={TROLL_TYPE_START} end={TROLL_TYPE_END} caretUntil={TROLL_LAND} caretColor={C.rose300} />,
      handle: "chaos_goblin",
      votes: Math.max(1, votesAt(Math.min(f, TROLL_GONE - 1))[2]!),
      rank: smoothRank(f, votesAt, 2),
      show: sp(f, TROLL_TYPE_START - 6) * fadeOut(f, CLICK_VETO + 14, 12),
      pending: fadeOut(f, TROLL_LAND - 2, 8),
      danger: ramp(f, TROLL_LAND, 24),
      struck: ramp(f, CLICK_VETO + 2, 10),
    },
  ];
  const nProposals = 1 + (f >= CALM_PITCH_LAND ? 1 : 0) + (f >= TROLL_LAND && f < TROLL_GONE ? 1 : 0);

  const roundSecs = Math.max(0, Math.ceil((VETO_OPEN - f) / 30));
  const vetoSecs = Math.max(0, Math.ceil((VETO_OPEN + 150 - f) / 30));
  const timerText =
    f < VETO_OPEN ? `${roundSecs}s left` : f < CLICK_VETO + 4 ? `Veto window ${vetoSecs}s` : "20s left";
  const watching = countTo(f, 212, 1048, EXPLODE_START, VETO_OPEN + 40, EASE_IO);

  // Rising tension: deterministic shake + heartbeat on every veto second.
  const beat = Math.max(pulse(f, VETO_OPEN, 3, 16), pulse(f, VETO_4, 3, 16), pulse(f, VETO_3, 3, 16), pulse(f, VETO_2, 3, 16));
  // A low tremor that builds with the vote explosion, plus a short kick on each veto second.
  const tremor = 1.1 * ramp(f, EXPLODE_START + 20, 90) * fadeOut(f, CLICK_VETO, 6);
  const kick =
    4.2 *
    Math.max(pulse(f, VETO_OPEN, 2, 10), pulse(f, VETO_4, 2, 10), pulse(f, VETO_3, 2, 10), pulse(f, VETO_2, 2, 10)) *
    fadeOut(f, CLICK_VETO, 4);
  const sx = Math.sin(f * 1.13) * tremor + Math.sin(f * 2.9) * kick;
  const sy = Math.cos(f * 1.41) * tremor + Math.cos(f * 2.3) * kick * 0.6;
  const slam = Math.max(pulse(f, CLICK_VETO, 2, 12), pulse(f, CLICK_PAUSE, 2, 12), pulse(f, CLICK_INTERRUPT, 2, 12));

  const hotVeto = ramp(f, VETO_OPEN, 12) * fadeOut(f, CLICK_VETO + 4, 10) * (0.55 + 0.45 * beat);

  return (
    <Stage
      tint={calm > 0.5 ? C.emerald : C.rose}
      tintAmt={Math.max(danger * (0.75 + 0.25 * beat), calm * 0.55)}
      glowA={mix(danger, C.amber, C.rose)}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          opacity: 1 - 0.86 * dim,
          transform: `translate(${sx}px, ${sy}px) scale(${1 - 0.02 * dim + 0.004 * slam})`,
        }}
      >
        <Scaled x={50} y={28} s={1.7}>
          <div style={enter(f, UI_IN - 8, { y: 16 })}>
            <Win
              w={1070}
              h={600}
              url="localhost:3001"
              label="Host Studio"
              glow={mix(calm, C.rose, C.emerald)}
              glowAmt={Math.max(danger * 0.9, calm * (1 - dim) * 0.8)}
            >
              <AppHeaderBar live={1} short />
              <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16 }}>
                <RoomBar
                  paused={paused}
                  roundNo={f < CLICK_VETO + 4 ? 4 : 5}
                  watching={fmt(watching)}
                  watchGlow={ramp(f, EXPLODE_START, 12) * fadeOut(f, VETO_OPEN + 40, 14)}
                  timerText={timerText}
                  timerDanger={ramp(f, VETO_OPEN, 20) * fadeOut(f, CLICK_VETO + 2, 10)}
                  modeLabel="5s Host Veto"
                  border={mix(danger, al(C.amber, 0.3), al(C.rose, 0.7))}
                  press={{
                    veto: pressAmt(f, CLICK_VETO),
                    pause: pressAmt(f, CLICK_PAUSE),
                    interrupt: pressAmt(f, CLICK_INTERRUPT),
                  }}
                  glow={{
                    veto: Math.max(hotVeto, pulse(f, CLICK_VETO, 2, 16)),
                    pause: Math.max(ramp(f, CLICK_VETO + 6, 8) * fadeOut(f, CLICK_PAUSE + 3, 8) * 0.7, pulse(f, CLICK_PAUSE, 2, 16)),
                    interrupt: Math.max(ramp(f, CLICK_PAUSE + 6, 8) * fadeOut(f, CLICK_INTERRUPT + 3, 8) * 0.7, pulse(f, CLICK_INTERRUPT, 2, 16)),
                  }}
                />
                <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
                  <div style={{ width: 430, flexShrink: 0, opacity: 1 - 0.35 * paused }}>
                    <HostQueue
                      items={items}
                      count={nProposals}
                      listH={178}
                      border={mix(danger, C.s800, al(C.rose, 0.6))}
                    />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <AgentFeed
                      host
                      right={`${3 + (f >= 96 ? 1 : 0)} events`}
                      h={240}
                      scroll={70 * ramp(f, 92, 16, EASE_IO)}
                      glow={pulse(f, CLICK_INTERRUPT, 3, 26)}
                      glowColor={C.rose}
                    >
                      <AgentCard
                        at={UI_IN + 6}
                        ts="2:21:40 PM"
                        streaming={fadeOut(f, 96, 8)}
                        tools={<ToolChip at={UI_IN + 46} name="Write" input='{"file_path":"src/pong.ts"}' />}
                      >
                        <Typed text="Implementing ball physics and paddle collisions." start={UI_IN + 10} end={UI_IN + 40} caretUntil={UI_IN + 48} />
                      </AgentCard>
                      <AgentCard
                        at={96}
                        ts="2:21:44 PM"
                        streaming={1 - interrupted}
                        dim={interrupted * 0.6}
                        glow={pulse(f, CLICK_INTERRUPT, 3, 22)}
                        glowColor={C.rose}
                        tools={<ToolChip at={140} name="Bash" input='{"command":"npm test"}' />}
                      >
                        <Typed text="Adding the scoreboard, then running the test suite." start={100} end={134} caretUntil={CLICK_INTERRUPT} />
                        <span
                          style={{
                            marginLeft: 8,
                            fontFamily: MONO,
                            fontSize: 10,
                            padding: "2px 6px",
                            borderRadius: 4,
                            border: `1px solid ${al(C.rose, 0.4)}`,
                            background: al(C.rose, 0.1),
                            color: C.rose300,
                            opacity: interrupted,
                          }}
                        >
                          interrupt
                        </span>
                      </AgentCard>
                    </AgentFeed>
                  </div>
                </div>
              </div>
            </Win>
          </div>
        </Scaled>
        <VetoOverlay />
      </div>

      <Lockup />

      <Pointer
        steps={[
          { at: CLICK_VETO, target: "veto", travel: 15, settle: 6 },
          { at: CLICK_PAUSE, target: "pause", travel: 14, settle: 7 },
          { at: CLICK_INTERRUPT, target: "interrupt", travel: 13, settle: 7 },
        ]}
        from={{ x: 1380, y: 990 }}
        enterAt={CLICK_VETO - 30}
        exitAt={CLICK_INTERRUPT + 18}
        label="Host"
        color={C.emerald300}
      />
      <Captions caps={CAPS} />
    </Stage>
  );
};
