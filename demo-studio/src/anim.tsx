import React, { useLayoutEffect, useRef, useState } from "react";
import {
  AbsoluteFill,
  Easing,
  interpolate,
  interpolateColors,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { al, C, MONO, SANS } from "./theme";

// ── Pure frame → value helpers ──────────────────────────────────────────────
export const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;

export const EASE_OUT = Easing.out(Easing.cubic);
export const EASE_IO = Easing.inOut(Easing.cubic);

/** 0 → 1 between start and start+dur. */
export const ramp = (f: number, start: number, dur: number, easing = EASE_OUT): number =>
  interpolate(f, [start, start + dur], [0, 1], { ...CLAMP, easing });

/** 0 → 1 → 0 bump: used for presses, flashes and glows. */
export const pulse = (f: number, at: number, up = 3, down = 10): number =>
  interpolate(f, [at, at + up, at + up + down], [0, 1, 0], CLAMP);

/** Spring 0 → 1 starting at `at`. Damping 16–20, stiffness 140–200 per the craft rules. */
export const sp = (f: number, at: number, damping = 18, stiffness = 170): number =>
  spring({ frame: Math.max(0, f - at), fps: 30, config: { damping, stiffness, mass: 1 } });

/** Entrance: never from scale(0); starts at 0.95–0.97 and travels ≤ 16px. */
export const enter = (
  f: number,
  at: number,
  o: { y?: number; x?: number; s?: number; fade?: number } = {}
): React.CSSProperties => {
  const p = sp(f, at);
  const y = o.y ?? 14;
  const x = o.x ?? 0;
  const s = o.s ?? 0.96;
  return {
    opacity: ramp(f, at, o.fade ?? 9),
    transform: `translate(${x * (1 - p)}px, ${y * (1 - p)}px) scale(${s + (1 - s) * p})`,
  };
};

/** Fade-out multiplier: 1 → 0 across [at, at+dur]. */
export const fadeOut = (f: number, at: number, dur = 10): number =>
  1 - ramp(f, at, dur, Easing.in(Easing.cubic));

export const countTo = (
  f: number,
  from: number,
  to: number,
  start: number,
  end: number,
  easing: (n: number) => number = EASE_IO
): number => Math.round(interpolate(f, [start, end], [from, to], { ...CLAMP, easing }));

export const mix = (t: number, a: string, b: string): string =>
  interpolateColors(Math.min(1, Math.max(0, t)), [0, 1], [a, b]);

export const typed = (f: number, text: string, start: number, end: number): string =>
  text.slice(0, Math.round(interpolate(f, [start, end], [0, text.length], CLAMP)));

export const fmt = (n: number): string => n.toLocaleString("en-US");

/** Deterministic pseudo-random in [0,1). */
export const rnd = (seed: number): number => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// ── Typing ──────────────────────────────────────────────────────────────────
export const Caret: React.FC<{ color?: string; h?: number | string; solid?: boolean; w?: number }> = ({
  color = C.amber300,
  h = "1.05em",
  solid = false,
  w = 2,
}) => {
  const f = useCurrentFrame();
  const t = f % 30;
  const blink = interpolate(t, [0, 13, 16, 27, 30], [1, 1, 0.08, 0.08, 1], CLAMP);
  return (
    <span
      style={{
        display: "inline-block",
        width: w,
        height: h,
        marginLeft: 1,
        verticalAlign: "text-bottom",
        background: color,
        opacity: solid ? 1 : blink,
        borderRadius: 1,
      }}
    />
  );
};

/**
 * Types character by character with a caret. The untyped remainder is laid out
 * invisibly so wrapping never jumps while the text types.
 */
export const Typed: React.FC<{
  text: string;
  start: number;
  end: number;
  caretColor?: string;
  caretUntil?: number;
  reserve?: boolean;
}> = ({ text, start, end, caretColor, caretUntil, reserve = true }) => {
  const f = useCurrentFrame();
  const shown = typed(f, text, start, end);
  const rest = text.slice(shown.length);
  const caretOn = f >= start - 6 && f < (caretUntil ?? end + 24);
  const caretFade = caretOn ? Math.min(ramp(f, start - 6, 5), fadeOut(f, (caretUntil ?? end + 24) - 6, 6)) : 0;
  return (
    <span>
      {shown}
      <span style={{ opacity: caretFade }}>
        <Caret color={caretColor} solid={f < end} />
      </span>
      {reserve ? <span style={{ opacity: 0 }}>{rest}</span> : null}
    </span>
  );
};

// ── Stage ───────────────────────────────────────────────────────────────────
/** Obsidian stage: radial lighting, dot grid, vignette. `tint` is interpolated by the caller. */
export const Stage: React.FC<{
  children?: React.ReactNode;
  tint?: string;
  tintAmt?: number;
  grid?: number;
  glowA?: string;
  glowB?: string;
}> = ({ children, tint = C.amber, tintAmt = 0, grid = 1, glowA = C.amber, glowB = C.sky }) => {
  const f = useCurrentFrame();
  const drift = Math.sin(f / 90) * 2;
  return (
    <AbsoluteFill style={{ background: C.stage, fontFamily: SANS, color: C.s100, overflow: "hidden" }}>
      <AbsoluteFill
        style={{
          background: `radial-gradient(1200px 760px at ${18 + drift}% -6%, ${al(glowA, 0.11)}, transparent 62%), radial-gradient(1100px 800px at ${86 - drift}% 108%, ${al(glowB, 0.09)}, transparent 60%), linear-gradient(180deg, ${C.stage} 0%, ${C.stage2} 100%)`,
        }}
      />
      <AbsoluteFill
        style={{
          opacity: 0.55 * grid,
          backgroundImage: `radial-gradient(circle, ${al(C.s400, 0.16)} 1.1px, transparent 1.6px)`,
          backgroundSize: "36px 36px",
          backgroundPosition: "18px 18px",
        }}
      />
      <AbsoluteFill
        style={{
          opacity: tintAmt,
          background: `radial-gradient(1500px 900px at 50% 46%, ${tint.startsWith("#") ? al(tint, 0.2) : tint}, transparent 70%)`,
        }}
      />
      <AbsoluteFill
        style={{
          background: "radial-gradient(120% 90% at 50% 50%, transparent 58%, rgba(2,4,10,0.72) 100%)",
        }}
      />
      {children}
    </AbsoluteFill>
  );
};

// ── Camera ──────────────────────────────────────────────────────────────────
export type CamKey = { f: number; cx: number; cy: number; s: number };

/** Returns a transform that brings content point (cx, cy) to the viewport centre at scale s. */
export const useCamera = (keys: CamKey[]): React.CSSProperties => {
  const f = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const fs = keys.map((k) => k.f);
  const pick = (sel: (k: CamKey) => number) =>
    keys.length === 1
      ? sel(keys[0]!)
      : interpolate(f, fs, keys.map(sel), { ...CLAMP, easing: EASE_IO });
  const s = pick((k) => k.s);
  const cx = pick((k) => k.cx);
  const cy = pick((k) => k.cy);
  return {
    position: "absolute",
    left: 0,
    top: 0,
    transformOrigin: "0 0",
    transform: `translate(${width / 2 - cx * s}px, ${height / 2 - cy * s}px) scale(${s})`,
  };
};

// ── Live DOM measurement ────────────────────────────────────────────────────
export type Rect = { x: number; y: number; w: number; h: number; cx: number; cy: number };

/**
 * Measures `[data-pt="id"]` elements every frame, in composition pixels,
 * relative to the returned ref (attach it to an AbsoluteFill). Layout is
 * deterministic, so the measurement is too.
 */
export const useMeasured = (ids: string[]) => {
  const { width } = useVideoConfig();
  const ref = useRef<HTMLDivElement>(null);
  const [rects, setRects] = useState<Record<string, Rect>>({});
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rr = el.getBoundingClientRect();
    const k = rr.width / width || 1;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const next: Record<string, Rect> = {};
    for (const id of ids) {
      const t = document.querySelector(`[data-pt="${id}"]`);
      if (!t) continue;
      const r = t.getBoundingClientRect();
      const x = r2((r.left - rr.left) / k);
      const y = r2((r.top - rr.top) / k);
      const w = r2(r.width / k);
      const h = r2(r.height / k);
      next[id] = { x, y, w, h, cx: r2(x + w / 2), cy: r2(y + h / 2) };
    }
    const a = JSON.stringify(next);
    if (a !== JSON.stringify(rects)) setRects(next);
  });
  return { ref, rects };
};

// ── Pointer ─────────────────────────────────────────────────────────────────
export type PointerStep = {
  /** Frame of the click. */
  at: number;
  /** `data-pt` id of the element the pointer presses. */
  target: string;
  /** Frames of travel (default 20). */
  travel?: number;
  /** Frames the pointer rests on the target BEFORE clicking (default 8). */
  settle?: number;
  /** Skip the click (hover only). */
  hover?: boolean;
};

type Pt = { x: number; y: number };

const TRAVEL_EASE = Easing.bezier(0.5, 0, 0.12, 1);

/**
 * The pointer measures its targets in the live DOM every frame (`[data-pt]`),
 * so it lands exactly on what it presses even while the camera moves. It
 * travels on a gentle arc, settles 6–10 frames before the click, depresses,
 * and emits an expanding ripple ring.
 */
export const Pointer: React.FC<{
  steps: PointerStep[];
  from: Pt;
  enterAt: number;
  exitAt: number;
  label?: string;
  color?: string;
  touch?: boolean;
  size?: number;
}> = ({ steps, from, enterAt, exitAt, label, color = C.white, touch = false, size = 34 }) => {
  const f = useCurrentFrame();
  const { ref: root, rects } = useMeasured(steps.map((s) => s.target));
  const pts: Record<string, Pt> = {};
  // Aim slightly below-right of centre so the arrow never covers the label it presses.
  for (const id of Object.keys(rects)) {
    const r = rects[id]!;
    pts[id] = touch
      ? { x: r.cx, y: r.cy }
      : { x: r.cx + Math.min(r.w * 0.16, 40), y: r.cy + Math.min(r.h * 0.2, 12) };
  }

  const posOf = (i: number): Pt => (i < 0 ? from : pts[steps[i]!.target] ?? from);

  let pos = from;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i]!;
    const settle = st.settle ?? 8;
    const travel = st.travel ?? 20;
    const arrive = st.at - settle;
    const start = arrive - travel;
    if (f < start) break;
    const a = posOf(i - 1);
    const b = posOf(i);
    const t = interpolate(f, [start, arrive], [0, 1], { ...CLAMP, easing: TRAVEL_EASE });
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const bend = Math.min(90, dist * 0.14);
    const mx = (a.x + b.x) / 2 + (-dy / dist) * bend;
    const my = (a.y + b.y) / 2 + (dx / dist) * bend;
    const u = 1 - t;
    pos = {
      x: u * u * a.x + 2 * u * t * mx + t * t * b.x,
      y: u * u * a.y + 2 * u * t * my + t * t * b.y,
    };
  }

  const clicks = steps.filter((s) => !s.hover);
  const press = clicks.reduce((m, s) => Math.max(m, pulse(f, s.at, 3, 8)), 0);
  const opacity = Math.min(ramp(f, enterAt, 8), fadeOut(f, exitAt, 8));
  const ready = steps.every((s) => pts[s.target]) || steps.length === 0;

  return (
    <AbsoluteFill ref={root} style={{ pointerEvents: "none" }}>
      {clicks.map((s) => {
        const p = pts[s.target];
        if (!p || f < s.at || f > s.at + 24) return null;
        const r1 = ramp(f, s.at, 20);
        const r2 = ramp(f, s.at + 4, 20);
        return (
          <React.Fragment key={s.at}>
            {[r1, r2].map((r, i) => {
              // Ring grows from a visible 10px radius — never from zero.
              const rad = 10 + r * (i === 0 ? 40 : 58);
              return (
                <div
                  key={i}
                  style={{
                    position: "absolute",
                    left: p.x - rad,
                    top: p.y - rad,
                    width: rad * 2,
                    height: rad * 2,
                    boxSizing: "border-box",
                    borderRadius: "50%",
                    border: `${i === 0 ? 3 : 2}px solid ${al(touch ? C.amber300 : C.white, (i === 0 ? 0.75 : 0.4) * (1 - r))}`,
                  }}
                />
              );
            })}
          </React.Fragment>
        );
      })}
      <div
        style={{
          position: "absolute",
          left: pos.x,
          top: pos.y,
          opacity: ready ? opacity : 0,
          transform: `translate(${touch ? -size / 2 : -4}px, ${touch ? -size / 2 : -3}px) scale(${1 - 0.14 * press})`,
          transformOrigin: touch ? "50% 50%" : "4px 3px",
        }}
      >
        {touch ? (
          <div
            style={{
              width: size,
              height: size,
              borderRadius: "50%",
              background: al(C.white, 0.22 + 0.2 * press),
              border: `3px solid ${al(C.white, 0.85)}`,
              boxShadow: `0 6px 22px rgba(0,0,0,0.5)`,
            }}
          />
        ) : (
          <svg width={size} height={size} viewBox="0 0 24 24" style={{ filter: "drop-shadow(0 4px 6px rgba(0,0,0,0.55))" }}>
            <path
              d="M4 3 L4 19.2 L8.3 15.4 L11.2 21.6 L14 20.3 L11.1 14.2 L16.8 14.2 Z"
              fill={color}
              stroke="#0b1020"
              strokeWidth={1.4}
              strokeLinejoin="round"
            />
          </svg>
        )}
        {label ? (
          <div
            style={{
              position: "absolute",
              left: size * 0.62,
              top: size * 0.78,
              whiteSpace: "nowrap",
              fontFamily: MONO,
              fontWeight: 700,
              fontSize: 15,
              color: "#0b1020",
              background: color,
              padding: "3px 9px",
              borderRadius: 7,
              boxShadow: "0 4px 12px rgba(0,0,0,0.45)",
            }}
          >
            {label}
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};

/** 0 → 1 → 0 press amount for the pressed button itself. */
export const pressAmt = (f: number, at: number): number => pulse(f, at, 3, 9);

// ── Burned-in captions ──────────────────────────────────────────────────────
export type Cap = { from: number; to: number; text: string; accent?: string };

/**
 * Bold burned-in caption for muted autoplay. Words stagger in 2 frames apart;
 * words wrapped in *asterisks* take the accent colour.
 */
export const Captions: React.FC<{
  caps: Cap[];
  y?: number | string;
  size?: number;
  top?: boolean;
  maxWidth?: number;
  plate?: boolean;
}> = ({ caps, y = 56, size = 46, top = false, maxWidth = 1500, plate = true }) => {
  const f = useCurrentFrame();
  return (
    <>
      {caps.map((c) => {
        if (f < c.from - 1 || f > c.to + 1) return null;
        const out = fadeOut(f, c.to - 8, 8);
        const words = c.text.split(" ");
        let accentOn = false;
        return (
          <div
            key={c.from}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              ...(top ? { top: y } : { bottom: y }),
              display: "flex",
              justifyContent: "center",
              opacity: out,
            }}
          >
            <div
              style={{
                maxWidth,
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "center",
                columnGap: size * 0.28,
                rowGap: 2,
                padding: plate ? `${size * 0.3}px ${size * 0.62}px` : 0,
                borderRadius: size * 0.5,
                background: plate ? al("#05070d", 0.86 * ramp(f, c.from, 8)) : "transparent",
                border: plate ? `1.5px solid ${al(C.s700, 0.7 * ramp(f, c.from, 8))}` : "none",
                boxShadow: plate ? `0 14px 40px rgba(0,0,0,${0.5 * ramp(f, c.from, 8)})` : "none",
                fontWeight: 800,
                fontSize: size,
                letterSpacing: -0.6,
                lineHeight: 1.16,
                textAlign: "center",
              }}
            >
              {words.map((w, i) => {
                const starts = w.startsWith("*");
                const ends = /\*[.,!?…]?$/.test(w);
                if (starts) accentOn = true;
                const isAccent = accentOn;
                if (ends) accentOn = false;
                const clean = w.replace(/\*/g, "");
                return (
                  <span
                    key={i}
                    style={{
                      display: "inline-block",
                      color: isAccent ? c.accent ?? C.amber400 : C.white,
                      ...enter(f, c.from + i * 2, { y: 12, s: 0.97, fade: 6 }),
                    }}
                  >
                    {clean}
                  </span>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
};

/** Masked kinetic line: each word slides up out of a clipping mask, staggered. */
export const MaskedLine: React.FC<{
  words: React.ReactNode[];
  at: number;
  stagger?: number;
  size: number;
  weight?: number;
  color?: string;
  gap?: number;
  tracking?: number;
  outAt?: number;
}> = ({ words, at, stagger = 3, size, weight = 800, color = C.white, gap, tracking = -0.035, outAt }) => {
  const f = useCurrentFrame();
  return (
    <div style={{ display: "flex", justifyContent: "center", columnGap: gap ?? size * 0.26, flexWrap: "nowrap" }}>
      {words.map((w, i) => {
        const p = sp(f, at + i * stagger, 20, 160);
        const o = outAt === undefined ? 1 : fadeOut(f, outAt + i * 1.5, 9);
        const lift = outAt === undefined ? 0 : ramp(f, outAt + i * 1.5, 10, Easing.in(Easing.cubic)) * -40;
        return (
          <span
            key={i}
            style={{
              display: "inline-block",
              overflow: "hidden",
              padding: `${size * 0.1}px ${size * 0.04}px ${size * 0.14}px`,
              margin: `-${size * 0.1}px -${size * 0.04}px -${size * 0.14}px`,
            }}
          >
            <span
              style={{
                display: "inline-block",
                fontSize: size,
                fontWeight: weight,
                letterSpacing: `${tracking}em`,
                lineHeight: 1.04,
                color,
                opacity: ramp(f, at + i * stagger, 5) * o,
                transform: `translateY(${(1 - p) * 104 + lift}%)`,
                whiteSpace: "nowrap",
              }}
            >
              {w}
            </span>
          </span>
        );
      })}
    </div>
  );
};

/** Smoothed rank for a vote race: average the discrete rank over a raised-cosine window. */
export const smoothRank = (
  f: number,
  votesAt: (frame: number) => number[],
  idx: number,
  windowFrames = 14
): number => {
  let acc = 0;
  let wsum = 0;
  for (let k = 0; k < windowFrames; k++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (k + 0.5)) / windowFrames);
    const v = votesAt(f - k);
    const mine = v[idx]!;
    let rank = 0;
    for (let j = 0; j < v.length; j++) {
      if (j === idx) continue;
      if (v[j]! > mine || (v[j] === mine && j < idx)) rank++;
    }
    acc += rank * w;
    wsum += w;
  }
  return acc / wsum;
};

/** Small solid triangle (the product's "▲" upvote glyph, drawn as a vector). */
export const Tri: React.FC<{ size?: number; color?: string }> = ({ size = 9, color = "currentColor" }) => (
  <svg width={size} height={size} viewBox="0 0 10 10" style={{ display: "inline-block", marginLeft: 2 }}>
    <path d="M5 1 L9.4 8.6 L0.6 8.6 Z" fill={color} />
  </svg>
);

// ── Steer arc / beam ────────────────────────────────────────────────────────
/**
 * Glowing `POST /steer` arc from A to B. The head travels on a quadratic
 * curve across [start, end]; the tail follows and the whole trail fades out.
 */
export const SteerArc: React.FC<{
  a?: Pt;
  b?: Pt;
  start: number;
  end: number;
  bend?: number;
  color?: string;
  width?: number;
  label?: string;
  labelSize?: number;
  labelAt?: number;
  hold?: number;
}> = ({ a, b, start, end, bend = -0.22, color = C.amber, width = 5, label, labelSize = 26, labelAt = 0.5, hold = 16 }) => {
  const f = useCurrentFrame();
  if (!a || !b || f < start - 1 || f > end + hold + 12) return null;
  const head = interpolate(f, [start, end], [0, 1], { ...CLAMP, easing: Easing.bezier(0.5, 0, 0.2, 1) });
  const tail = interpolate(f, [start + (end - start) * 0.45, end + hold], [0, 1], { ...CLAMP, easing: EASE_IO });
  const life = fadeOut(f, end + hold - 4, 14);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy) || 1;
  const mx = (a.x + b.x) / 2 + (-dy / dist) * dist * bend;
  const my = (a.y + b.y) / 2 + (dx / dist) * dist * bend;
  const at = (t: number): Pt => {
    const u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * mx + t * t * b.x, y: u * u * a.y + 2 * u * t * my + t * t * b.y };
  };
  const N = 48;
  const pts: string[] = [];
  for (let i = 0; i <= N; i++) {
    const t = tail + ((head - tail) * i) / N;
    const p = at(t);
    pts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }
  const hp = at(head);
  const lp = at(labelAt);
  const impact = pulse(f, end, 2, 14);
  const labelIn = sp(f, start + 2, 18, 190);
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
        {head > tail + 0.001 ? (
          <>
            <polyline points={pts.join(" ")} fill="none" stroke={al(color, 0.1 * life)} strokeWidth={width * 7} strokeLinecap="round" strokeLinejoin="round" />
            <polyline points={pts.join(" ")} fill="none" stroke={al(color, 0.22 * life)} strokeWidth={width * 3.4} strokeLinecap="round" strokeLinejoin="round" />
            <polyline points={pts.join(" ")} fill="none" stroke={al(color, 0.95 * life)} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
            <polyline points={pts.join(" ")} fill="none" stroke={al("#fff7e0", 0.9 * life)} strokeWidth={width * 0.36} strokeLinecap="round" strokeLinejoin="round" />
          </>
        ) : null}
        {f <= end + 2 ? (
          <>
            <circle cx={hp.x} cy={hp.y} r={width * 5.5} fill={al(color, 0.16)} />
            <circle cx={hp.x} cy={hp.y} r={width * 2.8} fill={al(color, 0.4)} />
            <circle cx={hp.x} cy={hp.y} r={width * 1.3} fill="#fff7e0" />
          </>
        ) : null}
        {impact > 0 ? (
          <>
            <circle cx={b.x} cy={b.y} r={14 + (1 - impact) * 70} fill="none" stroke={al(color, 0.8 * impact)} strokeWidth={4} />
            <circle cx={b.x} cy={b.y} r={10 + (1 - impact) * 34} fill={al(color, 0.25 * impact)} />
          </>
        ) : null}
      </svg>
      {label ? (
        <div
          style={{
            position: "absolute",
            left: lp.x,
            top: lp.y,
            transform: `translate(-50%, -50%) scale(${0.94 + 0.06 * labelIn})`,
            opacity: Math.min(ramp(f, start + 2, 6), fadeOut(f, end + 3, 8)),
            fontFamily: MONO,
            fontWeight: 700,
            fontSize: labelSize,
            color: "#1a1002",
            background: color,
            padding: `${labelSize * 0.28}px ${labelSize * 0.7}px`,
            borderRadius: labelSize * 0.5,
            whiteSpace: "nowrap",
            boxShadow: `0 0 ${labelSize * 1.6}px ${al(color, 0.7)}, 0 10px 30px rgba(0,0,0,0.5)`,
          }}
        >
          {label}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};
