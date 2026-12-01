// Deterministic vector mirror of the real Backseat UI.
// Every class, colour, label and badge below is transcribed from
//   apps/backseat/src/web/HostStudio.tsx
//   apps/backseat/src/web/SpectatorView.tsx
//   packages/ui/src/components.tsx
//   packages/boat-core/src/server/create-boat-app.ts (consent screen)
// Sizes are in "app px" (the product's own CSS pixels); scenes scale them up.
import React from "react";
import { useCurrentFrame } from "remotion";
import {
  Anchor,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  FastForward,
  Flame,
  LogOut,
  OctagonX,
  Pause,
  Play,
  Plus,
  Radio,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  ThumbsUp,
  Users,
  Wrench,
  XCircle,
  Zap,
} from "lucide-react";
import { al, C, MONO, SANS } from "./theme";
import { enter, mix, ramp, sp, Tri } from "./anim";

type Kids = { children?: React.ReactNode };

// ── Primitives ──────────────────────────────────────────────────────────────
export const Btn: React.FC<
  Kids & {
    pt?: string;
    press?: number;
    glow?: number;
    glowColor?: string;
    bg: string;
    border?: string;
    color: string;
    pad?: string;
    fs?: number;
    fw?: number;
    radius?: number;
    gap?: number;
    style?: React.CSSProperties;
  }
> = ({
  pt,
  press = 0,
  glow = 0,
  glowColor = C.amber,
  bg,
  border,
  color,
  pad = "6px 12px",
  fs = 12,
  fw = 600,
  radius = 8,
  gap = 5,
  style,
  children,
}) => (
  <div
    data-pt={pt}
    style={{
      position: "relative",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      gap,
      padding: pad,
      borderRadius: radius,
      background: bg,
      border: border ? `1px solid ${border}` : "1px solid transparent",
      color,
      fontSize: fs,
      fontWeight: fw,
      whiteSpace: "nowrap",
      lineHeight: 1.35,
      transform: `scale(${1 - 0.045 * press}) translateY(${0.8 * press}px)`,
      boxShadow: `0 0 0 ${2.5 * glow}px ${al(glowColor, 0.4 * glow)}, 0 0 ${22 * glow}px ${al(glowColor, 0.55 * glow)}`,
      overflow: "hidden",
      ...style,
    }}
  >
    {children}
    <div style={{ position: "absolute", inset: 0, background: al("#000000", 0.22 * press), borderRadius: radius }} />
  </div>
);

const Lbl: React.FC<Kids> = ({ children }) => (
  <div
    style={{
      fontSize: 11,
      fontWeight: 600,
      letterSpacing: "0.05em",
      textTransform: "uppercase",
      color: C.s400,
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </div>
);

const Field: React.FC<Kids & { select?: boolean; h?: number; align?: "center" | "flex-start" }> = ({
  children,
  select,
  h = 34,
  align = "center",
}) => (
  <div
    style={{
      height: h,
      borderRadius: 12,
      border: `1px solid ${C.s700}`,
      background: C.s950,
      padding: align === "center" ? "0 12px" : "8px 12px",
      display: "flex",
      alignItems: align,
      justifyContent: "space-between",
      fontSize: 12,
      color: C.s100,
      lineHeight: 1.45,
    }}
  >
    <span style={{ whiteSpace: align === "center" ? "nowrap" : "normal" }}>{children}</span>
    {select ? <ChevronDown size={13} color={C.s400} style={{ flexShrink: 0 }} /> : null}
  </div>
);

export const Card: React.FC<
  Kids & { border?: string; pad?: number; style?: React.CSSProperties; bg?: string; pt?: string }
> = ({ children, border = C.s800, pad = 16, style, bg = C.card, pt }) => (
  <div
    data-pt={pt}
    style={{
      borderRadius: 16,
      border: `1px solid ${border}`,
      background: bg,
      padding: pad,
      ...style,
    }}
  >
    {children}
  </div>
);

/** Browser-style window frame that holds a product surface. */
export const Win: React.FC<
  Kids & { w: number; h: number; url: string; label?: string; labelColor?: string; glow?: string; glowAmt?: number }
> = ({ w, h, url, label, labelColor = C.amber300, glow = C.amber, glowAmt = 0, children }) => (
  <div
    style={{
      width: w,
      height: h,
      borderRadius: 14,
      border: `1px solid ${mix(glowAmt, C.s800, glow)}`,
      background: C.app,
      overflow: "hidden",
      boxShadow: `0 30px 80px rgba(0,0,0,0.55), 0 0 ${40 * glowAmt}px ${al(glow, 0.35 * glowAmt)}`,
      fontFamily: SANS,
      color: C.s100,
      display: "flex",
      flexDirection: "column",
    }}
  >
    <div
      style={{
        height: 30,
        flexShrink: 0,
        background: "#0a0e17",
        borderBottom: `1px solid ${C.s800}`,
        display: "flex",
        alignItems: "center",
        padding: "0 12px",
        gap: 6,
      }}
    >
      {["#3b4356", "#3b4356", "#3b4356"].map((c, i) => (
        <span key={i} style={{ width: 8, height: 8, borderRadius: 4, background: c }} />
      ))}
      <div
        style={{
          marginLeft: 10,
          height: 18,
          padding: "0 10px",
          borderRadius: 9,
          background: C.s900,
          border: `1px solid ${C.s800}`,
          fontFamily: MONO,
          fontSize: 10,
          color: C.s400,
          display: "flex",
          alignItems: "center",
        }}
      >
        {url}
      </div>
      {label ? (
        <div
          style={{
            marginLeft: "auto",
            fontSize: 10,
            fontWeight: 700,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: labelColor,
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
    <div style={{ position: "relative", flex: 1, overflow: "hidden" }}>{children}</div>
  </div>
);

// ── AppHeader (packages/ui) ─────────────────────────────────────────────────
const HeaderPill: React.FC<Kids & { color: string; bg: string; border: string; fw?: number }> = ({
  children,
  color,
  bg,
  border,
  fw = 600,
}) => (
  <span
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      border: `1px solid ${border}`,
      background: bg,
      padding: "2px 10px",
      fontSize: 12,
      fontWeight: fw,
      color,
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </span>
);

export const SpendPill: React.FC<{ glow?: number; fs?: number }> = ({ glow = 0, fs = 12 }) => (
  <span
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: 4,
      borderRadius: 999,
      border: `1px solid ${al(C.emerald, 0.4 + 0.5 * glow)}`,
      background: al(C.emerald, 0.15 + 0.12 * glow),
      padding: `${fs * 0.17}px ${fs * 0.83}px`,
      fontSize: fs,
      fontWeight: 600,
      color: C.emerald300,
      whiteSpace: "nowrap",
      boxShadow: `0 0 ${26 * glow}px ${al(C.emerald, 0.55 * glow)}`,
    }}
  >
    <ShieldCheck size={fs * 1.17} />
    $0 Spend Mode
  </span>
);

export const AppHeaderBar: React.FC<{ live?: number; short?: boolean }> = ({ live = 0, short = false }) => (
  <div
    style={{
      height: 52,
      flexShrink: 0,
      borderBottom: `1px solid ${al(C.s800, 0.9)}`,
      background: C.header,
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      padding: "0 20px",
    }}
  >
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ width: 10, height: 10, borderRadius: 5, background: C.amber400 }} />
        <span style={{ fontWeight: 700, color: C.white, fontSize: 16, letterSpacing: -0.3 }}>Backseat</span>
      </div>
      {short ? null : (
        <span style={{ fontSize: 12, color: C.s500, borderLeft: `1px solid ${C.s800}`, paddingLeft: 12, whiteSpace: "nowrap" }}>
          Multiplayer Live Coding Agent • Zero Spending Scopes
        </span>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {short ? null : (
          <HeaderPill color={C.indigo300} bg={al(C.indigo, 0.15)} border={al(C.indigo, 0.4)}>
            <Sparkles size={12} />
            SIMULATOR
          </HeaderPill>
        )}
        <SpendPill />
        <HeaderPill color={C.s300} bg={C.s900} border={C.s700} fw={400}>
          <Shield size={12} color={C.sky} />
          5/5 scopes
        </HeaderPill>
      </div>
    </div>
    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <div style={{ opacity: live, width: short ? undefined : 128 * live, overflow: "hidden", marginRight: short ? 0 : -10 * (1 - live) }}>
        <Btn bg={al(C.amber, 0.15)} border={al(C.amber, 0.4)} color={C.amber200}>
          <Users size={14} />
          Spectator View
        </Btn>
      </div>
      {short ? null : (
        <>
          <Btn bg={C.s900} border={al(C.s700, 0.8)} color={C.s100} fw={400}>
            <Building2 size={14} color={C.s400} />
            Personal
            <ChevronDown size={12} color={C.s400} />
          </Btn>
          <span style={{ fontSize: 12, color: C.s400, whiteSpace: "nowrap" }}>Demo Captain</span>
          <Btn bg={C.s900} border={al(C.s700, 0.8)} color={C.s300} fw={400}>
            <LogOut size={14} />
            Disconnect
          </Btn>
        </>
      )}
    </div>
  </div>
);

// ── Launch Live Room (HostStudio left column) ───────────────────────────────
export const LaunchCard: React.FC<{
  press?: number;
  creating?: number;
  glow?: number;
  mode?: "veto_5s" | "host_approve" | "auto";
  ptGoLive?: string;
}> = ({ press = 0, creating = 0, glow = 0, mode = "host_approve", ptGoLive = "goLive" }) => (
  <Card pad={20} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
      <div style={{ fontSize: 14, fontWeight: 700, color: C.white, display: "flex", alignItems: "center", gap: 8 }}>
        <Plus size={16} color={C.amber400} />
        Launch Live Room
      </div>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, color: C.emerald300, fontWeight: 500 }}>
        <ShieldCheck size={14} />
        1 Sandbox • $0 Extra
      </span>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <Lbl>Target Sandbox</Lbl>
      <Field select>checkout-api-sandbox (bx_demo42a7 • ready)</Field>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Lbl>Agent Harness</Lbl>
        <Field select>Claude Code</Field>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Lbl>Round Timer</Lbl>
        <Field select>20s (Balanced)</Field>
      </div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <Lbl>Safety / Moderation</Lbl>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
        {(
          [
            { id: "veto_5s", label: "5s Veto" },
            { id: "host_approve", label: "Host Approve" },
            { id: "auto", label: "Full Auto" },
          ] as const
        ).map((m) => (
          <div
            key={m.id}
            style={{
              borderRadius: 8,
              border: `1px solid ${mode === m.id ? al(C.amber, 0.6) : C.s800}`,
              background: mode === m.id ? al(C.amber, 0.15) : C.s950,
              color: mode === m.id ? C.amber200 : C.s400,
              padding: "6px 8px",
              fontSize: 11,
              fontWeight: 500,
              textAlign: "center",
            }}
          >
            {m.label}
          </div>
        ))}
      </div>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <Lbl>Room Title</Lbl>
      <Field>
        <span style={{ color: C.white }}>Build a Canvas Pong Game with Chat</span>
      </Field>
    </div>
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Lbl>Kickoff Prompt (Optional)</Lbl>
        <div style={{ display: "flex", gap: 4 }}>
          {[1, 2, 3].map((i) => (
            <span key={i} style={{ fontSize: 10, borderRadius: 4, background: C.s800, padding: "2px 6px", color: C.s300, whiteSpace: "nowrap" }}>
              Preset {i}
            </span>
          ))}
        </div>
      </div>
      <Field h={54} align="flex-start">
        <span style={{ color: C.white }}>
          Build a sleek HTML5 Canvas Pong game with powerups, neon trails, and a scoreboard.
        </span>
      </Field>
    </div>
    <Btn
      pt={ptGoLive}
      press={press}
      glow={glow}
      bg={C.amber}
      color={C.s950}
      fw={700}
      radius={12}
      pad="10px 16px"
      gap={8}
      style={{ width: "100%", boxSizing: "border-box" }}
    >
      <Radio size={16} />
      <span style={{ position: "relative" }}>
        <span style={{ opacity: 1 - creating }}>Go Live &amp; Get Spectator Link</span>
        <span style={{ position: "absolute", left: 0, right: 0, textAlign: "center", opacity: creating }}>
          Starting Room…
        </span>
      </span>
    </Btn>
  </Card>
);

export const YourRooms: React.FC<{ status?: string }> = ({ status = "live" }) => (
  <Card pad={16} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
    <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: C.s400 }}>
      Your Rooms
    </div>
    <div
      style={{
        borderRadius: 12,
        border: `1px solid ${al(C.amber, 0.5)}`,
        background: al(C.amber, 0.1),
        padding: "8px 12px",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
      }}
    >
      <div>
        <div style={{ fontSize: 12, fontWeight: 600, color: C.white }}>Build a Canvas Pong Game with Chat</div>
        <div style={{ fontSize: 10, fontFamily: MONO, color: C.s500 }}>#7rvfbhts • bx_demo42a7</div>
      </div>
      <span
        style={{
          fontSize: 10,
          fontWeight: 700,
          textTransform: "uppercase",
          padding: "2px 8px",
          borderRadius: 999,
          background: al(C.emerald, 0.15),
          color: C.emerald300,
        }}
      >
        {status}
      </span>
    </div>
  </Card>
);

export const EmptyBroadcast: React.FC = () => (
  <div
    style={{
      borderRadius: 16,
      border: `1px dashed ${C.s800}`,
      background: al(C.card, 0.6),
      padding: 48,
      textAlign: "center",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: 12,
    }}
  >
    <Radio size={32} color={C.amber400} />
    <div style={{ fontSize: 16, fontWeight: 600, color: C.white }}>No Active Broadcast Yet</div>
    <div style={{ fontSize: 12, color: C.s400, maxWidth: 448, lineHeight: 1.5 }}>
      Pick one of your Boat sandboxes on the left and click “Go Live”. Spectators get a public link where they
      watch scrubbed agent output and vote on mid-turn{" "}
      <span style={{ color: C.amber300, fontFamily: MONO }}>POST /steer</span> commands—without ever seeing your
      sandbox ID, desktop URL, or credentials.
    </div>
  </div>
);

// ── Room bar: share link, kill switch, moderation strip ─────────────────────
export const StatusPill: React.FC<{ paused?: number; pop?: number; fs?: number }> = ({ paused = 0, pop = 0, fs = 10 }) => (
  <span
    style={{
      position: "relative",
      display: "inline-flex",
      alignItems: "center",
      borderRadius: 999,
      padding: `${fs * 0.2}px ${fs * 0.8}px`,
      fontSize: fs,
      fontWeight: 700,
      textTransform: "uppercase",
      background: mix(paused, al(C.emerald, 0.15), al(C.amber, 0.15)),
      color: mix(paused, C.emerald300, C.amber300),
      border: `1px solid ${mix(paused, al(C.emerald, 0.4), al(C.amber, 0.4))}`,
      boxShadow: `0 0 ${18 * pop}px ${mix(paused, al(C.emerald, 0.7 * pop), al(C.amber, 0.7 * pop))}`,
      transform: `scale(${1 + 0.08 * pop})`,
    }}
  >
    <span style={{ opacity: 1 - paused }}>live</span>
    <span style={{ position: "absolute", left: 0, right: 0, textAlign: "center", opacity: paused }}>paused</span>
    <span style={{ opacity: 0, width: paused * 14 }} />
  </span>
);

export type RoomBarProps = {
  paused?: number;
  livePop?: number;
  title?: string;
  shareUrl?: string;
  watching: string;
  watchGlow?: number;
  roundNo?: number;
  timerText: string;
  timerDanger?: number;
  modeLabel?: string;
  press?: Partial<Record<"pause" | "interrupt" | "dispatch" | "veto", number>>;
  glow?: Partial<Record<"pause" | "interrupt" | "dispatch" | "veto", number>>;
  compact?: boolean;
  border?: string;
  ptPrefix?: string;
};

export const RoomBar: React.FC<RoomBarProps> = ({
  paused = 0,
  livePop = 0,
  title = "Build a Canvas Pong Game with Chat",
  shareUrl = "http://localhost:3001/room/7rvfbhts",
  watching,
  watchGlow = 0,
  roundNo = 1,
  timerText,
  timerDanger = 0,
  modeLabel = "Manual Approve",
  press = {},
  glow = {},
  compact = false,
  border,
  ptPrefix = "",
}) => {
  const watchChip = (
    <span
      data-pt={`${ptPrefix}watching`}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        borderRadius: 8,
        border: `1px solid ${mix(watchGlow, C.s700, C.amber)}`,
        background: C.s950,
        padding: "6px 10px",
        fontSize: 12,
        color: C.s200,
        whiteSpace: "nowrap",
        boxShadow: `0 0 ${20 * watchGlow}px ${al(C.amber, 0.45 * watchGlow)}`,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <Users size={14} color={C.amber400} />
      {watching} watching
    </span>
  );
  const killSwitch = (
    <>
      <span style={{ position: "relative", display: "inline-flex" }}>
        <span style={{ opacity: 1 - paused }}>
          <Btn
            pt={`${ptPrefix}pause`}
            press={press.pause}
            glow={glow.pause}
            glowColor={C.amber}
            bg={al(C.amber, 0.15)}
            border={al(C.amber, 0.4)}
            color={C.amber200}
          >
            <Pause size={14} /> Pause Crowd
          </Btn>
        </span>
        <span style={{ position: "absolute", inset: 0, opacity: paused, display: "flex" }}>
          <Btn
            bg={al(C.emerald, 0.15)}
            border={al(C.emerald, 0.4)}
            color={C.emerald200}
            style={{ width: "100%", boxSizing: "border-box" }}
          >
            <Play size={14} /> Resume
          </Btn>
        </span>
      </span>
      <Btn
        pt={`${ptPrefix}interrupt`}
        press={press.interrupt}
        glow={glow.interrupt}
        glowColor={C.rose}
        bg={al(C.rose, 0.15)}
        border={al(C.rose, 0.4)}
        color={C.rose200}
      >
        <OctagonX size={14} /> Interrupt Agent
      </Btn>
      {compact ? null : (
        <Btn bg={C.s900} border={C.s700} color={C.s300} fw={400}>
          <Square size={12} /> End
        </Btn>
      )}
    </>
  );
  return (
    <Card border={border ?? al(C.amber, 0.3)} pad={16} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <StatusPill paused={paused} pop={livePop} />
          <span style={{ fontSize: 16, fontWeight: 700, color: C.white, whiteSpace: "nowrap" }}>{title}</span>
        </div>
        {compact ? null : (
          <div style={{ fontSize: 12, color: C.s400, display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontFamily: MONO, color: C.amber300, whiteSpace: "nowrap" }}>{shareUrl}</span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                borderRadius: 4,
                border: `1px solid ${C.s700}`,
                background: C.s900,
                padding: "2px 8px",
                fontSize: 11,
                color: C.s200,
                whiteSpace: "nowrap",
              }}
            >
              <Copy size={12} /> Copy Link
            </span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                borderRadius: 4,
                border: `1px solid ${al(C.sky500, 0.4)}`,
                background: al(C.sky500, 0.1),
                padding: "2px 8px",
                fontSize: 11,
                color: C.sky300,
                whiteSpace: "nowrap",
              }}
            >
              Open Spectator Tab <ExternalLink size={12} />
            </span>
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {watchChip}
          {killSwitch}
        </div>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingTop: 10,
          borderTop: `1px solid ${al(C.s800, 0.8)}`,
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ color: C.s400, whiteSpace: "nowrap" }}>Round #{roundNo}:</span>
          <span
            data-pt={`${ptPrefix}hostTimer`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              fontFamily: MONO,
              color: mix(timerDanger, C.amber300, C.rose300),
              whiteSpace: "nowrap",
              fontVariantNumeric: "tabular-nums",
              textShadow: `0 0 ${14 * timerDanger}px ${al(C.rose, 0.8 * timerDanger)}`,
            }}
          >
            <Clock size={14} />
            {timerText}
          </span>
          {compact ? null : (
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                borderRadius: 8,
                border: `1px solid ${C.s700}`,
                background: C.s950,
                padding: "4px 8px",
                fontSize: 11,
                color: C.s200,
                whiteSpace: "nowrap",
              }}
            >
              {modeLabel} <ChevronDown size={11} color={C.s400} />
            </span>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {compact ? null : (
            <Btn bg={al(C.indigo, 0.15)} border={al(C.indigo, 0.4)} color={C.indigo200} fs={11} fw={500} pad="4px 10px">
              <Sparkles size={12} /> Sim Crowd Pitch
            </Btn>
          )}
          <Btn
            pt={`${ptPrefix}dispatch`}
            press={press.dispatch}
            glow={glow.dispatch}
            glowColor={C.emerald}
            bg={C.emerald}
            color={C.s950}
            fs={11}
            pad="4px 10px"
          >
            <FastForward size={12} /> Dispatch Top Now
          </Btn>
          <Btn
            pt={`${ptPrefix}veto`}
            press={press.veto}
            glow={glow.veto}
            glowColor={C.rose}
            bg={al(C.rose, 0.1)}
            border={al(C.rose, 0.4)}
            color={C.rose200}
            fs={11}
            fw={400}
            pad="4px 10px"
          >
            <XCircle size={12} /> Veto Round
          </Btn>
        </div>
      </div>
    </Card>
  );
};

// ── Crowd queue / leaderboard ───────────────────────────────────────────────
export type QItem = {
  id: string;
  text: React.ReactNode;
  handle: string;
  votes: number;
  /** Smoothed rank (0 = top). Drives position and the #1 highlight. */
  rank: number;
  /** Entrance 0 → 1. */
  show: number;
  /** 0 → 1: turns the row rose (troll pitch). */
  danger?: number;
  /** 0 → 1: strikes the row out (vetoed). */
  struck?: number;
  /** 1 → 0: the pitch is still being typed by a spectator (dashed, no votes yet). */
  pending?: number;
};

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** Host-side "Live Crowd Queue" list (HostStudio). */
export const HostQueue: React.FC<{
  items: QItem[];
  rowH?: number;
  listH?: number;
  count?: number;
  children?: React.ReactNode;
  border?: string;
  ptPrefix?: string;
}> = ({ items, rowH = 54, listH, count, children, border, ptPrefix = "" }) => (
  <Card border={border} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
      <span style={{ fontWeight: 600, color: C.white }}>Live Crowd Queue</span>
      <span style={{ color: C.s500, fontFamily: MONO }}>{count ?? items.length} proposals</span>
    </div>
    <div style={{ position: "relative", height: listH ?? Math.max(1, items.length) * (rowH + 8) - 8 }}>
      {items.length === 0 ? (
        <div
          style={{
            borderRadius: 12,
            border: `1px dashed ${C.s800}`,
            padding: 14,
            textAlign: "center",
            fontSize: 12,
            color: C.s500,
            lineHeight: 1.45,
          }}
        >
          Share the spectator link or click “Sim Crowd Pitch” to test voting!
        </div>
      ) : null}
      {items.map((s) => {
        const top = clamp01(1 - s.rank);
        const d = s.danger ?? 0;
        const k = s.struck ?? 0;
        return (
          <div
            key={s.id}
            data-pt={`${ptPrefix}q-${s.id}`}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: s.rank * (rowH + 8),
              height: rowH,
              boxSizing: "border-box",
              borderRadius: 12,
              border: `1px solid ${mix(d, mix(top, C.s800, al(C.amber, 0.4)), al(C.rose, 0.6))}`,
              background: mix(d, mix(top, "#050a15", "#241d16"), "#2a1220"),
              padding: 10,
              fontSize: 12,
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 8,
              opacity: s.show * (1 - 0.6 * k),
              transform: `translateY(${(1 - s.show) * 12}px) scale(${0.97 + 0.03 * s.show})`,
              boxShadow: `0 0 ${22 * d * (1 - k)}px ${al(C.rose, 0.45 * d * (1 - k))}`,
              zIndex: 1 + Math.max(0, Math.round(s.votes)),
            }}
          >
            <div style={{ position: "relative", minWidth: 0 }}>
              <div style={{ color: C.s100, lineHeight: 1.35 }}>{s.text}</div>
              <div style={{ fontSize: 10, color: C.s500, fontFamily: MONO, marginTop: 2 }}>
                @{s.handle}
                <span style={{ opacity: s.pending ?? 0, color: C.s400 }}> is pitching…</span>
              </div>
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  top: 8,
                  height: 1.5,
                  width: `${k * 100}%`,
                  background: C.rose300,
                }}
              />
            </div>
            <div
              style={{
                position: "absolute",
                inset: -1,
                borderRadius: 12,
                border: `1px dashed ${C.s500}`,
                background: "#070c17",
                opacity: s.pending ?? 0,
                zIndex: -1,
              }}
            />
            <span
              style={{
                opacity: 1 - (s.pending ?? 0),
                flexShrink: 0,
                fontFamily: MONO,
                color: mix(d, C.amber300, C.rose300),
                fontWeight: 700,
                fontVariantNumeric: "tabular-nums",
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              {s.votes}
              <Tri size={8} />
            </span>
          </div>
        );
      })}
    </div>
    {children}
  </Card>
);

export const DirectOverride: React.FC = () => (
  <div style={{ paddingTop: 10, borderTop: `1px solid ${C.s800}`, display: "flex", flexDirection: "column", gap: 8 }}>
    <Lbl>Direct Host Override</Lbl>
    <div style={{ display: "flex", gap: 8 }}>
      <div
        style={{
          flex: 1,
          borderRadius: 8,
          border: `1px solid ${C.s700}`,
          background: C.s950,
          padding: "6px 10px",
          fontSize: 12,
          color: C.s500,
          whiteSpace: "nowrap",
          overflow: "hidden",
        }}
      >
        Steer or prompt the agent directly…
      </div>
      <Btn bg={al(C.sky600, 0.4)} color={al(C.white, 0.5)}>
        <Send size={12} /> Steer
      </Btn>
    </div>
  </div>
);

/** Spectator "Voting Round" card (SpectatorView). */
export const VotingCard: React.FC<{
  roundNo?: number;
  timerText: string;
  timerHot?: number;
  timerPulse?: number;
  handle?: string;
  draft?: React.ReactNode;
  pitchPress?: number;
  pitchReady?: number;
  items: QItem[];
  rowH?: number;
  listH?: number;
  winner?: { show: number; text: string; label: string };
  ideas?: boolean;
  glow?: number;
  ptPrefix?: string;
  locked?: number;
}> = ({
  roundNo = 1,
  timerText,
  timerHot = 0,
  timerPulse = 0,
  handle = "dev_890",
  draft,
  pitchPress = 0,
  pitchReady = 1,
  items,
  rowH = 58,
  listH,
  winner,
  ideas = true,
  glow = 0,
  ptPrefix = "",
  locked = 0,
}) => {
  const total = items.reduce((s, i) => s + i.votes * i.show, 0);
  return (
    <Card
      border={mix(glow, al(C.amber, 0.3), C.amber)}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 14,
        boxShadow: `0 20px 40px rgba(0,0,0,0.35), 0 0 ${30 * glow}px ${al(C.amber, 0.3 * glow)}`,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: C.amber400 }}>
            Voting Round #{roundNo}
          </div>
          <div style={{ fontSize: 12, color: C.s400, marginTop: 2 }}>
            Top-voted steer fires live into the running agent turn!
          </div>
        </div>
        <div
          data-pt={`${ptPrefix}timer`}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            borderRadius: 12,
            border: `1px solid ${mix(timerHot, al(C.amber, 0.4), al(C.rose, 0.8))}`,
            background: mix(timerHot, al(C.amber, 0.15), al(C.rose, 0.2)),
            padding: "6px 12px",
            fontFamily: MONO,
            fontSize: 14,
            fontWeight: 700,
            color: mix(timerHot, C.amber200, C.rose200),
            whiteSpace: "nowrap",
            fontVariantNumeric: "tabular-nums",
            transform: `scale(${1 + 0.1 * timerPulse})`,
            boxShadow: `0 0 ${22 * timerPulse}px ${mix(timerHot, al(C.amber, 0.6 * timerPulse), al(C.rose, 0.7 * timerPulse))}`,
          }}
        >
          <Clock size={16} color={mix(timerHot, C.amber400, C.rose400)} />
          {timerText}
        </div>
      </div>

      {winner ? (
        <div style={{ height: 58 * winner.show, opacity: winner.show, overflow: "hidden", marginBottom: -14 * (1 - winner.show) }}>
          <div
            style={{
              borderRadius: 12,
              border: `1px solid ${al(C.amber400, 0.5)}`,
              background: al(C.amber, 0.15),
              padding: "8px 12px",
              fontSize: 12,
              height: 58,
              boxSizing: "border-box",
            }}
          >
            <div style={{ fontWeight: 700, color: C.amber200 }}>Winner Selected — {winner.label}</div>
            <div style={{ color: C.white, fontWeight: 500, marginTop: 3, whiteSpace: "nowrap" }}>“{winner.text}”</div>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, opacity: 1 - 0.5 * locked }}>
          <div
            style={{
              width: 88,
              flexShrink: 0,
              boxSizing: "border-box",
              borderRadius: 8,
              border: `1px solid ${C.s700}`,
              background: C.s950,
              padding: "8px 10px",
              fontSize: 12,
              fontFamily: MONO,
              color: C.amber300,
            }}
          >
            {handle}
          </div>
          <div
            data-pt={`${ptPrefix}draft`}
            style={{
              flex: 1,
              minWidth: 0,
              borderRadius: 8,
              border: `1px solid ${draft ? C.amber : C.s700}`,
              background: C.s950,
              padding: "8px 12px",
              fontSize: 12,
              color: C.white,
              whiteSpace: "nowrap",
              overflow: "hidden",
            }}
          >
            {draft ?? <span style={{ color: C.s500 }}>Propose a live steer for the coding agent…</span>}
          </div>
          <Btn
            pt={`${ptPrefix}pitch`}
            press={pitchPress}
            bg={mix(pitchReady, al(C.amber, 0.4), C.amber)}
            color={C.s950}
            pad="8px 12px"
          >
            <Send size={14} />
            Pitch
          </Btn>
        </div>
        {ideas ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {[
              "Add confetti particles when the score increases",
              "Switch the color palette to cyberpunk neon",
              "Add keyboard shortcuts & a dark glass HUD",
              "Write unit tests for edge cases and run them",
            ].map((idea) => (
              <span
                key={idea}
                style={{
                  borderRadius: 6,
                  border: `1px solid ${C.s800}`,
                  background: al(C.s900, 0.8),
                  padding: "4px 8px",
                  fontSize: 11,
                  color: C.s400,
                  whiteSpace: "nowrap",
                }}
              >
                + {idea.slice(0, 34)}…
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div style={{ position: "relative", height: listH ?? items.length * (rowH + 8) - 8 }}>
        {items.map((s) => {
          const top = clamp01(1 - s.rank);
          const pct = total > 0 ? (s.votes * s.show) / total : 0;
          const d = s.danger ?? 0;
          const k = s.struck ?? 0;
          return (
            <div
              key={s.id}
              data-pt={`${ptPrefix}row-${s.id}`}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: s.rank * (rowH + 8),
                height: rowH,
                boxSizing: "border-box",
                borderRadius: 12,
                border: `1px solid ${mix(d, mix(top, C.s800, al(C.amber, 0.3 + 0.45 * glow)), al(C.rose, 0.6))}`,
                background: mix(d, mix(top, "#050a15", "#0f1729"), "#2a1220"),
                overflow: "hidden",
                opacity: s.show * (1 - 0.6 * k),
                transform: `translateY(${(1 - s.show) * 12}px) scale(${0.97 + 0.03 * s.show})`,
                zIndex: 1 + Math.max(0, Math.round(s.votes)),
              }}
            >
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  top: 0,
                  bottom: 0,
                  width: `${pct * 100}%`,
                  background: mix(d, al(C.amber, 0.1 + 0.12 * top), al(C.rose, 0.2)),
                }}
              />
              <div
                style={{
                  position: "relative",
                  padding: 12,
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ fontSize: 12, fontWeight: 500, color: C.white, lineHeight: 1.375, whiteSpace: "nowrap" }}>
                    <span
                      style={{
                        color: mix(d, C.amber400, C.rose400),
                        fontWeight: 700,
                        marginRight: 6 * top,
                        opacity: top,
                        display: "inline-block",
                        width: 17 * top,
                        overflow: "hidden",
                        verticalAlign: "bottom",
                      }}
                    >
                      #1
                    </span>
                    {s.text}
                  </div>
                  <div style={{ fontSize: 11, color: C.s400, fontFamily: MONO }}>@{s.handle}</div>
                </div>
                <div
                  style={{
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    borderRadius: 8,
                    border: `1px solid ${al(C.s700, 0.8)}`,
                    background: al(C.s950, 0.8),
                    padding: "4px 10px",
                    fontSize: 12,
                    fontFamily: MONO,
                    fontWeight: 600,
                    color: mix(d, C.amber300, C.rose300),
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <ThumbsUp size={12} />
                  {s.votes}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
};

export const SteerHistory: React.FC<{
  rows: { method: "steer" | "prompt_fallback" | "interrupt" | "host_direct"; time: string; text: string; detail: string; show: number }[];
}> = ({ rows }) => (
  <Card style={{ display: "flex", flexDirection: "column", gap: 10 }}>
    <div style={{ fontSize: 12, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase", color: C.s400 }}>
      Crowd Steer History
    </div>
    {rows.map((d, i) => {
      const tone =
        d.method === "steer"
          ? { b: al(C.amber, 0.4), bg: al(C.amber, 0.1), c: C.amber300 }
          : d.method === "prompt_fallback"
            ? { b: al(C.sky500, 0.4), bg: al(C.sky500, 0.1), c: C.sky300 }
            : d.method === "interrupt"
              ? { b: al(C.rose, 0.4), bg: al(C.rose, 0.1), c: C.rose300 }
              : { b: C.s700, bg: C.s900, c: C.s300 };
      return (
        <div key={i} style={{ height: 76 * d.show, opacity: d.show, overflow: "hidden", marginBottom: -10 * (1 - d.show) }}>
          <div
            style={{
              borderRadius: 8,
              border: `1px solid ${C.s800}`,
              background: al(C.s950, 0.7),
              padding: "8px 12px",
              fontSize: 12,
              height: 76,
              boxSizing: "border-box",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span
                style={{
                  fontFamily: MONO,
                  fontSize: 10,
                  padding: "2px 6px",
                  borderRadius: 4,
                  border: `1px solid ${tone.b}`,
                  background: tone.bg,
                  color: tone.c,
                }}
              >
                {d.method}
              </span>
              <span style={{ fontSize: 10, color: C.s500, fontFamily: MONO }}>{d.time}</span>
            </div>
            <div style={{ color: C.s200, whiteSpace: "nowrap", overflow: "hidden" }}>{d.text}</div>
            <div style={{ fontSize: 11, color: C.s500, whiteSpace: "nowrap" }}>{d.detail}</div>
          </div>
        </div>
      );
    })}
  </Card>
);

// ── Spectator header ────────────────────────────────────────────────────────
export const SpectatorHeader: React.FC<{ watching: string; short?: boolean; paused?: number }> = ({
  watching,
  short = false,
  paused = 0,
}) => {
  const f = useCurrentFrame();
  const beat = 0.6 + 0.4 * Math.abs(Math.sin((f / 30) * Math.PI));
  return (
    <div
      style={{
        height: 50,
        flexShrink: 0,
        borderBottom: `1px solid ${al(C.s800, 0.9)}`,
        background: C.header,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "0 20px",
        gap: short ? 8 : 12,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: short ? 8 : 12, minWidth: 0 }}>
        <span
          style={{
            position: "relative",
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            borderRadius: 999,
            background: al(C.amber, 0.15),
            border: `1px solid ${al(C.amber, 0.4)}`,
            padding: "2px 10px",
            fontSize: 12,
            fontWeight: 700,
            color: C.amber300,
            flexShrink: 0,
          }}
        >
          <Radio size={14} style={{ opacity: beat * (1 - paused) + paused }} />
          <span style={{ opacity: 1 - paused }}>LIVE</span>
          <span style={{ position: "absolute", right: 8, opacity: paused }}>PAUSED</span>
          <span style={{ width: 26 * paused }} />
        </span>
        <span style={{ fontWeight: 700, color: C.white, fontSize: short ? 14 : 16, letterSpacing: -0.3, whiteSpace: "nowrap" }}>
          Build a Canvas Pong Game with Chat
        </span>
        {short ? null : (
          <span style={{ fontSize: 12, color: C.s500, whiteSpace: "nowrap" }}>
            hosted by <span style={{ color: C.s300, fontWeight: 500 }}>Demo Captain</span> •{" "}
            <span style={{ fontFamily: MONO, color: C.s400 }}>Claude Code</span>
          </span>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: short ? 8 : 12, fontSize: 12, flexShrink: 0 }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            borderRadius: 999,
            border: `1px solid ${C.s700}`,
            background: C.s900,
            padding: "4px 10px",
            color: C.s200,
            whiteSpace: "nowrap",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <Users size={14} color={C.amber400} />
          {watching} watching
        </span>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            borderRadius: 999,
            border: `1px solid ${al(C.emerald, 0.3)}`,
            background: al(C.emerald, 0.1),
            padding: "4px 10px",
            color: C.emerald300,
            whiteSpace: "nowrap",
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: 3, background: C.emerald400 }} />
          Live SSE
        </span>
      </div>
    </div>
  );
};

// ── Agent feed + EventTimeline (packages/ui) ────────────────────────────────
export const AgentFeed: React.FC<
  Kids & {
    host?: boolean;
    label?: string;
    right: React.ReactNode;
    h?: number | string;
    scroll?: number;
    border?: string;
    glow?: number;
    glowColor?: string;
    rightGlow?: number;
    pt?: string;
    style?: React.CSSProperties;
  }
> = ({ host = false, label, right, h, scroll = 0, border, glow = 0, glowColor = C.amber, rightGlow = 0, pt, style, children }) => (
  <div
    data-pt={pt}
    style={{
      borderRadius: 16,
      border: `1px solid ${border ?? mix(glow, C.s800, glowColor)}`,
      background: C.card,
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
      height: h,
      boxShadow: `0 0 ${36 * glow}px ${al(glowColor, 0.35 * glow)}`,
      ...style,
    }}
  >
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "12px 16px",
        borderBottom: `1px solid ${C.s800}`,
        background: al(C.s900, 0.6),
        fontSize: 12,
        flexShrink: 0,
      }}
    >
      <span style={{ fontWeight: 600, color: C.white, display: "flex", alignItems: "center", gap: 6, whiteSpace: "nowrap" }}>
        {host ? <Zap size={14} color={C.amber400} /> : <Flame size={16} color={C.amber400} />}
        {label ?? (host ? "Live Agent Event Feed (bx_demo42a7)" : "Live Agent Feed (checkout-api-sandbox)")}
      </span>
      <span
        style={{
          fontFamily: MONO,
          fontSize: 11,
          color: mix(rightGlow, C.s500, C.emerald300),
          whiteSpace: "nowrap",
          textShadow: `0 0 ${14 * rightGlow}px ${al(C.emerald, 0.9 * rightGlow)}`,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {right}
      </span>
    </div>
    <div style={{ position: "relative", flex: 1, overflow: "hidden" }}>
      <div
        style={{
          padding: 16,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          transform: `translateY(${-scroll}px)`,
        }}
      >
        {children}
      </div>
    </div>
  </div>
);

const EvHead: React.FC<Kids & { ts: string; color: string }> = ({ children, ts, color }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11, color, fontWeight: 600 }}>
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{children}</span>
    <span style={{ color: C.s400, fontFamily: MONO, fontWeight: 400 }}>{ts}</span>
  </div>
);

export const PromptCard: React.FC<Kids & { at: number; ts: string; pt?: string }> = ({ at, ts, children, pt }) => {
  const f = useCurrentFrame();
  return (
    <div
      data-pt={pt}
      style={{
        borderRadius: 12,
        border: `1px solid ${al(C.sky500, 0.3)}`,
        background: al(C.sky500, 0.1),
        padding: 12,
        fontSize: 12,
        display: "flex",
        flexDirection: "column",
        gap: 4,
        ...enter(f, at, { y: 12, s: 0.97 }),
      }}
    >
      <EvHead ts={ts} color={C.sky300}>
        <Terminal size={14} />
        PROMPT (claude-code)
      </EvHead>
      <div style={{ color: C.s100, lineHeight: 1.6 }}>{children}</div>
    </div>
  );
};

export const ToolChip: React.FC<{ at: number; name: string; input?: string; result?: string; resultBad?: boolean }> = ({
  at,
  name,
  input,
  result,
  resultBad,
}) => {
  const f = useCurrentFrame();
  const p = sp(f, at, 20, 180);
  const full = result ? 52 : 30;
  return (
    <div style={{ height: (full + 6) * p, overflow: "hidden" }}>
      <div
        style={{
          borderRadius: 8,
          border: `1px solid ${al(C.s800, 0.9)}`,
          background: al(C.s900, 0.8),
          padding: "6px 10px",
          fontFamily: MONO,
          fontSize: 11,
          height: full,
          boxSizing: "border-box",
          opacity: ramp(f, at, 8),
          marginTop: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, color: C.amber300, whiteSpace: "nowrap", overflow: "hidden" }}>
          <Wrench size={12} style={{ flexShrink: 0 }} />
          <span>{name}</span>
          {input ? <span style={{ color: C.s400 }}>{input}</span> : null}
        </div>
        {result ? (
          <div style={{ marginTop: 4, color: resultBad ? C.rose400 : al(C.emerald300, 0.8), whiteSpace: "nowrap", overflow: "hidden" }}>
            {result}
          </div>
        ) : null}
      </div>
    </div>
  );
};

export const AgentCard: React.FC<
  Kids & {
    at: number;
    ts: string;
    /** 0..1 — the "streaming…" tag opacity. */
    streaming?: number;
    tools?: React.ReactNode;
    pt?: string;
    glow?: number;
    glowColor?: string;
    dim?: number;
  }
> = ({ at, ts, streaming = 1, tools, children, pt, glow = 0, glowColor = C.amber, dim = 0 }) => {
  const f = useCurrentFrame();
  const beat = 0.55 + 0.45 * Math.abs(Math.sin((f / 30) * Math.PI));
  const e = enter(f, at, { y: 12, s: 0.97 });
  return (
    <div
      data-pt={pt}
      style={{
        borderRadius: 12,
        border: `1px solid ${mix(glow, C.s800, glowColor)}`,
        background: al(C.s950, 0.7),
        padding: 12,
        fontSize: 12,
        display: "flex",
        flexDirection: "column",
        gap: 6,
        boxShadow: `0 0 ${26 * glow}px ${al(glowColor, 0.4 * glow)}`,
        ...e,
        opacity: (e.opacity as number) * (1 - 0.5 * dim),
      }}
    >
      <EvHead ts={ts} color={C.s300}>
        <CheckCircle2 size={14} color={C.emerald400} />
        <span style={{ fontWeight: 500 }}>claude-sonnet-5</span>
        <span style={{ color: C.sky, fontWeight: 400, opacity: streaming * beat }}>streaming…</span>
      </EvHead>
      <div style={{ color: C.s200, lineHeight: 1.6 }}>{children}</div>
      {tools ? <div style={{ marginTop: -4 }}>{tools}</div> : null}
    </div>
  );
};

export const SteerCard: React.FC<Kids & { at: number; ts: string; pt?: string; glow?: number; mode?: string }> = ({
  at,
  ts,
  children,
  pt,
  glow = 0,
  mode,
}) => {
  const f = useCurrentFrame();
  return (
    <div
      data-pt={pt}
      style={{
        borderRadius: 12,
        border: `1px solid ${mix(glow, al(C.fuchsia, 0.4), C.amber400)}`,
        background: al(C.fuchsia, 0.15),
        padding: 12,
        fontSize: 12,
        display: "flex",
        flexDirection: "column",
        gap: 4,
        boxShadow: `0 0 ${34 * glow}px ${al(C.amber, 0.55 * glow)}`,
        ...enter(f, at, { y: 12, s: 0.97 }),
      }}
    >
      <EvHead ts={ts} color={C.fuchsia300}>
        <Zap size={14} />
        MID-TURN STEER
        {mode ? (
          <span style={{ borderRadius: 4, background: al(C.fuchsia, 0.2), padding: "2px 6px", fontFamily: MONO, fontSize: 10 }}>{mode}</span>
        ) : null}
      </EvHead>
      <div style={{ color: C.fuchsia50, lineHeight: 1.5 }}>{children}</div>
    </div>
  );
};

// ── Boat OAuth consent screen (boat-core simulator) ─────────────────────────
export const SCOPES: { id: string; desc: string; secret?: boolean }[] = [
  { id: "account.read", desc: "See profile, plan, usage, and organizations" },
  { id: "sandbox.read", desc: "List and inspect sandboxes and agent events" },
  { id: "agent.prompt", desc: "Prompt, steer, and interrupt coding agents in sandboxes", secret: true },
  { id: "desktop", desc: "Open live Moonlight/VNC desktop stream", secret: true },
  { id: "host", desc: "Expose sandbox ports on public HTTPS URLs" },
];

export const ConsentDialog: React.FC<{
  scopeAt: (i: number) => number;
  allowPress?: number;
  allowGlow?: number;
  granted?: number;
}> = ({ scopeAt, allowPress = 0, allowGlow = 0, granted = 0 }) => {
  const f = useCurrentFrame();
  return (
    <div
      style={{
        width: 560,
        boxSizing: "border-box",
        background: C.consentCard,
        border: `1px solid ${mix(granted, C.consentBorder, C.emerald)}`,
        borderRadius: 16,
        padding: 26,
        boxShadow: `0 24px 64px rgba(0,0,0,0.6), 0 0 ${50 * granted}px ${al(C.emerald, 0.35 * granted)}`,
        color: "#e5e7eb",
        fontFamily: SANS,
      }}
    >
      <span
        style={{
          display: "inline-block",
          fontSize: 11,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          background: C.s800,
          color: C.sky,
          border: `1px solid ${C.s700}`,
          padding: "3px 9px",
          borderRadius: 999,
          marginBottom: 12,
        }}
      >
        Interactive Boat OAuth 2 + PKCE Simulator
      </span>
      <div style={{ fontSize: 20, fontWeight: 700, margin: "0 0 6px" }}>
        Authorize <span style={{ fontWeight: 800 }}>Backseat</span>
      </div>
      <div style={{ color: C.s400, fontSize: 13, margin: "0 0 16px", lineHeight: 1.45 }}>
        Untick any scope below to test least-privilege degradation live (e.g. untick spending scopes for $0 mode).
      </div>
      <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.08em", color: C.s400, margin: "0 0 8px", fontWeight: 700 }}>
        1. Permissions (Scopes)
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {SCOPES.map((s, i) => {
          const at = scopeAt(i);
          const check = ramp(f, at + 4, 8);
          return (
            <div
              key={s.id}
              style={{
                display: "flex",
                gap: 10,
                alignItems: "flex-start",
                padding: "9px 12px",
                border: `1px solid ${mix(ramp(f, at, 10) * (1 - ramp(f, at + 14, 16)), C.consentRowBorder, C.sky)}`,
                borderRadius: 10,
                background: C.consentRow,
                ...enter(f, at, { y: 10, s: 0.97 }),
              }}
            >
              <div
                style={{
                  width: 15,
                  height: 15,
                  marginTop: 1,
                  borderRadius: 3,
                  background: mix(check, C.s800, C.consentAllow),
                  border: `1px solid ${mix(check, C.s600, C.consentAllow)}`,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Check size={12} color="#fff" strokeWidth={3.5} style={{ opacity: check }} />
              </div>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ fontFamily: MONO }}>{s.id}</span>
                  {s.secret ? (
                    <span
                      style={{
                        fontSize: 10,
                        padding: "1px 6px",
                        borderRadius: 999,
                        fontWeight: 600,
                        background: al(C.rose, 0.16),
                        color: C.rose300,
                        border: `1px solid ${al(C.rose, 0.35)}`,
                      }}
                    >
                      reads secrets
                    </span>
                  ) : null}
                </div>
                <div style={{ fontSize: 12, color: C.s400, marginTop: 2 }}>{s.desc}</div>
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
        <div
          style={{
            flex: 1,
            borderRadius: 10,
            padding: "11px 16px",
            fontWeight: 600,
            fontSize: 14,
            background: C.consentCancel,
            color: C.s300,
            textAlign: "center",
          }}
        >
          Cancel
        </div>
        <Btn
          pt="allow"
          press={allowPress}
          glow={allowGlow}
          glowColor={C.consentAllow}
          bg={mix(granted, C.consentAllow, C.emerald)}
          color="#fff"
          fs={14}
          radius={10}
          pad="11px 16px"
          style={{ flex: 1 }}
        >
          <span style={{ position: "relative" }}>
            <span style={{ opacity: 1 - granted }}>Allow Backseat</span>
            <span style={{ position: "absolute", left: -20, right: -20, textAlign: "center", opacity: granted }}>
              Access granted
            </span>
          </span>
        </Btn>
      </div>
    </div>
  );
};

// ── Brand lockup pieces ─────────────────────────────────────────────────────
export const BoatBadge: React.FC<{ fs?: number; text?: string }> = ({
  fs = 22,
  text = "Powered by Sign in with Boat",
}) => (
  <span
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: fs * 0.4,
      borderRadius: 999,
      border: `1.5px solid ${al(C.sky500, 0.4)}`,
      background: al(C.sky500, 0.12),
      padding: `${fs * 0.36}px ${fs * 0.9}px`,
      fontSize: fs,
      fontWeight: 600,
      color: C.sky300,
      whiteSpace: "nowrap",
    }}
  >
    <Anchor size={fs * 1.05} />
    {text}
  </span>
);

export const Wordmark: React.FC<{ size: number; dotPulse?: number }> = ({ size, dotPulse = 0 }) => (
  <div style={{ display: "flex", alignItems: "center", gap: size * 0.26 }}>
    <span
      style={{
        width: size * 0.34,
        height: size * 0.34,
        borderRadius: "50%",
        background: C.amber400,
        boxShadow: `0 0 ${size * (0.3 + 0.5 * dotPulse)}px ${al(C.amber, 0.55 + 0.3 * dotPulse)}`,
      }}
    />
    <span style={{ fontSize: size, fontWeight: 800, color: C.white, letterSpacing: `${-0.04}em`, lineHeight: 1 }}>
      Backseat
    </span>
  </div>
);

export const BigPill: React.FC<
  Kids & { color: string; fs?: number; icon?: React.ReactNode; mono?: boolean; glow?: number; solid?: boolean }
> = ({ children, color, fs = 26, icon, mono = false, glow = 0, solid = false }) => (
  <span
    style={{
      display: "inline-flex",
      alignItems: "center",
      gap: fs * 0.4,
      borderRadius: 999,
      border: `1.5px solid ${al(color, 0.5)}`,
      background: solid ? al(color, 0.22) : al(color, 0.12),
      padding: `${fs * 0.36}px ${fs * 0.86}px`,
      fontSize: fs,
      fontWeight: 700,
      fontFamily: mono ? MONO : SANS,
      color: mix(0.45, color, "#ffffff"),
      whiteSpace: "nowrap",
      boxShadow: `0 0 ${40 * glow}px ${al(color, 0.5 * glow)}`,
    }}
  >
    {icon}
    {children}
  </span>
);
