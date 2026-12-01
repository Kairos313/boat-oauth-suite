import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Anchor, ShieldCheck } from "lucide-react";
import { V1 as B } from "../beats";
import { al, C, MONO } from "../theme";
import {
  type Cap,
  Captions,
  CLAMP,
  countTo,
  EASE_IO,
  EASE_OUT,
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
  SteerArc,
  Typed,
  useCamera,
  useMeasured,
} from "../anim";
import {
  AgentCard,
  AgentFeed,
  AppHeaderBar,
  BigPill,
  BoatBadge,
  ConsentDialog,
  PromptCard,
  type QItem,
  RoomBar,
  SpectatorHeader,
  SteerCard,
  ToolChip,
  VotingCard,
  Win,
} from "../product";
import { EndLockup, HOST_WIN, HostStudioPage, Scaled, Scene } from "../shared";

// ── Beat sheet (frames @ 30fps) — all numbers come from src/beats.ts ────────
const {
  OPEN_LINE1, OPEN_LINE2, OPEN_TAG, OPEN_OUT,
  A1_IN, A1_SCOPE_FIRST, A1_SCOPE_STAGGER, A1_STRIKE_FIRST, A1_STRIKE_STAGGER, A1_PILL, A1_CLICK_ALLOW, A1_GRANTED, A1_OUT,
  A2_IN, A2_CLICK_GOLIVE, A2_LIVE, A2_EV_PROMPT, A2_COUNT_START, A2_EV_AGENT1, A2_TOOL_READ, A2_EV_AGENT2, A2_TOOL_WRITE, A2_TOOL_BASH, A2_COUNT_END, A2_OUT,
  A3_IN, A3_TYPE_START, A3_TYPE_END, A3_CLICK_PITCH, A3_RACE_START, A3_TICK3, A3_TICK2, A3_TICK1, A3_RACE_END, A3_ROUND_CLOSE, A3_CLICK_DISPATCH, A3_ARC_START, A3_STEER_LAND, A3_PIVOT, A3_OUT,
  A4_IN, A4_RAW, A4_FLAG, A4_SHIELD_HIT, A4_CLEAN, A4_SCRUBBED, A4_OUT,
  F_IN, F_LOCKUP, F_TAGLINE, F_PILLS, F_URL, F_BOAT,
} = B;

const PITCH = "Add neon laser powerups & synthwave audio";

const CAPS: Cap[] = [
  { from: A1_IN + 8, to: A1_STRIKE_FIRST - 6, text: "Sign in with Boat. *OAuth 2 + PKCE.*", accent: C.sky300 },
  { from: A1_STRIKE_FIRST - 2, to: A1_OUT, text: "*5 least-privilege scopes.* $0 extra compute.", accent: C.emerald300 },
  { from: A2_IN + 8, to: A2_LIVE - 2, text: "Pick a sandbox. Hit *Go Live.*" },
  { from: A2_LIVE + 4, to: A2_OUT, text: "*412 watching* one live Claude Code agent." },
  { from: A3_IN + 6, to: A3_CLICK_PITCH + 4, text: "A spectator pitches a steer…" },
  { from: A3_CLICK_PITCH + 8, to: A3_CLICK_DISPATCH - 6, text: "…and the crowd *votes it to #1.*" },
  { from: A3_CLICK_DISPATCH - 2, to: A3_OUT, text: "*POST /steer* lands mid-turn. Claude pivots." },
  { from: A4_IN + 6, to: A4_SHIELD_HIT + 6, text: "Sandbox IDs, tool inputs, keys: *blocked.*", accent: C.rose300 },
  { from: A4_SHIELD_HIT + 10, to: A4_OUT, text: "Spectators get an allowlist. *Zero leaks.*", accent: C.emerald300 },
];

// ── Cold open ───────────────────────────────────────────────────────────────
const ColdOpen: React.FC = () => {
  const f = useCurrentFrame();
  const n = countTo(f, 1, 1000, OPEN_LINE1 + 6, OPEN_LINE1 + 34, EASE_OUT);
  const tag = enter(f, OPEN_TAG, { y: 12 });
  return (
    <AbsoluteFill>
      {/* The product is already on stage behind the type. */}
      <div style={{ position: "absolute", inset: 0, opacity: 0.11 * ramp(f, 0, 18), transform: `scale(${1.03 + (0.04 * f) / 90})` }}>
        <Scaled x={HOST_WIN.x} y={HOST_WIN.y} s={HOST_WIN.s}>
          <HostStudioPage
            inAt={-60}
            live={1}
            bar={{ watching: "412", timerText: "12s left" }}
            queue={[
              { id: "a", text: "Add a 2-player local keyboard mode", handle: "viewer_58", votes: 64, rank: 0, show: 1 },
              { id: "b", text: "Make the paddle resize with combo streaks", handle: "viewer_45", votes: 37, rank: 1, show: 1 },
            ]}
            feedRight="4 events"
            feed={
              <>
                <PromptCard at={-60} ts="2:14:07 PM">
                  Build a sleek HTML5 Canvas Pong game with powerups, neon trails, and a scoreboard.
                </PromptCard>
                <AgentCard at={-60} ts="2:14:08 PM" tools={<ToolChip at={-60} name="Read" />}>
                  Scanning the workspace and planning the Pong build: canvas loop, paddles, ball physics.
                </AgentCard>
              </>
            }
          />
        </Scaled>
      </div>
      <AbsoluteFill style={{ background: "radial-gradient(900px 520px at 50% 50%, rgba(7,10,18,0.82), rgba(7,10,18,0.3) 75%)" }} />
      <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 14 }}>
        <MaskedLine
          at={OPEN_LINE1}
          size={120}
          outAt={OPEN_OUT}
          words={[
            "What",
            "if",
            <span key="n" style={{ position: "relative", display: "inline-block", color: C.amber400, fontVariantNumeric: "tabular-nums" }}>
              <span style={{ opacity: 0 }}>1,000</span>
              <span style={{ position: "absolute", right: 0, top: 0 }}>{fmt(n)}</span>
            </span>,
            "people",
          ]}
        />
        <MaskedLine at={OPEN_LINE2} size={120} outAt={OPEN_OUT + 2} words={["drove", "one", "coding", "agent?"]} />
        <div
          style={{
            marginTop: 40,
            display: "flex",
            alignItems: "center",
            gap: 18,
            fontSize: 38,
            fontWeight: 700,
            ...tag,
            opacity: (tag.opacity as number) * fadeOut(f, OPEN_OUT, 8),
          }}
        >
          <span style={{ width: 16, height: 16, borderRadius: 8, background: C.amber400, boxShadow: `0 0 18px ${al(C.amber, 0.8)}` }} />
          <span style={{ color: C.white }}>Backseat</span>
          <span style={{ color: C.s600 }}>·</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 10, color: C.sky300, fontWeight: 600 }}>
            <Anchor size={34} /> Sign in with Boat
          </span>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

// ── Act 1 — OAuth PKCE & $0 spend ───────────────────────────────────────────
const SPEND_SCOPES = ["sandbox.create", "sandbox.resume", "sandbox.fork"];

const Act1: React.FC = () => {
  const f = useCurrentFrame();
  const scopeAt = (i: number) => A1_SCOPE_FIRST + i * A1_SCOPE_STAGGER;
  const granted = ramp(f, A1_GRANTED, 10);
  const nScopes = [0, 1, 2, 3, 4].filter((i) => f >= scopeAt(i) + 4).length;
  return (
    <AbsoluteFill>
      <Scaled x={130} y={66} s={1.5}>
        <div style={enter(f, A1_IN + 2, { y: 16 })}>
          <ConsentDialog
            scopeAt={scopeAt}
            allowPress={pressAmt(f, A1_CLICK_ALLOW)}
            allowGlow={ramp(f, A1_PILL + 14, 12) * fadeOut(f, A1_CLICK_ALLOW, 8)}
            granted={granted}
          />
        </div>
      </Scaled>

      <div style={{ position: "absolute", left: 1060, top: 132, width: 800 }}>
        <div style={enter(f, A1_IN + 8)}>
          <BoatBadge fs={25} text="Sign in with Boat · OAuth 2 + PKCE" />
        </div>
        <div style={{ fontSize: 96, fontWeight: 800, letterSpacing: -3.4, lineHeight: 1.03, marginTop: 34, color: C.white }}>
          <div style={enter(f, A1_IN + 12)}>
            <span style={{ color: C.amber400, fontVariantNumeric: "tabular-nums" }}>{nScopes}</span> scopes.
          </div>
          <div style={enter(f, A1_STRIKE_FIRST - 8)}>Zero can spend.</div>
        </div>
        <div style={{ marginTop: 40 }}>
          <div
            style={{
              fontFamily: MONO,
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: "0.14em",
              color: C.s400,
              marginBottom: 14,
              ...enter(f, A1_STRIKE_FIRST - 12, { y: 8 }),
            }}
          >
            NEVER REQUESTED
          </div>
          {SPEND_SCOPES.map((s, i) => {
            const at = A1_STRIKE_FIRST + i * A1_STRIKE_STAGGER;
            const k = ramp(f, at, 10, EASE_IO);
            const e = enter(f, A1_STRIKE_FIRST - 10 + i * 3, { y: 10 });
            return (
              <div
                key={s}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  height: 50,
                  ...e,
                  opacity: (e.opacity as number) * (1 - 0.32 * k),
                }}
              >
                <span style={{ position: "relative", fontFamily: MONO, fontSize: 31, fontWeight: 500, color: C.s200 }}>
                  {s}
                  <span
                    style={{
                      position: "absolute",
                      left: -6,
                      top: "52%",
                      height: 3,
                      width: `calc(${k * 100}% + ${12 * k}px)`,
                      background: C.amber400,
                      borderRadius: 2,
                    }}
                  />
                </span>
                <span
                  style={{
                    fontSize: 18,
                    fontWeight: 600,
                    padding: "3px 12px",
                    borderRadius: 999,
                    background: al(C.amber, 0.16),
                    color: C.amber400,
                    border: `1.5px solid ${al(C.amber, 0.35)}`,
                  }}
                >
                  may spend credits
                </span>
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: 40, ...enter(f, A1_PILL) }}>
          <BigPill color={C.emerald} fs={30} icon={<ShieldCheck size={36} />} glow={pulse(f, A1_PILL + 2, 6, 26)} solid>
            0 spending scopes · $0 Extra Compute
          </BigPill>
        </div>
      </div>

      <Pointer
        steps={[{ at: A1_CLICK_ALLOW, target: "allow", travel: 22, settle: 9 }]}
        from={{ x: 1180, y: 1000 }}
        enterAt={A1_CLICK_ALLOW - 34}
        exitAt={A1_OUT - 8}
      />
    </AbsoluteFill>
  );
};

// ── Act 2 — Host Studio goes live ───────────────────────────────────────────
const Act2: React.FC = () => {
  const f = useCurrentFrame();
  const live = ramp(f, A2_LIVE, 12);
  const watching = countTo(f, 1, 412, A2_COUNT_START, A2_COUNT_END, EASE_IO);
  const nEvents = [A2_EV_PROMPT, A2_EV_AGENT1, A2_EV_AGENT2].filter((t) => f >= t).length;
  const secs = Math.max(0, 20 - Math.floor(Math.max(0, f - A2_LIVE) / 30));
  const cam = useCamera([
    { f: A2_IN, cx: 960, cy: 540, s: 1 },
    { f: A2_LIVE - 6, cx: 960, cy: 540, s: 1 },
    { f: A2_LIVE + 40, cx: 1176, cy: 596, s: 1.22 },
    { f: A2_OUT, cx: 1182, cy: 610, s: 1.26 },
  ]);
  return (
    <AbsoluteFill>
      <div style={cam}>
        <div style={{ width: 1920, height: 1080 }}>
          <Scaled x={HOST_WIN.x} y={HOST_WIN.y} s={HOST_WIN.s}>
            <div style={enter(f, A2_IN, { y: 16 })}>
              <HostStudioPage
                inAt={A2_IN}
                goLivePress={pressAmt(f, A2_CLICK_GOLIVE)}
                goLiveGlow={ramp(f, A2_IN + 24, 14) * fadeOut(f, A2_CLICK_GOLIVE, 8) * 0.8}
                creating={ramp(f, A2_CLICK_GOLIVE + 1, 5) * fadeOut(f, A2_LIVE + 2, 8)}
                live={live}
                bar={{
                  livePop: pulse(f, A2_LIVE + 4, 5, 18),
                  watching: fmt(watching),
                  watchGlow: ramp(f, A2_COUNT_START, 10) * fadeOut(f, A2_COUNT_END + 4, 12),
                  timerText: `${secs}s left`,
                }}
                queue={[]}
                feedRight={`${nEvents} events`}
                feedScroll={128 * ramp(f, A2_EV_AGENT2 - 4, 16, EASE_IO)}
                feed={
                  <>
                    <PromptCard at={A2_EV_PROMPT} ts="2:14:07 PM">
                      Build a sleek HTML5 Canvas Pong game with powerups, neon trails, and a scoreboard.
                    </PromptCard>
                    <AgentCard
                      at={A2_EV_AGENT1}
                      ts="2:14:08 PM"
                      streaming={fadeOut(f, A2_EV_AGENT2, 8)}
                      tools={<ToolChip at={A2_TOOL_READ} name="Read" input='{"file_path":"src/index.html"}' />}
                    >
                      <Typed
                        text="Scanning the workspace and planning the Pong build: canvas loop, paddles, ball physics."
                        start={A2_EV_AGENT1 + 4}
                        end={A2_TOOL_READ - 4}
                        caretUntil={A2_TOOL_READ + 4}
                      />
                    </AgentCard>
                    <AgentCard
                      at={A2_EV_AGENT2}
                      ts="2:14:10 PM"
                      tools={
                        <>
                          <ToolChip at={A2_TOOL_WRITE} name="Write" input='{"file_path":"src/pong.ts"}' />
                          <ToolChip at={A2_TOOL_BASH} name="Bash" input='{"command":"npm test"}' />
                        </>
                      }
                    >
                      <Typed
                        text="Implementing `src/pong.ts` with powerups and neon trails, then running the test suite."
                        start={A2_EV_AGENT2 + 4}
                        end={A2_TOOL_WRITE - 4}
                        caretUntil={A2_TOOL_WRITE + 4}
                      />
                    </AgentCard>
                  </>
                }
              />
            </div>
          </Scaled>
        </div>
      </div>
      <Pointer
        steps={[{ at: A2_CLICK_GOLIVE, target: "goLive", travel: 26, settle: 9 }]}
        from={{ x: 1040, y: 760 }}
        enterAt={A2_CLICK_GOLIVE - 40}
        exitAt={A2_LIVE + 6}
      />
    </AbsoluteFill>
  );
};

// ── Act 3 — split-screen crowd steer hijack ─────────────────────────────────
const votesAt = (f: number): number[] => {
  const a = Math.round(interpolate(f, [A3_IN, A3_RACE_END], [18, 64], CLAMP));
  const b = Math.round(interpolate(f, [A3_IN, A3_RACE_END], [9, 37], CLAMP));
  const c =
    f < A3_CLICK_PITCH + 4
      ? -1
      : f < A3_RACE_START + 8
        ? Math.round(interpolate(f, [A3_CLICK_PITCH + 4, A3_RACE_START + 8], [1, 12], CLAMP))
        : Math.round(interpolate(f, [A3_RACE_START + 8, A3_RACE_END], [12, 143], { ...CLAMP, easing: EASE_IO }));
  return [a, b, c];
};

const Act3: React.FC = () => {
  const f = useCurrentFrame();
  const { ref, rects } = useMeasured(["row-c", "activeTurn"]);
  const v = votesAt(f);
  const items: QItem[] = [
    { id: "a", text: "Add a 2-player local keyboard mode", handle: "viewer_58", votes: v[0]!, rank: smoothRank(f, votesAt, 0), show: 1 },
    { id: "b", text: "Make the paddle resize with combo streaks", handle: "viewer_45", votes: v[1]!, rank: smoothRank(f, votesAt, 1), show: 1 },
    { id: "c", text: PITCH, handle: "dev_890", votes: Math.max(1, v[2]!), rank: smoothRank(f, votesAt, 2), show: sp(f, A3_CLICK_PITCH + 4) },
  ];
  const secs = Math.max(0, Math.ceil((A3_ROUND_CLOSE - f) / 30));
  const closed = f >= A3_ROUND_CLOSE;
  const tickPulse = Math.max(
    pulse(f, A3_TICK3, 3, 12),
    pulse(f, A3_TICK2, 3, 12),
    pulse(f, A3_TICK1, 3, 12),
    pulse(f, A3_ROUND_CLOSE, 3, 16)
  );
  const hot = ramp(f, A3_TICK3, 70) * fadeOut(f, A3_ROUND_CLOSE + 2, 12);
  const typing = f >= A3_TYPE_START - 8 && f < A3_CLICK_PITCH + 3;
  const nEvents = 4 + (f >= A3_STEER_LAND ? 1 : 0) + (f >= A3_PIVOT ? 1 : 0);
  const rowC = rects["row-c"];
  const turn = rects["activeTurn"];
  const land = pulse(f, A3_STEER_LAND, 3, 24);

  return (
    <AbsoluteFill ref={ref}>
      {/* Host Studio — left */}
      <Scaled x={36} y={40} s={1.5}>
        <div style={enter(f, A3_IN + 2, { x: -16, y: 0 })}>
          <Win w={604} h={590} url="localhost:3001" label="Host Studio" glow={C.amber} glowAmt={land}>
            <AppHeaderBar short live={1} />
            <div style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
              <RoomBar
                compact
                watching="412"
                timerText={closed ? "Awaiting approval" : `${secs}s left`}
                press={{ dispatch: pressAmt(f, A3_CLICK_DISPATCH) }}
                glow={{ dispatch: ramp(f, A3_ROUND_CLOSE + 2, 10) * fadeOut(f, A3_CLICK_DISPATCH + 4, 10) }}
              />
              <AgentFeed
                host
                right={`${nEvents} events`}
                h={320}
                scroll={116 * ramp(f, A3_PIVOT - 2, 16, EASE_IO)}
                glow={land}
              >
                <AgentCard
                  at={-100}
                  pt="activeTurn"
                  ts="2:14:26 PM"
                  streaming={fadeOut(f, A3_PIVOT, 8)}
                  tools={<ToolChip at={-100} name="Bash" input='{"command":"npm test"}' />}
                >
                  Tuning ball physics and paddle collisions, re-running tests.
                </AgentCard>
                <SteerCard at={A3_STEER_LAND} ts="2:14:31 PM" glow={land}>
                  [Backseat Crowd • Round #1 • 143 votes by @dev_890]: {PITCH}
                </SteerCard>
                <AgentCard
                  at={A3_PIVOT}
                  ts="2:14:32 PM"
                  tools={<ToolChip at={A3_PIVOT + 20} name="Write" input='{"file_path":"src/powerups.ts"}' />}
                >
                  <Typed
                    text="Pivoting mid-turn: adding neon laser powerups and a synthwave track via the Web Audio API."
                    start={A3_PIVOT + 3}
                    end={A3_PIVOT + 22}
                    caretUntil={A3_OUT}
                  />
                </AgentCard>
              </AgentFeed>
            </div>
          </Win>
        </div>
      </Scaled>

      {/* Divider */}
      <div
        style={{
          position: "absolute",
          left: 959,
          top: 70,
          width: 2,
          height: 820 * ramp(f, A3_IN + 4, 16),
          background: `linear-gradient(180deg, transparent, ${mix(land, al(C.s600, 0.7), C.amber)}, transparent)`,
        }}
      />

      {/* Public Spectator View — right */}
      <Scaled x={978} y={40} s={1.5}>
        <div style={enter(f, A3_IN + 6, { x: 16, y: 0 })}>
          <Win w={604} h={590} url="localhost:3001/room/7rvfbhts" label="Public Spectator View" labelColor={C.sky300}>
            <SpectatorHeader short watching="412" />
            <div style={{ padding: 16 }}>
              <VotingCard
                timerText={closed ? "HOST REVIEW" : `${secs}s`}
                timerHot={hot}
                timerPulse={tickPulse}
                draft={typing ? <Typed text={PITCH} start={A3_TYPE_START} end={A3_TYPE_END} caretUntil={A3_CLICK_PITCH + 3} reserve={false} /> : undefined}
                pitchReady={ramp(f, A3_TYPE_START + 4, 8) * fadeOut(f, A3_CLICK_PITCH + 2, 8)}
                pitchPress={pressAmt(f, A3_CLICK_PITCH)}
                items={items}
                listH={190}
                glow={ramp(f, A3_RACE_END - 20, 20) * fadeOut(f, A3_OUT - 10, 10)}
                winner={{
                  show: sp(f, A3_ROUND_CLOSE + 2),
                  label: "Awaiting host approval…",
                  text: PITCH,
                }}
              />
            </div>
          </Win>
        </div>
      </Scaled>

      <SteerArc
        a={rowC ? { x: rowC.x + 16, y: rowC.cy } : undefined}
        b={turn ? { x: turn.cx + 60, y: turn.y + turn.h + 34 } : undefined}
        start={A3_ARC_START}
        end={A3_STEER_LAND}
        bend={0.2}
        width={6}
        label="POST /steer"
        labelSize={30}
        labelAt={0.42}
      />

      <Pointer
        steps={[{ at: A3_CLICK_PITCH, target: "pitch", travel: 18, settle: 8 }]}
        from={{ x: 1560, y: 760 }}
        enterAt={A3_CLICK_PITCH - 32}
        exitAt={A3_CLICK_PITCH + 12}
        label="@dev_890"
        color={C.amber300}
      />
      <Pointer
        steps={[{ at: A3_CLICK_DISPATCH, target: "dispatch", travel: 18, settle: 8 }]}
        from={{ x: 430, y: 700 }}
        enterAt={A3_CLICK_DISPATCH - 32}
        exitAt={A3_CLICK_DISPATCH + 14}
        label="Host"
        color={C.emerald300}
      />
    </AbsoluteFill>
  );
};

// ── Act 4 — zero-leak allowlist shield ──────────────────────────────────────
type RawLine = { t: React.ReactNode; bad?: number; tag?: string; scrub?: boolean };
const RAW: RawLine[] = [
  { t: "{" },
  { t: '  "id": "evt_7f3a21",' },
  { t: '  "type": "assistant",' },
  { t: '  "sandboxId": "bx_demo42a7",', bad: 0, tag: "sandbox ID" },
  { t: '  "data": {' },
  { t: '    "model": "claude-sonnet-5",' },
  { t: '    "content": "Deploying bx_demo42a7…",', bad: 1, tag: "scrubbed", scrub: true },
  { t: '    "tools": [{ "use": { "name": "Bash",' },
  { t: '      "input": { "command": "export', bad: 2, tag: "tool input" },
  { t: '        KEY=sk-ant-api03-secret…" } },', bad: 3, tag: "API key" },
  { t: '      "result": { "content": "…" } }]', bad: 4, tag: "tool output" },
  { t: "  }" },
  { t: "}" },
];

const Act4: React.FC = () => {
  const f = useCurrentFrame();
  const hit = pulse(f, A4_SHIELD_HIT, 3, 22);
  const armed = ramp(f, A4_SHIELD_HIT, 14);
  const cam = useCamera([
    { f: A4_IN, cx: 960, cy: 540, s: 1 },
    { f: A4_SCRUBBED - 8, cx: 960, cy: 540, s: 1 },
    { f: A4_SCRUBBED + 26, cx: 975, cy: 530, s: 1.045 },
  ]);
  const packL = interpolate(f, [A4_FLAG + 12, A4_SHIELD_HIT], [0, 1], { ...CLAMP, easing: EASE_IO });
  const packR = interpolate(f, [A4_SHIELD_HIT + 4, A4_CLEAN + 2], [0, 1], { ...CLAMP, easing: EASE_IO });
  return (
    <AbsoluteFill>
      <div style={{ position: "absolute", left: 70, top: 46, ...enter(f, A4_IN + 2, { y: 10 }) }}>
        <div style={{ fontFamily: MONO, fontSize: 22, fontWeight: 700, letterSpacing: "0.14em", color: C.emerald400 }}>
          ZERO-LEAK ALLOWLIST
        </div>
        <div style={{ fontSize: 58, fontWeight: 800, letterSpacing: -1.8, color: C.white, marginTop: 6 }}>
          Spectators get a projection. Never the raw event.
        </div>
      </div>
      <div style={cam}>
        <div style={{ position: "relative", width: 1920, height: 1080 }}>
          {/* Raw upstream event */}
          <div
            style={{
              position: "absolute",
              left: 70,
              top: 214,
              width: 716,
              borderRadius: 20,
              border: `1.5px solid ${mix(ramp(f, A4_FLAG, 14), C.s800, al(C.rose, 0.55))}`,
              background: C.card,
              overflow: "hidden",
              ...enter(f, A4_RAW, { x: -14, y: 0 }),
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "14px 22px",
                borderBottom: `1.5px solid ${C.s800}`,
                background: al(C.s900, 0.6),
              }}
            >
              <span style={{ fontSize: 22, fontWeight: 700, color: C.white }}>Raw upstream event</span>
              <span style={{ fontFamily: MONO, fontSize: 17, color: C.rose300 }}>host-only</span>
            </div>
            <div style={{ padding: "14px 0 16px", fontFamily: MONO, fontSize: 20.5 }}>
              {RAW.map((l, i) => {
                const flag = l.bad === undefined ? 0 : ramp(f, A4_FLAG + l.bad * 4, 8);
                const strike = l.bad === undefined || l.scrub ? 0 : ramp(f, A4_SHIELD_HIT + 2 + l.bad * 2, 10, EASE_IO);
                const tone = l.scrub ? C.amber : C.rose;
                const toneText = l.scrub ? C.amber300 : C.rose300;
                const e = enter(f, A4_RAW + 4 + i * 2, { y: 6, s: 1, fade: 6 });
                return (
                  <div
                    key={i}
                    style={{
                      position: "relative",
                      height: 35,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "0 22px",
                      background: al(tone, 0.16 * flag),
                      ...e,
                    }}
                  >
                    <span
                      style={{
                        position: "relative",
                        whiteSpace: "pre",
                        color: mix(flag, C.s300, l.scrub ? C.amber200 : C.rose200),
                        opacity: 1 - 0.5 * strike,
                      }}
                    >
                      {l.t}
                      <span
                        style={{
                          position: "absolute",
                          left: 0,
                          top: "50%",
                          height: 2,
                          width: `${strike * 100}%`,
                          background: C.rose300,
                        }}
                      />
                    </span>
                    {l.tag ? (
                      <span
                        style={{
                          fontFamily: MONO,
                          fontSize: 15,
                          fontWeight: 700,
                          color: toneText,
                          border: `1.5px solid ${al(tone, 0.5)}`,
                          background: al(tone, 0.14),
                          borderRadius: 999,
                          padding: "1px 10px",
                          opacity: flag,
                          transform: `translateX(${(1 - flag) * 10}px)`,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {l.tag}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Flow lines + packets */}
          <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
            <line x1={786} y1={462} x2={870} y2={462} stroke={al(C.rose, 0.5 * ramp(f, A4_FLAG, 10))} strokeWidth={3} strokeDasharray="4 8" />
            <line x1={1050} y1={462} x2={1134} y2={462} stroke={al(C.emerald, 0.6 * armed)} strokeWidth={3} strokeDasharray="4 8" />
            {packL > 0 && packL < 1 ? (
              <>
                <circle cx={786 + 84 * packL} cy={462} r={22} fill={al(C.rose, 0.22)} />
                <circle cx={786 + 84 * packL} cy={462} r={9} fill={C.rose300} />
              </>
            ) : null}
            {packR > 0 && packR < 1 ? (
              <>
                <circle cx={1050 + 84 * packR} cy={462} r={22} fill={al(C.emerald, 0.22)} />
                <circle cx={1050 + 84 * packR} cy={462} r={9} fill={C.emerald300} />
              </>
            ) : null}
          </svg>

          {/* Shield */}
          <div
            style={{
              position: "absolute",
              left: 860,
              top: 360,
              width: 200,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              ...enter(f, A4_RAW + 10),
            }}
          >
            <div style={{ position: "relative", width: 200, height: 200, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {[0, 1].map((i) => {
                const r = ramp(f, A4_SHIELD_HIT + i * 5, 24);
                const rad = 86 + r * 80;
                return (
                  <div
                    key={i}
                    style={{
                      position: "absolute",
                      left: 100 - rad,
                      top: 100 - rad,
                      width: rad * 2,
                      height: rad * 2,
                      boxSizing: "border-box",
                      borderRadius: "50%",
                      border: `3px solid ${al(C.emerald, 0.7 * (1 - r) * (f >= A4_SHIELD_HIT ? 1 : 0))}`,
                    }}
                  />
                );
              })}
              <div
                style={{
                  position: "absolute",
                  inset: 14,
                  borderRadius: "50%",
                  background: `radial-gradient(circle, ${al(C.emerald, 0.16 + 0.3 * hit + 0.1 * armed)}, transparent 70%)`,
                }}
              />
              <ShieldCheck
                size={150}
                strokeWidth={1.6}
                color={mix(armed, C.s400, C.emerald400)}
                style={{ transform: `scale(${1 + 0.1 * hit})` }}
              />
            </div>
            <div
              style={{
                marginTop: 4,
                fontFamily: MONO,
                fontSize: 21,
                fontWeight: 700,
                color: C.emerald300,
                background: al(C.emerald, 0.14),
                border: `1.5px solid ${al(C.emerald, 0.5)}`,
                borderRadius: 12,
                padding: "6px 12px",
                whiteSpace: "nowrap",
                boxShadow: `0 0 ${30 * hit}px ${al(C.emerald, 0.6 * hit)}`,
              }}
            >
              projectPublicEvent()
            </div>
          </div>

          {/* Spectator feed (the real component) */}
          <Scaled x={1134} y={300} s={1.44} w={500}>
            <div style={enter(f, A4_RAW + 6, { x: 14, y: 0 })}>
              <AgentFeed
                right={<>8 events • secrets scrubbed</>}
                rightGlow={ramp(f, A4_SCRUBBED, 12)}
                glow={pulse(f, A4_CLEAN, 4, 26) * 0.9 + 0.5 * ramp(f, A4_SCRUBBED, 14)}
                glowColor={C.emerald}
                h={214}
              >
                <AgentCard
                  at={A4_CLEAN}
                  ts="2:14:40 PM"
                  tools={<ToolChip at={A4_CLEAN + 10} name="Bash" />}
                >
                  Deploying <span style={{ fontFamily: MONO, color: C.emerald300 }}>[sandbox-redacted]</span>…
                </AgentCard>
              </AgentFeed>
            </div>
          </Scaled>

          <div style={{ position: "absolute", left: 1134, top: 676, width: 716, display: "flex", gap: 12 }}>
            {["0 sandbox IDs", "0 tool inputs", "0 API keys"].map((t, i) => (
              <div key={t} style={enter(f, A4_SCRUBBED + 2 + i * 4)}>
                <BigPill color={C.emerald} fs={24} solid>
                  {t}
                </BigPill>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

// ── Composition ─────────────────────────────────────────────────────────────
export const Flagship: React.FC = () => {
  const f = useCurrentFrame();
  const emeraldAmt = Math.max(
    pulse(f, A1_GRANTED, 4, 26) * 0.6,
    ramp(f, A4_SHIELD_HIT, 14) * fadeOut(f, A4_OUT, 10) * 0.55
  );
  const amberAmt = Math.max(pulse(f, A3_STEER_LAND, 3, 30) * 0.9, pulse(f, A2_LIVE, 4, 26) * 0.4);
  return (
    <Stage tint={emeraldAmt > amberAmt ? C.emerald : C.amber} tintAmt={Math.max(emeraldAmt, amberAmt)}>
      <Scene from={0} to={OPEN_OUT + 4} fadeIn={1} push={0}>
        <ColdOpen />
      </Scene>
      <Scene from={A1_IN} to={A1_OUT}>
        <Act1 />
      </Scene>
      <Scene from={A2_IN} to={A2_OUT}>
        <Act2 />
      </Scene>
      <Scene from={A3_IN} to={A3_OUT}>
        <Act3 />
      </Scene>
      <Scene from={A4_IN} to={A4_OUT}>
        <Act4 />
      </Scene>
      <Scene from={F_IN} to={B.duration} fadeIn={10}>
        <EndLockup at={{ lockup: F_LOCKUP, tagline: F_TAGLINE, pills: F_PILLS, url: F_URL, boat: F_BOAT }} />
      </Scene>
      <Captions caps={CAPS} />
    </Stage>
  );
};
