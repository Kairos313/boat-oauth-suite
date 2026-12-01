import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Github, Radio, Users } from "lucide-react";
import { V5 as B } from "../beats";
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
  Pointer,
  pressAmt,
  pulse,
  ramp,
  smoothRank,
  sp,
  Stage,
  SteerArc,
  Typed,
  useMeasured,
} from "../anim";
import { AgentCard, AgentFeed, PromptCard, type QItem, SpendPill, SteerCard, ToolChip, VotingCard, Wordmark } from "../product";
import { EndLockup, Scaled, Scene } from "../shared";

// ── Beat sheet (frames @ 30fps) — all numbers come from src/beats.ts ────────
const {
  HOOK, CARD_TOP_IN, CARD_BOTTOM_IN, EV_PROMPT, EV_AGENT, TOOL_READ, TOOL_WRITE,
  CAP_CROWD, TYPE_START, TYPE_END, TAP_PITCH, RACE_START, CAP_VOTES, TICK3, TICK2, TICK1,
  RACE_END, ROUND_CLOSE, BEAM_START, STEER_LAND, PIVOT, CAP_ZERO, SPEND_PULSE,
  END_IN, END_LOCKUP, END_GITHUB, END_BOAT,
} = B;

const PITCH = "Add neon laser powerups & synthwave audio";
const OUT = END_IN - 10;
const S = 2.15; // app px → reel px
const W = 465; // app-px width of both cards (1000 reel px)

// Purpose-built 9:16 captions: top of frame, clear of the platform UI at the bottom.
const CAPS: Cap[] = [
  { from: HOOK - 8, to: CAP_CROWD - 4, text: "*Twitch Plays* Coding Agent." },
  { from: CAP_CROWD, to: CAP_VOTES - 4, text: "The crowd *pitches a steer…*" },
  { from: CAP_VOTES, to: ROUND_CLOSE + 4, text: "…and *votes it to #1.*" },
  { from: ROUND_CLOSE + 8, to: CAP_ZERO - 4, text: "*POST /steer* fires mid-turn." },
  { from: CAP_ZERO, to: OUT, text: "*$0 extra compute.* Zero secrets leaked.", accent: C.emerald300 },
];

const votesAt = (f: number): number[] => {
  const a = Math.round(interpolate(f, [CARD_BOTTOM_IN, RACE_END], [18, 64], CLAMP));
  const b = Math.round(interpolate(f, [CARD_BOTTOM_IN, RACE_END], [9, 37], CLAMP));
  const c =
    f < TAP_PITCH + 4
      ? -1
      : f < RACE_START + 8
        ? Math.round(interpolate(f, [TAP_PITCH + 4, RACE_START + 8], [1, 12], CLAMP))
        : Math.round(interpolate(f, [RACE_START + 8, RACE_END], [12, 143], { ...CLAMP, easing: EASE_IO }));
  return [a, b, c];
};

const Live: React.FC = () => {
  const f = useCurrentFrame();
  const { ref, rects } = useMeasured(["row-c", "activeTurn"]);
  const v = votesAt(f);
  const items: QItem[] = [
    { id: "a", text: "Add a 2-player keyboard mode", handle: "viewer_58", votes: v[0]!, rank: smoothRank(f, votesAt, 0), show: sp(f, CARD_BOTTOM_IN + 8) },
    { id: "b", text: "Make the paddle resize on combos", handle: "viewer_45", votes: v[1]!, rank: smoothRank(f, votesAt, 1), show: sp(f, CARD_BOTTOM_IN + 12) },
    { id: "c", text: PITCH, handle: "dev_890", votes: Math.max(1, v[2]!), rank: smoothRank(f, votesAt, 2), show: sp(f, TAP_PITCH + 4) },
  ];
  const secs = Math.max(0, Math.ceil((ROUND_CLOSE - f) / 30));
  const tick = Math.max(pulse(f, TICK3, 3, 12), pulse(f, TICK2, 3, 12), pulse(f, TICK1, 3, 12), pulse(f, ROUND_CLOSE, 3, 18));
  const hot = ramp(f, TICK3, 80) * fadeOut(f, STEER_LAND, 14);
  const typing = f >= TYPE_START - 8 && f < TAP_PITCH + 3;
  const land = pulse(f, STEER_LAND, 3, 26);
  const spend = pulse(f, SPEND_PULSE, 8, 34);
  const rowC = rects["row-c"];
  const turn = rects["activeTurn"];
  const watching = countTo(f, 380, 412, 0, RACE_END);
  const scroll = interpolate(
    f,
    [TOOL_READ - 6, TOOL_WRITE + 12, STEER_LAND - 6, STEER_LAND + 8, PIVOT, PIVOT + 14],
    [0, 48, 48, 137, 137, 246],
    { ...CLAMP, easing: EASE_IO }
  );
  const nEvents = [EV_PROMPT, EV_AGENT, STEER_LAND, PIVOT].filter((t) => f >= t).length;

  return (
    <AbsoluteFill ref={ref}>
      {/* Brand row */}
      <div style={{ position: "absolute", left: 40, right: 40, top: 64, display: "flex", alignItems: "center", justifyContent: "space-between", ...enter(f, -6, { y: -8 }) }}>
        <Wordmark size={50} />
        <div style={{ display: "flex", gap: 14 }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 9,
              borderRadius: 999,
              background: al(C.amber, 0.15),
              border: `2px solid ${al(C.amber, 0.4)}`,
              padding: "6px 18px",
              fontSize: 27,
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
              gap: 9,
              borderRadius: 999,
              border: `2px solid ${C.s700}`,
              background: C.s900,
              padding: "6px 18px",
              fontSize: 27,
              fontWeight: 600,
              color: C.s200,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <Users size={28} color={C.amber400} />
            {fmt(watching)}
          </span>
        </div>
      </div>

      {/* TOP CARD — live Claude Code agent turn + $0 Spend Mode */}
      <Scaled x={40} y={388} s={S} w={W}>
        <div style={enter(f, CARD_TOP_IN, { y: 16 })}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: 30, marginBottom: 8 }}>
            <span style={{ fontFamily: MONO, fontSize: 12, fontWeight: 700, letterSpacing: "0.12em", color: C.s300 }}>
              LIVE CLAUDE CODE TURN
            </span>
            <SpendPill glow={spend} />
          </div>
          <AgentFeed label="Live Agent Feed" right={<>{nEvents} events • secrets scrubbed</>} h={247} scroll={scroll} glow={land} rightGlow={spend}>
            <PromptCard at={EV_PROMPT} ts="2:14:07 PM">
              Build a sleek HTML5 Canvas Pong game with powerups, neon trails, and a scoreboard.
            </PromptCard>
            <AgentCard
              at={EV_AGENT}
              pt="activeTurn"
              ts="2:14:08 PM"
              streaming={fadeOut(f, PIVOT, 8)}
              tools={
                <>
                  <ToolChip at={TOOL_READ} name="Read" />
                  <ToolChip at={TOOL_WRITE} name="Write" />
                </>
              }
            >
              <Typed text="Building Pong: canvas loop, paddles, ball physics." start={EV_AGENT + 4} end={TOOL_READ - 4} caretUntil={TOOL_READ + 4} />
            </AgentCard>
            <SteerCard at={STEER_LAND} ts="2:14:31 PM" glow={land}>
              [Backseat Crowd • Round #1 • 143 votes by @dev_890]: {PITCH}
            </SteerCard>
            <AgentCard at={PIVOT} ts="2:14:32 PM" tools={<ToolChip at={PIVOT + 20} name="Write" />}>
              <Typed text="Pivoting mid-turn: neon laser powerups + synthwave audio." start={PIVOT + 3} end={PIVOT + 22} caretUntil={OUT} />
            </AgentCard>
          </AgentFeed>
        </div>
      </Scaled>

      {/* BOTTOM CARD — live crowd voting war */}
      <Scaled x={40} y={1024} s={S} w={W}>
        <div style={enter(f, CARD_BOTTOM_IN, { y: 16 })}>
          <VotingCard
            timerText={`${secs}s`}
            timerHot={hot}
            timerPulse={tick}
            draft={typing ? <Typed text={PITCH} start={TYPE_START} end={TYPE_END} caretUntil={TAP_PITCH + 3} reserve={false} /> : undefined}
            pitchReady={ramp(f, TYPE_START + 4, 8) * fadeOut(f, TAP_PITCH + 2, 8)}
            pitchPress={pressAmt(f, TAP_PITCH)}
            items={items}
            rowH={52}
            ideas={false}
            glow={ramp(f, RACE_END - 20, 20) * fadeOut(f, STEER_LAND + 12, 16)}
            locked={ramp(f, ROUND_CLOSE, 8)}
          />
        </div>
      </Scaled>

      {/* Footer — sits in the platform-UI zone, so it is never load-bearing */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 1722,
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          gap: 14,
          fontFamily: MONO,
          fontSize: 27,
          color: C.s400,
          ...enter(f, CARD_BOTTOM_IN + 14, { y: 10 }),
        }}
      >
        <Github size={30} color={C.s400} />
        github.com/Kairos313/boat-oauth-suite
      </div>

      {/* Vertical POST /steer beam, firing UP into the agent card */}
      <SteerArc
        a={rowC ? { x: rowC.cx - 120, y: rowC.y + 6 } : undefined}
        b={turn ? { x: turn.cx, y: turn.y + turn.h - 30 } : undefined}
        start={BEAM_START}
        end={STEER_LAND}
        bend={0.1}
        width={10}
        label="POST /steer"
        labelSize={46}
        labelAt={0.42}
        hold={20}
      />

      <Pointer
        touch
        size={76}
        steps={[{ at: TAP_PITCH, target: "pitch", travel: 16, settle: 7 }]}
        from={{ x: 820, y: 1560 }}
        enterAt={TAP_PITCH - 28}
        exitAt={TAP_PITCH + 12}
      />
    </AbsoluteFill>
  );
};

export const VerticalReel: React.FC = () => {
  const f = useCurrentFrame();
  const amber = pulse(f, STEER_LAND, 3, 32);
  const emerald = pulse(f, SPEND_PULSE, 8, 40) * 0.6;
  return (
    <Stage tint={emerald > amber ? C.emerald : C.amber} tintAmt={Math.max(amber, emerald)}>
      <Scene from={0} to={OUT} fadeIn={1} push={0.015}>
        <Live />
      </Scene>
      <Scene from={END_IN} to={B.duration}>
        <EndLockup
          vertical
          boatButton
          at={{ lockup: END_LOCKUP, tagline: END_LOCKUP + 8, pills: END_LOCKUP + 14, url: END_GITHUB, boat: END_BOAT }}
        />
      </Scene>
      <Captions caps={CAPS} top y={150} size={66} maxWidth={980} plate={false} />
    </Stage>
  );
};
