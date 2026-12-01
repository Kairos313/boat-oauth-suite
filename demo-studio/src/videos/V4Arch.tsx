import React from "react";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { Globe, KeyRound, Lock, Radio, ShieldCheck, Users } from "lucide-react";
import { V4 as B } from "../beats";
import { al, C, MONO, SANS } from "../theme";
import {
  type Cap,
  Captions,
  CLAMP,
  countTo,
  EASE_IO,
  EASE_OUT,
  enter,
  fadeOut,
  mix,
  pulse,
  ramp,
  sp,
  Stage,
} from "../anim";
import { SteerHistory } from "../product";
import { EndLockup, Scaled, Scene } from "../shared";

// ── Beat sheet (frames @ 30fps) — all numbers come from src/beats.ts ────────
const {
  TITLE, NODE_FIRST, NODE_STAGGER, PACKET_RUN, FANOUT_START, FANOUT_END, A_OUT,
  B_IN, RAW_LINE_FIRST, RAW_LINE_STAGGER, SCAN_START, SCAN_END, GATE_HIT, CLEAN_LINE_FIRST, CLEAN_LINE_STAGGER, B_STATS, B_OUT,
  C_IN, STEER_REQ, STEER_409, FALLBACK_REQ, FALLBACK_200, BADGE_SCOPES, BADGE_TESTS, TESTS_DONE,
  END_IN, END_LOCKUP,
} = B;

const CAPS: Cap[] = [
  { from: NODE_FIRST + 6, to: PACKET_RUN - 6, text: "OAuth 2 + PKCE into an *AES-256-GCM token vault.*", accent: C.emerald300 },
  { from: PACKET_RUN, to: A_OUT, text: "*One* upstream stream. *200* spectator streams." },
  { from: B_IN + 8, to: GATE_HIT - 4, text: "Every public event passes *projectPublicEvent().*", accent: C.emerald300 },
  { from: GATE_HIT + 2, to: B_OUT, text: "IDs, tool inputs and keys *never leave the server.*", accent: C.emerald300 },
  { from: C_IN + 8, to: BADGE_SCOPES - 4, text: "Turn already ended? *409* falls back to *POST /prompt.*", accent: C.sky300 },
  { from: BADGE_SCOPES, to: END_IN - 8, text: "*0 spending scopes.* *69/69* tests passing.", accent: C.emerald300 },
];

const Panel: React.FC<{
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  tag?: string;
  color?: string;
  children?: React.ReactNode;
  style?: React.CSSProperties;
  glow?: number;
}> = ({ x, y, w, h, title, tag, color = C.sky, children, style, glow = 0 }) => (
  <div
    style={{
      position: "absolute",
      left: x,
      top: y,
      width: w,
      height: h,
      boxSizing: "border-box",
      borderRadius: 14,
      border: `1.5px solid ${mix(glow, al(C.s600, 0.7), color)}`,
      background: al("#0a0f1a", 0.92),
      boxShadow: `0 0 ${40 * glow}px ${al(color, 0.35 * glow)}`,
      overflow: "hidden",
      ...style,
    }}
  >
    <div
      style={{
        height: 46,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "0 18px",
        borderBottom: `1.5px solid ${al(C.s700, 0.7)}`,
        fontFamily: MONO,
        fontSize: 17,
        fontWeight: 700,
        letterSpacing: "0.08em",
      }}
    >
      <span style={{ color, whiteSpace: "nowrap" }}>{title}</span>
      {tag ? <span style={{ color: C.s400, fontWeight: 500, letterSpacing: 0, whiteSpace: "nowrap" }}>{tag}</span> : null}
    </div>
    {children}
  </div>
);

// ── Persistent telemetry chrome ─────────────────────────────────────────────
const Chrome: React.FC = () => {
  const f = useCurrentFrame();
  const sec = f < B_IN ? 0 : f < C_IN ? 1 : 2;
  const names = ["01 · REQUEST PATH", "02 · PUBLIC EVENT PROJECTION", "03 · STEER DISPATCH"];
  const starts = [0, B_IN, C_IN];
  const ends = [B_IN, C_IN, END_IN];
  const t = (f / 30).toFixed(1).padStart(4, "0");
  const o = fadeOut(f, END_IN - 8, 8);
  return (
    <div style={{ position: "absolute", inset: 0, opacity: o }}>
      <div style={{ position: "absolute", left: 60, top: 44, ...enter(f, TITLE, { y: -8 }) }}>
        <div style={{ fontFamily: MONO, fontSize: 19, fontWeight: 700, letterSpacing: "0.16em", color: C.amber400 }}>
          BACKSEAT // ARCHITECTURE TEARDOWN
        </div>
        <div style={{ position: "relative", height: 60, marginTop: 6 }}>
          {names.map((n, i) => (
            <div
              key={n}
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                whiteSpace: "nowrap",
                fontFamily: SANS,
                fontSize: 48,
                fontWeight: 800,
                letterSpacing: -1.4,
                color: C.white,
                opacity: Math.min(ramp(f, starts[i]! + (i === 0 ? TITLE + 3 : 2), 9), fadeOut(f, ends[i]! - 10, 8)),
                transform: `translateY(${(1 - ramp(f, starts[i]! + (i === 0 ? TITLE + 3 : 2), 12)) * 12}px)`,
              }}
            >
              {n}
            </div>
          ))}
        </div>
      </div>
      <div
        style={{
          position: "absolute",
          right: 60,
          top: 48,
          textAlign: "right",
          fontFamily: MONO,
          fontSize: 19,
          color: C.s400,
          lineHeight: 1.6,
          ...enter(f, TITLE + 6, { y: -8 }),
        }}
      >
        <div>
          <span style={{ color: C.sky300, fontWeight: 700 }}>@suite/boat-core</span> · apps/backseat
        </div>
        <div style={{ fontVariantNumeric: "tabular-nums" }}>
          T+{t}s · <span style={{ color: C.emerald300 }}>$0 spend mode</span>
        </div>
      </div>
      <div style={{ position: "absolute", left: 60, right: 60, top: 150, height: 4, display: "flex", gap: 10 }}>
        {[0, 1, 2].map((i) => {
          const p = interpolate(f, [starts[i]!, ends[i]!], [0, 1], CLAMP);
          return (
            <div key={i} style={{ flex: 1, background: al(C.s700, 0.6), borderRadius: 2, overflow: "hidden" }}>
              <div style={{ width: `${p * 100}%`, height: "100%", background: i === sec ? C.amber : C.s500 }} />
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ── Section A — node graph ──────────────────────────────────────────────────
const NODES = [
  { icon: Globe, color: C.sky, title: "Browser", a: "host session cookie", b: "spectator voter cookie" },
  { icon: KeyRound, color: C.amber, title: "OAuth 2 + PKCE (S256)", a: "iss + state verified", b: "Origin CSRF on writes" },
  { icon: Lock, color: C.emerald, title: "AES-256-GCM Token Vault", a: "tokens encrypted at rest", b: "single-flight refresh" },
  { icon: Radio, color: C.amber, title: "SandboxEventHub", a: "1× upstream NDJSON", b: "ETag hit: 304 Not Modified" },
  { icon: Users, color: C.sky, title: "Spectator SSE Fanout", a: "200× streams per room", b: "allowlisted events only" },
];
const NW = 340;
const NGAP = 35;
const NX = (i: number) => 60 + i * (NW + NGAP);
const NY = 214;
const NH = 216;

const SectionA: React.FC = () => {
  const f = useCurrentFrame();
  const fan = countTo(f, 1, 200, FANOUT_START, FANOUT_END, EASE_IO);
  const etag = countTo(f, 0, 37, FANOUT_START - 20, A_OUT, EASE_OUT);
  // One packet runs the whole pipeline, then they keep flowing.
  const run = interpolate(f, [PACKET_RUN, FANOUT_START + 10], [0, 4], { ...CLAMP, easing: EASE_IO });
  // The node row starts centred, then lifts to make room for the telemetry panels.
  const lift = 150 * (1 - ramp(f, PACKET_RUN - 30, 24, EASE_IO));
  return (
    <AbsoluteFill>
     <div style={{ position: "absolute", inset: 0, transform: `translateY(${lift}px)` }}>
      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
        {[0, 1, 2, 3].map((i) => {
          const at = NODE_FIRST + i * NODE_STAGGER + 16;
          const p = ramp(f, at, 14, EASE_IO);
          const x1 = NX(i) + NW;
          const x2 = NX(i + 1);
          const y = NY + NH / 2;
          const loop = f > FANOUT_START + 10 ? ((f - FANOUT_START + i * 7) % 26) / 26 : -1;
          return (
            <g key={i}>
              <line x1={x1} y1={y} x2={x1 + (x2 - x1) * p} y2={y} stroke={al(C.s400, 0.9)} strokeWidth={2.5} />
              <path d={`M ${x2 - 9} ${y - 7} L ${x2} ${y} L ${x2 - 9} ${y + 7}`} fill="none" stroke={al(C.s400, 0.9 * ramp(f, at + 10, 6))} strokeWidth={2.5} />
              {run > i && run < i + 1 ? (
                <>
                  <circle cx={x1 + (x2 - x1) * (run - i)} cy={y} r={15} fill={al(C.amber, 0.25)} />
                  <circle cx={x1 + (x2 - x1) * (run - i)} cy={y} r={6} fill={C.amber300} />
                </>
              ) : null}
              {loop >= 0 ? <circle cx={x1 + (x2 - x1) * loop} cy={y} r={4.5} fill={al(C.amber300, 0.9)} /> : null}
            </g>
          );
        })}
      </svg>

      {NODES.map((n, i) => {
        const at = NODE_FIRST + i * NODE_STAGGER;
        const Icon = n.icon;
        const hitS = Math.max(pulse(f, at + 2, 4, 20), pulse(f, PACKET_RUN + ((FANOUT_START + 10 - PACKET_RUN) * i) / 4, 3, 12) * 0.8);
        return (
          <div
            key={n.title}
            style={{
              position: "absolute",
              left: NX(i),
              top: NY,
              width: NW,
              height: NH,
              boxSizing: "border-box",
              borderRadius: 14,
              border: `1.5px solid ${mix(hitS, al(C.s600, 0.8), n.color)}`,
              background: al("#0a0f1a", 0.94),
              boxShadow: `0 0 ${36 * hitS}px ${al(n.color, 0.4 * hitS)}`,
              padding: "18px 20px",
              ...enter(f, at, { y: 14, s: 0.96 }),
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontFamily: MONO, fontSize: 17, fontWeight: 700, color: C.s500, letterSpacing: "0.1em" }}>NODE 0{i + 1}</span>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: al(n.color, 0.14),
                  border: `1.5px solid ${al(n.color, 0.5)}`,
                }}
              >
                <Icon size={24} color={n.color} />
              </div>
            </div>
            <div style={{ fontFamily: MONO, fontSize: 20, fontWeight: 700, color: C.white, marginTop: 14, whiteSpace: "nowrap", letterSpacing: -0.4 }}>
              {n.title}
            </div>
            <div style={{ height: 1.5, background: al(C.s700, 0.7), margin: "14px 0 12px" }} />
            {[n.a, n.b].map((line, k) => (
              <div
                key={line}
                style={{
                  fontFamily: MONO,
                  fontSize: 17,
                  color: C.s300,
                  lineHeight: 1.6,
                  whiteSpace: "nowrap",
                  opacity: ramp(f, at + 8 + k * 4, 8),
                  transform: `translateX(${(1 - ramp(f, at + 8 + k * 4, 10)) * -8}px)`,
                }}
              >
                <span style={{ color: n.color }}>›</span> {line}
              </div>
            ))}
          </div>
        );
      })}

     </div>

      {/* Telemetry row */}
      <Panel x={60} y={490} w={520} h={404} title="UPSTREAM" tag="GET /sandboxes/{id}/events/stream" color={C.emerald} style={enter(f, PACKET_RUN - 10)}>
        <div style={{ padding: "22px 24px" }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
            <span style={{ fontFamily: MONO, fontSize: 132, fontWeight: 700, color: C.emerald300, lineHeight: 1 }}>1×</span>
            <span style={{ fontFamily: MONO, fontSize: 22, color: C.s300, lineHeight: 1.4 }}>
              connection
              <br />
              per sandbox
            </span>
          </div>
          <div style={{ marginTop: 26, fontFamily: MONO, fontSize: 19, color: C.s400, lineHeight: 1.7 }}>
            <div>
              If-None-Match: <span style={{ color: C.emerald300 }}>304 Not Modified</span>
            </div>
            <div style={{ fontVariantNumeric: "tabular-nums" }}>
              polls skipped: <span style={{ color: C.white, fontWeight: 700 }}>{etag}</span>
            </div>
            <div>
              spend scopes used: <span style={{ color: C.emerald300, fontWeight: 700 }}>0</span>
            </div>
          </div>
        </div>
      </Panel>

      <Panel
        x={615}
        y={490}
        w={1245}
        h={404}
        title="SPECTATOR SSE FANOUT"
        tag="MAX_SPECTATORS_PER_ROOM = 200"
        color={C.sky}
        style={enter(f, PACKET_RUN - 4)}
        glow={pulse(f, FANOUT_END, 4, 26)}
      >
        <div style={{ display: "flex", gap: 40, padding: "22px 24px", alignItems: "center" }}>
          <div style={{ width: 330, flexShrink: 0 }}>
            <div style={{ fontFamily: MONO, fontSize: 132, fontWeight: 700, color: C.sky300, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
              {fan}×
            </div>
            <div style={{ fontFamily: MONO, fontSize: 22, color: C.s300, marginTop: 14, lineHeight: 1.4 }}>
              spectator streams
              <br />
              from one upstream
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(25, 20px)", gap: 12, flex: 1, justifyContent: "end" }}>
            {Array.from({ length: 200 }).map((_, i) => {
              const on = ramp(fan, i - 1, 2);
              return (
                <div
                  key={i}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 5,
                    background: mix(on, al(C.s700, 0.5), C.sky),
                    boxShadow: `0 0 ${10 * on * (fan - i < 12 ? 1 : 0)}px ${al(C.sky, 0.9)}`,
                  }}
                />
              );
            })}
          </div>
        </div>
      </Panel>
    </AbsoluteFill>
  );
};

// ── Section B — packet inspector ────────────────────────────────────────────
type Kind = "keep" | "drop" | "scrub" | "none";
const RAW: { t: string; k: Kind }[] = [
  { t: "{", k: "none" },
  { t: '  "id": "evt_7f3a21",', k: "keep" },
  { t: '  "type": "assistant",', k: "keep" },
  { t: '  "timestamp": 1767277471,', k: "keep" },
  { t: '  "sandboxId": "bx_demo42a7",', k: "drop" },
  { t: '  "data": {', k: "none" },
  { t: '    "model": "claude-sonnet-5",', k: "keep" },
  { t: '    "content": "Deploying bx_demo42a7…",', k: "scrub" },
  { t: '    "tools": [{', k: "none" },
  { t: '      "use": { "name": "Bash",', k: "keep" },
  { t: '        "input": { "command": "export', k: "drop" },
  { t: '          KEY=sk-ant-api03-secret…" } },', k: "drop" },
  { t: '      "result": { "content": "…" } }]', k: "drop" },
  { t: "  } }", k: "none" },
];
const CLEAN: { t: React.ReactNode; field?: number }[] = [
  { t: "{" },
  { t: '  "id": "evt_7f3a21",', field: 0 },
  { t: '  "type": "assistant",', field: 1 },
  { t: '  "timestamp": 1767277471,', field: 2 },
  { t: '  "data": {' },
  { t: '    "model": "claude-sonnet-5",', field: 3 },
  {
    t: (
      <>
        {'    "content": "Deploying '}
        <span style={{ color: C.amber300 }}>[sandbox-redacted]</span>
        {'…",'}
      </>
    ),
    field: 4,
  },
  { t: '    "tools": [{ "use": { "name": "Bash" } }]', field: 5 },
  { t: "  }" },
  { t: "}" },
];
const LH = 36;

const SectionB: React.FC = () => {
  const f = useCurrentFrame();
  const scan = interpolate(f, [SCAN_START, SCAN_END], [0, RAW.length], CLAMP);
  const gate = pulse(f, GATE_HIT, 3, 24);
  const armed = ramp(f, SCAN_START, 12);
  const stats = [
    { label: "fields in", n: 9, color: C.s200 },
    { label: "dropped", n: 3, color: C.rose300 },
    { label: "scrubbed", n: 1, color: C.amber300 },
    { label: "fields out", n: 6, color: C.emerald300 },
  ];
  return (
    <AbsoluteFill>
      <Panel x={60} y={186} w={830} h={578} title="RAW UPSTREAM EVENT" tag="host-only · NDJSON" color={C.rose300} style={enter(f, B_IN + 2, { x: -14, y: 0 })}>
        <div style={{ position: "relative", padding: "12px 0", fontFamily: MONO, fontSize: 21 }}>
          {RAW.map((l, i) => {
            const cls = ramp(scan, i + 0.3, 0.9);
            const bad = l.k === "drop" ? cls : 0;
            const good = l.k === "keep" ? cls : 0;
            const scr = l.k === "scrub" ? cls : 0;
            const tag = l.k === "drop" ? "DROP" : l.k === "scrub" ? "SCRUB" : l.k === "keep" ? "ALLOW" : "";
            const tagColor = l.k === "drop" ? C.rose300 : l.k === "scrub" ? C.amber300 : C.emerald300;
            return (
              <div
                key={i}
                style={{
                  position: "relative",
                  height: LH,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "0 18px 0 0",
                  background: mix(bad, mix(scr, "rgba(0,0,0,0)", al(C.amber, 0.12)), al(C.rose, 0.16)),
                  opacity: ramp(f, RAW_LINE_FIRST + i * RAW_LINE_STAGGER, 6),
                  transform: `translateY(${(1 - ramp(f, RAW_LINE_FIRST + i * RAW_LINE_STAGGER, 8)) * 6}px)`,
                }}
              >
                <div style={{ display: "flex", alignItems: "center" }}>
                  <span style={{ width: 4, height: LH, background: mix(good, mix(bad, mix(scr, "rgba(0,0,0,0)", C.amber), C.rose), C.emerald) }} />
                  <span style={{ width: 46, textAlign: "right", color: C.s600, fontSize: 16, marginRight: 14 }}>{String(i + 1).padStart(2, "0")}</span>
                  <span style={{ position: "relative", whiteSpace: "pre", color: mix(bad, C.s200, C.rose200), opacity: 1 - 0.45 * bad }}>
                    {l.t}
                    <span style={{ position: "absolute", left: 0, top: "52%", height: 2, width: `${bad * 100}%`, background: C.rose300 }} />
                  </span>
                </div>
                {tag ? (
                  <span
                    style={{
                      fontSize: 14,
                      fontWeight: 700,
                      letterSpacing: "0.08em",
                      color: tagColor,
                      border: `1.5px solid ${al(tagColor, 0.5)}`,
                      borderRadius: 6,
                      padding: "1px 8px",
                      opacity: cls,
                    }}
                  >
                    {tag}
                  </span>
                ) : null}
              </div>
            );
          })}
          {/* scan line */}
          <div
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 12 + scan * LH - 2,
              height: 3,
              background: C.emerald400,
              boxShadow: `0 0 18px ${al(C.emerald, 0.9)}`,
              opacity: Math.min(ramp(f, SCAN_START, 4), fadeOut(f, SCAN_END, 6)),
            }}
          />
        </div>
      </Panel>

      {/* Gate */}
      <div style={{ position: "absolute", left: 890, top: 186, width: 140, height: 578, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, ...enter(f, B_IN + 8) }}>
        <svg width={140} height={60}>
          <line x1={6} y1={30} x2={134} y2={30} stroke={al(C.emerald, 0.3 + 0.6 * armed)} strokeWidth={3} strokeDasharray="5 8" strokeDashoffset={-f * 1.6} />
        </svg>
        <div
          style={{
            width: 104,
            height: 104,
            borderRadius: 24,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: al(C.emerald, 0.12 + 0.25 * gate),
            border: `2px solid ${al(C.emerald, 0.5 + 0.5 * gate)}`,
            boxShadow: `0 0 ${50 * gate}px ${al(C.emerald, 0.7 * gate)}`,
            transform: `scale(${1 + 0.07 * gate})`,
          }}
        >
          <ShieldCheck size={66} color={C.emerald400} strokeWidth={1.8} />
        </div>
        <div style={{ fontFamily: MONO, fontSize: 15.5, fontWeight: 700, color: C.emerald300, textAlign: "center", lineHeight: 1.35 }}>
          project
          <br />
          PublicEvent()
        </div>
        <svg width={140} height={60}>
          <line x1={6} y1={30} x2={134} y2={30} stroke={al(C.emerald, 0.3 + 0.6 * armed)} strokeWidth={3} strokeDasharray="5 8" strokeDashoffset={-f * 1.6} />
        </svg>
      </div>

      <Panel
        x={1030}
        y={186}
        w={830}
        h={578}
        title="SPECTATOR EVENT"
        tag="public · SSE agent_event"
        color={C.emerald300}
        style={enter(f, B_IN + 6, { x: 14, y: 0 })}
        glow={pulse(f, GATE_HIT + 4, 4, 30) * 0.9}
      >
        <div style={{ padding: "12px 0", fontFamily: MONO, fontSize: 21 }}>
          {CLEAN.map((l, i) => {
            const at = l.field === undefined ? CLEAN_LINE_FIRST + i * 3 : CLEAN_LINE_FIRST + l.field * CLEAN_LINE_STAGGER;
            const p = sp(f, at, 20, 180);
            return (
              <div
                key={i}
                style={{
                  height: LH,
                  display: "flex",
                  alignItems: "center",
                  opacity: ramp(f, at, 7),
                  transform: `translateX(${(1 - p) * -14}px)`,
                  background: al(C.emerald, 0.16 * pulse(f, at, 3, 16)),
                }}
              >
                <span style={{ width: 4, height: LH, background: l.field === undefined ? "transparent" : C.emerald }} />
                <span style={{ width: 46, textAlign: "right", color: C.s600, fontSize: 16, marginRight: 14 }}>{String(i + 1).padStart(2, "0")}</span>
                <span style={{ whiteSpace: "pre", color: C.s100 }}>{l.t}</span>
              </div>
            );
          })}
          <div
            style={{
              margin: "22px 22px 0",
              fontFamily: MONO,
              fontSize: 17,
              color: C.s400,
              lineHeight: 1.6,
              ...enter(f, CLEAN_LINE_FIRST + 6 * CLEAN_LINE_STAGGER + 4, { y: 8 }),
            }}
          >
            <span style={{ color: C.emerald300, fontWeight: 700 }}>ALLOWLIST</span> id · type · timestamp · model
            <br />
            text (scrubbed) · tool names only
          </div>
        </div>
      </Panel>

      {/* Stats */}
      <div style={{ position: "absolute", left: 60, right: 60, top: 786, display: "flex", gap: 20 }}>
        {stats.map((s, i) => {
          const at = B_STATS + i * 4;
          return (
            <div
              key={s.label}
              style={{
                flex: 1,
                height: 118,
                boxSizing: "border-box",
                borderRadius: 14,
                border: `1.5px solid ${al(C.s600, 0.7)}`,
                background: al("#0a0f1a", 0.92),
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 18,
                ...enter(f, at),
              }}
            >
              <span style={{ fontFamily: MONO, fontSize: 76, fontWeight: 700, color: s.color, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
                {countTo(f, 0, s.n, at, at + 16, EASE_OUT)}
              </span>
              <span style={{ fontFamily: MONO, fontSize: 24, color: C.s300 }}>{s.label}</span>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

// ── Section C — steer state machine ─────────────────────────────────────────
const LX = 330;
const RX = 1590;
const MSGS = [
  { at: STEER_REQ, dir: 1, y: 322, color: C.amber, label: "POST /sandboxes/{id}/steer", note: "winning crowd steer, mid-turn" },
  { at: STEER_409, dir: -1, y: 428, color: C.rose, label: "409 no_running_turn", note: 'reason: "turn_ended"' },
  { at: FALLBACK_REQ, dir: 1, y: 534, color: C.sky, label: "POST /sandboxes/{id}/prompt", note: "automatic fallback, same text" },
  { at: FALLBACK_200, dir: -1, y: 640, color: C.emerald, label: "200 OK", note: "new turn started" },
];

const SectionC: React.FC = () => {
  const f = useCurrentFrame();
  const tests = countTo(f, 0, 69, BADGE_TESTS, TESTS_DONE, EASE_IO);
  const done = ramp(f, TESTS_DONE, 10);
  return (
    <AbsoluteFill>
      {/* Lifelines */}
      {[
        { x: LX, name: "Backseat server", sub: "dispatchSteerOrPrompt()", color: C.amber },
        { x: RX, name: "Boat API", sub: "/api/v1", color: C.sky },
      ].map((l, i) => (
        <React.Fragment key={l.name}>
          <div
            style={{
              position: "absolute",
              left: l.x - 190,
              top: 186,
              width: 380,
              height: 84,
              boxSizing: "border-box",
              borderRadius: 14,
              border: `1.5px solid ${al(l.color, 0.6)}`,
              background: al("#0a0f1a", 0.94),
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              ...enter(f, C_IN + 2 + i * 5),
            }}
          >
            <div style={{ fontFamily: MONO, fontSize: 25, fontWeight: 700, color: C.white }}>{l.name}</div>
            <div style={{ fontFamily: MONO, fontSize: 17, color: l.color }}>{l.sub}</div>
          </div>
          <div
            style={{
              position: "absolute",
              left: l.x - 1,
              top: 270,
              width: 2,
              height: 420 * ramp(f, C_IN + 8 + i * 5, 22, EASE_IO),
              background: `repeating-linear-gradient(180deg, ${al(C.s500, 0.8)} 0 8px, transparent 8px 16px)`,
            }}
          />
        </React.Fragment>
      ))}

      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
        {MSGS.map((m) => {
          const p = ramp(f, m.at, 16, EASE_IO);
          if (f < m.at) return null;
          const x1 = m.dir === 1 ? LX + 8 : RX - 8;
          const x2 = m.dir === 1 ? RX - 8 : LX + 8;
          const xh = x1 + (x2 - x1) * p;
          return (
            <g key={m.at}>
              <line x1={x1} y1={m.y} x2={xh} y2={m.y} stroke={al(m.color, 0.25)} strokeWidth={12} strokeLinecap="round" />
              <line x1={x1} y1={m.y} x2={xh} y2={m.y} stroke={m.color} strokeWidth={3.5} strokeLinecap="round" />
              <path
                d={`M ${xh - m.dir * 16} ${m.y - 11} L ${xh} ${m.y} L ${xh - m.dir * 16} ${m.y + 11}`}
                fill="none"
                stroke={m.color}
                strokeWidth={3.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {p < 1 ? <circle cx={xh} cy={m.y} r={16} fill={al(m.color, 0.35)} /> : null}
            </g>
          );
        })}
      </svg>
      {MSGS.map((m) => (
        <div
          key={m.at}
          style={{
            position: "absolute",
            left: LX,
            width: RX - LX,
            top: m.y - 62,
            display: "flex",
            justifyContent: "center",
            alignItems: "baseline",
            gap: 20,
            ...enter(f, m.at + 2, { y: 8, x: m.dir * -14 }),
          }}
        >
          <span
            style={{
              fontFamily: MONO,
              fontSize: 31,
              fontWeight: 700,
              color: mix(0.35, m.color, "#ffffff"),
              textShadow: `0 0 ${24 * pulse(f, m.at + 2, 4, 20)}px ${al(m.color, 0.9)}`,
            }}
          >
            {m.label}
          </span>
          <span style={{ fontFamily: MONO, fontSize: 21, color: C.s400 }}>{m.note}</span>
        </div>
      ))}

      {/* Proof row */}
      <div
        style={{
          position: "absolute",
          left: 60,
          top: 722,
          width: 500,
          height: 178,
          boxSizing: "border-box",
          borderRadius: 14,
          border: `1.5px solid ${al(C.emerald, 0.6)}`,
          background: al(C.emerald, 0.1),
          display: "flex",
          alignItems: "center",
          gap: 22,
          padding: "0 28px",
          boxShadow: `0 0 ${40 * pulse(f, BADGE_SCOPES + 2, 5, 24)}px ${al(C.emerald, 0.5)}`,
          ...enter(f, BADGE_SCOPES),
        }}
      >
        <ShieldCheck size={84} color={C.emerald400} strokeWidth={1.8} />
        <div>
          <div style={{ fontFamily: MONO, fontSize: 80, fontWeight: 700, color: C.emerald300, lineHeight: 1 }}>0</div>
          <div style={{ fontFamily: MONO, fontSize: 25, color: C.s200, marginTop: 6 }}>spending scopes</div>
        </div>
      </div>

      <div
        style={{
          position: "absolute",
          left: 584,
          top: 722,
          width: 640,
          height: 178,
          boxSizing: "border-box",
          borderRadius: 14,
          border: `1.5px solid ${mix(done, al(C.s600, 0.7), C.emerald)}`,
          background: al("#0a0f1a", 0.92),
          padding: "20px 26px",
          boxShadow: `0 0 ${36 * pulse(f, TESTS_DONE, 4, 26)}px ${al(C.emerald, 0.5)}`,
          ...enter(f, BADGE_TESTS),
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: 14 }}>
          <span style={{ fontFamily: MONO, fontSize: 68, fontWeight: 700, color: mix(done, C.white, C.emerald300), lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
            {tests}/69
          </span>
          <span style={{ fontFamily: MONO, fontSize: 25, color: C.s200 }}>tests passing</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(23, 18px)", gap: 7, marginTop: 16 }}>
          {Array.from({ length: 69 }).map((_, i) => (
            <div key={i} style={{ width: 18, height: 12, borderRadius: 3, background: mix(ramp(tests, i, 1), al(C.s700, 0.6), C.emerald) }} />
          ))}
        </div>
      </div>

      <Scaled x={1240} y={722} s={1.44} w={430}>
        <div style={enter(f, FALLBACK_200 + 8)}>
          <SteerHistory
            rows={[
              {
                method: "prompt_fallback",
                time: "2:14:35 PM",
                text: "Add neon laser powerups & synthwave audio",
                detail: "No active turn (turn_ended) — started new turn via POST /prompt",
                show: 1,
              },
            ]}
          />
        </div>
      </Scaled>
    </AbsoluteFill>
  );
};

export const ArchitectureTeardown: React.FC = () => {
  const f = useCurrentFrame();
  const emerald = Math.max(pulse(f, GATE_HIT, 3, 30) * 0.7, pulse(f, TESTS_DONE, 4, 30) * 0.6);
  return (
    <Stage tint={C.emerald} tintAmt={emerald} glowA={C.sky} glowB={C.emerald} grid={1.5}>
      <Chrome />
      <Scene from={0} to={A_OUT} fadeIn={1} push={0.012}>
        <SectionA />
      </Scene>
      <Scene from={B_IN} to={B_OUT} push={0.012}>
        <SectionB />
      </Scene>
      <Scene from={C_IN} to={END_IN - 10} push={0.012} fadeOutDur={8}>
        <SectionC />
      </Scene>
      <Scene from={END_IN} to={B.duration}>
        <EndLockup at={{ lockup: END_LOCKUP, tagline: END_LOCKUP + 5, pills: END_LOCKUP + 9, url: END_LOCKUP + 12, boat: END_LOCKUP + 17 }} pills={false} />
      </Scene>
      <Captions caps={CAPS} />
    </Stage>
  );
};
