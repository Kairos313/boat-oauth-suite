#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// Procedural sound design for the Backseat demo films.
//
// Zero dependencies. Reads the exact beat sheets the pictures are animated
// from (src/beats.ts) and synthesises a stereo 44.1 kHz / 16-bit PCM WAV per
// film, so every click, chime and chord lands on the frame it belongs to.
//
//   node scripts/score-sfx.mjs            → all five films
//   node scripts/score-sfx.mjs XHook      → one film (by composition id)
// ─────────────────────────────────────────────────────────────────────────────
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL, FPS } from "../src/beats.ts";

const SR = 44100;
const TAU = Math.PI * 2;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "out", "audio");

// ── Deterministic noise ─────────────────────────────────────────────────────
const makeRng = (seed) => {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0xffffffff;
  };
};

const dB = (d) => Math.pow(10, d / 20);
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const sec = (frame) => frame / FPS;

// ── Stereo bus ──────────────────────────────────────────────────────────────
class Bus {
  constructor(seconds) {
    this.n = Math.ceil(seconds * SR);
    this.L = new Float32Array(this.n);
    this.R = new Float32Array(this.n);
  }
  /** Mix a mono buffer at time t (s) with gain and equal-power pan (-1..1). */
  add(buf, t, gain = 1, pan = 0) {
    const start = Math.round(t * SR);
    const a = (pan + 1) * (Math.PI / 4);
    const gl = Math.cos(a) * gain;
    const gr = Math.sin(a) * gain;
    for (let i = 0; i < buf.length; i++) {
      const j = start + i;
      if (j < 0) continue;
      if (j >= this.n) break;
      this.L[j] += buf[i] * gl;
      this.R[j] += buf[i] * gr;
    }
  }
  addStereo(l, r, t, gain = 1) {
    const start = Math.round(t * SR);
    for (let i = 0; i < l.length; i++) {
      const j = start + i;
      if (j < 0) continue;
      if (j >= this.n) break;
      this.L[j] += l[i] * gain;
      this.R[j] += r[i] * gain;
    }
  }
}

// ── Filters ─────────────────────────────────────────────────────────────────
const onePoleLP = (buf, hz) => {
  const a = 1 - Math.exp((-TAU * hz) / SR);
  let y = 0;
  for (let i = 0; i < buf.length; i++) {
    y += a * (buf[i] - y);
    buf[i] = y;
  }
  return buf;
};
const onePoleHP = (buf, hz) => {
  const a = 1 - Math.exp((-TAU * hz) / SR);
  let y = 0;
  for (let i = 0; i < buf.length; i++) {
    y += a * (buf[i] - y);
    buf[i] = buf[i] - y;
  }
  return buf;
};
/** State-variable band-pass with a per-sample centre frequency. */
const sweptBP = (buf, hzAt, q = 1.2) => {
  let low = 0;
  let band = 0;
  for (let i = 0; i < buf.length; i++) {
    const f = 2 * Math.sin((Math.PI * Math.min(hzAt(i / buf.length), SR / 6)) / SR);
    low += f * band;
    const high = buf[i] - low - band / q;
    band += f * high;
    buf[i] = band;
  }
  return buf;
};

// ── Voices (all return mono Float32Array unless noted) ──────────────────────

/** Crisp tactile UI click: short filtered noise + sine transient. */
const click = ({ heavy = 0, seed = 1 } = {}) => {
  const n = Math.round(SR * (heavy ? 0.11 : 0.06));
  const out = new Float32Array(n);
  const rnd = makeRng(seed * 7919 + 13);
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) noise[i] = (rnd() * 2 - 1) * Math.exp(-i / (SR * 0.0045));
  onePoleHP(noise, 2200);
  onePoleLP(noise, 9000);
  let ph = 0;
  let ph2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = 1900 * Math.exp(-t * 38) + 720;
    ph += (TAU * f) / SR;
    const body = Math.sin(ph) * Math.exp(-t * 95) * 0.55;
    ph2 += (TAU * (150 * Math.exp(-t * 22) + 62)) / SR;
    const thump = heavy ? Math.sin(ph2) * Math.exp(-t * 34) * 0.85 : 0;
    out[i] = noise[i] * 0.6 + body + thump;
  }
  return out;
};

/** Smooth soft air-whoosh (stereo): band-passed noise with a moving centre. */
const whoosh = ({ dur = 0.5, seed = 2, long = 0 } = {}) => {
  const d = long ? dur * 2.2 : dur;
  const n = Math.round(SR * d);
  const rnd = makeRng(seed * 104729 + 7);
  const src = new Float32Array(n);
  for (let i = 0; i < n; i++) src[i] = rnd() * 2 - 1;
  const bp = sweptBP(src, (p) => 260 + 2300 * Math.sin(Math.PI * Math.pow(p, 0.8)) ** 2, 0.9);
  onePoleLP(bp, 5200);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const env = Math.sin(Math.PI * p) ** 2.2;
    const pan = (p - 0.5) * 1.3;
    const a = (clamp01((pan + 1) / 2)) * (Math.PI / 2);
    l[i] = bp[i] * env * Math.cos(a);
    r[i] = bp[i] * env * Math.sin(a);
  }
  return { l, r };
};

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31, 33];

/** Ascending crystalline chime pop. */
const chime = ({ root = 110, step = 0, sour = 0 } = {}) => {
  const semis = PENTA[Math.min(step, PENTA.length - 1)] + (sour ? (step % 2 ? 1 : -1) * 0.5 : 0);
  const f0 = root * 4 * Math.pow(2, semis / 12);
  const n = Math.round(SR * 0.62);
  const out = new Float32Array(n);
  const partials = [
    [1, 1, 5.5],
    [2, 0.36, 8],
    [3.01, 0.14, 12],
    [4.2, 0.07, 16],
    ...(sour ? [[1.06, 0.35, 9]] : []),
  ];
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const att = 1 - Math.exp(-t * 900);
    let s = 0;
    for (const [m, a, d] of partials) s += Math.sin(TAU * f0 * m * t) * a * Math.exp(-t * d);
    out[i] = s * att * 0.5;
  }
  return out;
};

/** Soft rounded UI pop for events arriving. */
const blip = ({ root = 110, step = 0 } = {}) => {
  const n = Math.round(SR * 0.16);
  const out = new Float32Array(n);
  const base = root * 4 * Math.pow(2, PENTA[step % 6] / 12);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = base * (1 + 0.5 * (1 - Math.exp(-t * 60)));
    ph += (TAU * f) / SR;
    out[i] = (Math.sin(ph) + 0.25 * Math.sin(2 * ph)) * (1 - Math.exp(-t * 500)) * Math.exp(-t * 26) * 0.5;
  }
  return out;
};

/** Tension pulse tick for countdowns; tension 0..1 raises pitch and weight. */
const tick = ({ tension = 0, seed = 3 } = {}) => {
  const n = Math.round(SR * 0.13);
  const out = new Float32Array(n);
  const f = 880 + 760 * tension;
  const rnd = makeRng(seed * 31 + 5);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const hi = Math.sin(TAU * f * t) * Math.exp(-t * 70);
    const lo = Math.sin(TAU * (190 - 60 * t * 8) * t) * Math.exp(-t * 30) * (0.25 + 0.7 * tension);
    const nz = (rnd() * 2 - 1) * Math.exp(-t * 600) * 0.18;
    out[i] = (hi * 0.5 + lo * 0.6 + nz) * (1 - Math.exp(-t * 2000));
  }
  return out;
};

/** Veto alarm: two soft, rounded pulses — urgent but never harsh. */
const alarm = ({ tension = 0.5 } = {}) => {
  const n = Math.round(SR * 0.36);
  const out = new Float32Array(n);
  const f = 494 * (1 + 0.26 * tension);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const k = t < 0.15 ? t / 0.15 : (t - 0.18) / 0.15;
    const on = t < 0.15 || (t >= 0.18 && t < 0.33);
    const env = on ? Math.sin(Math.PI * clamp01(k)) ** 0.7 : 0;
    const ff = t < 0.15 ? f : f * 1.335;
    const s = Math.sin(TAU * ff * t) + 0.3 * Math.sin(TAU * ff * 2 * t) + 0.12 * Math.sin(TAU * ff * 3 * t);
    out[i] = s * env * 0.42;
  }
  onePoleLP(out, 3200);
  return out;
};

/** Low impact for slams and shield hits. */
const thud = ({ seed = 4 } = {}) => {
  const n = Math.round(SR * 0.45);
  const out = new Float32Array(n);
  const rnd = makeRng(seed * 911 + 3);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += (TAU * (46 + 74 * Math.exp(-t * 24))) / SR;
    const body = Math.sin(ph) * Math.exp(-t * 9.5);
    const nz = (rnd() * 2 - 1) * Math.exp(-t * 180) * 0.3;
    out[i] = (body + nz) * (1 - Math.exp(-t * 1500)) * 0.9;
  }
  onePoleLP(out, 1400);
  return out;
};

/** Rising electrical sweep for the steer arc travelling. */
const zap = ({ dur = 0.6, seed = 5 } = {}) => {
  const n = Math.round(SR * dur);
  const out = new Float32Array(n);
  const rnd = makeRng(seed * 4409 + 1);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const f = 260 * Math.pow(6.2, p);
    ph += (TAU * f) / SR;
    const trem = 0.7 + 0.3 * Math.sin(TAU * 34 * (i / SR));
    const env = Math.sin(Math.PI * Math.pow(p, 0.7)) ** 1.4;
    out[i] = (Math.sin(ph) * 0.5 + Math.sin(ph * 2.01) * 0.2 + (rnd() * 2 - 1) * 0.12 * p) * env * trem * 0.5;
  }
  onePoleLP(out, 5200);
  return out;
};

/** Tension riser: noise + tone climbing into the downbeat. */
const riser = ({ dur = 1, seed = 6, root = 110 } = {}) => {
  const n = Math.round(SR * dur);
  const rnd = makeRng(seed * 6007 + 11);
  const nz = new Float32Array(n);
  for (let i = 0; i < n; i++) nz[i] = rnd() * 2 - 1;
  sweptBP(nz, (p) => 300 + 3600 * p * p, 1.6);
  const out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    ph += (TAU * root * 2 * Math.pow(2, p * 1.0)) / SR;
    const env = Math.pow(p, 1.9) * (1 - Math.pow(clamp01((p - 0.97) / 0.03), 2));
    out[i] = (nz[i] * 0.55 + Math.sin(ph) * 0.22 + Math.sin(ph * 1.5) * 0.1) * env * 0.5;
  }
  return out;
};

/** Satisfying resonant warm chord hit (stereo, with a long tail). */
const chord = ({ root = 110, big = 0, bright = 0 } = {}) => {
  const dur = big ? 3.4 : 2.1;
  const n = Math.round(SR * dur);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  // add9 voicing over the root: R, 5, R', M3', 5', 9'
  const notes = [0.5, 1, 1.5, 2, 2.52, 3, 4.49, ...(bright || big ? [6, 8] : [])];
  const decay = big ? 1.25 : 1.9;
  notes.forEach((m, k) => {
    const f = root * m;
    const amp = (k === 0 ? 0.9 : 0.55) / Math.pow(Math.max(1, m), 0.55);
    const det = 1 + 0.0028 * (k % 2 ? 1 : -1);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const env = (1 - Math.exp(-t * 180)) * Math.exp(-t * decay * (1 + m * 0.06));
      // warm additive saw-ish tone: a few soft harmonics
      const a1 = TAU * f * t;
      const a2 = TAU * f * det * t;
      const toneL = Math.sin(a1) + 0.32 * Math.sin(2 * a1) + 0.12 * Math.sin(3 * a1);
      const toneR = Math.sin(a2) + 0.32 * Math.sin(2 * a2) + 0.12 * Math.sin(3 * a2);
      l[i] += toneL * env * amp * 0.16;
      r[i] += toneR * env * amp * 0.16;
    }
  });
  // soft felt transient
  const rnd = makeRng(4242 + Math.round(root));
  for (let i = 0; i < Math.round(SR * 0.05); i++) {
    const v = (rnd() * 2 - 1) * Math.exp(-i / (SR * 0.008)) * 0.12;
    l[i] += v;
    r[i] += v;
  }
  onePoleLP(l, 6500);
  onePoleLP(r, 6500);
  return { l, r };
};

/** Warm dark ambient sub-pad (stereo), around −22 dB. */
const pad = ({ root = 110, dur, minor = 0 }) => {
  const n = Math.round(SR * dur);
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  const third = minor ? 2.378 : 2.52;
  const voices = [
    [0.5, 0.95, 0.07],
    [1, 0.7, 0.11],
    [1.5, 0.34, 0.09],
    [2, 0.22, 0.13],
    [third, 0.13, 0.17],
    [3, 0.07, 0.19],
  ];
  voices.forEach(([m, amp, lfoHz], k) => {
    const f = root * m;
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const lfo = 0.72 + 0.28 * Math.sin(TAU * lfoHz * t + k * 1.7);
      const dl = Math.sin(TAU * f * 0.9985 * t + k);
      const dr = Math.sin(TAU * f * 1.0015 * t + k * 2.1);
      l[i] += dl * amp * lfo;
      r[i] += dr * amp * lfo;
    }
  });
  // faint air
  const rnd = makeRng(977 + Math.round(root));
  const air = new Float32Array(n);
  for (let i = 0; i < n; i++) air[i] = rnd() * 2 - 1;
  onePoleLP(air, 900);
  onePoleHP(air, 180);
  const fadeIn = 0.9;
  const fadeOut = 1.6;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = clamp01(t / fadeIn) ** 1.5 * clamp01((dur - t) / fadeOut) ** 1.5;
    l[i] = (l[i] * 0.2 + air[i] * 0.22) * env;
    r[i] = (r[i] * 0.2 + air[(i + 977) % n] * 0.22) * env;
  }
  onePoleLP(l, 1800);
  onePoleLP(r, 1800);
  return { l, r };
};

// ── Reverb send (Schroeder: 4 combs + 2 all-passes per channel) ─────────────
const reverb = (input, spread = 0) => {
  const n = input.length;
  const out = new Float32Array(n);
  const combs = [1557, 1617, 1491, 1422].map((d) => d + spread);
  const fb = 0.8;
  for (const d of combs) {
    const buf = new Float32Array(d);
    let idx = 0;
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const y = buf[idx];
      lp = y * 0.72 + lp * 0.28;
      buf[idx] = input[i] + lp * fb;
      idx = (idx + 1) % d;
      out[i] += y * 0.25;
    }
  }
  for (const d of [225 + spread, 556 + spread]) {
    const buf = new Float32Array(d);
    let idx = 0;
    for (let i = 0; i < n; i++) {
      const b = buf[idx];
      const x = out[i];
      buf[idx] = x + b * 0.5;
      out[i] = b - x * 0.5;
      idx = (idx + 1) % d;
    }
  }
  return out;
};

// ── WAV writer ──────────────────────────────────────────────────────────────
const writeWav = (file, L, R) => {
  const n = L.length;
  const data = Buffer.alloc(44 + n * 4);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + n * 4, 4);
  data.write("WAVE", 8);
  data.write("fmt ", 12);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); // PCM
  data.writeUInt16LE(2, 22); // stereo
  data.writeUInt32LE(SR, 24);
  data.writeUInt32LE(SR * 4, 28);
  data.writeUInt16LE(4, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(n * 4, 40);
  const rnd = makeRng(20261201);
  for (let i = 0; i < n; i++) {
    // TPDF dither
    const dl = (rnd() - rnd()) / 32768;
    const dr = (rnd() - rnd()) / 32768;
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] + dl)) * 32767), 44 + i * 4);
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] + dr)) * 32767), 46 + i * 4);
  }
  fs.writeFileSync(file, data);
};

// ── Score one film from its beat sheet ──────────────────────────────────────
// Effects sit clearly above the −22 dB pad but stay soft: nothing peaks past −3 dBFS.
const LEVEL = {
  click: dB(-4.5),
  whoosh: dB(-7.5),
  chime: dB(-7.5),
  blip: dB(-9),
  tick: dB(-6.5),
  alarm: dB(-8),
  thud: dB(-4.5),
  zap: dB(-7.5),
  riser: dB(-8),
  chord: dB(-2),
  keys: dB(-18),
  counter: dB(-18),
};
const PAD_GAIN = dB(-22) / 0.33; // pad voice peaks ≈ 0.33 before gain → ≈ −22 dBFS
const SEND = { chime: 0.5, chord: 0.45, blip: 0.3, tick: 0.12, alarm: 0.2, click: 0.08, zap: 0.3, whoosh: 0.15, thud: 0.18, riser: 0.2, keys: 0.05, counter: 0.1 };

const score = ({ beats, sfx }) => {
  const dur = beats.duration / FPS;
  const dry = new Bus(dur);
  const send = new Bus(dur);
  const root = sfx.root;
  const width = beats.width;

  const place = (type, buf, t, gain, pan = 0) => {
    const g = LEVEL[type] * gain;
    if (buf.l) {
      dry.addStereo(buf.l, buf.r, t, g);
      send.addStereo(buf.l, buf.r, t, g * SEND[type]);
    } else {
      dry.add(buf, t, g, pan);
      send.add(buf, t, g * SEND[type], pan);
    }
  };

  sfx.cues.forEach((c, i) => {
    const t = sec(c.f);
    const g = c.gain ?? 1;
    const pan = ((i * 37) % 9) / 9 - 0.5; // gentle deterministic stereo spread
    switch (c.type) {
      case "click":
        place("click", click({ heavy: c.heavy, seed: i + 1 }), t, g, pan * 0.3);
        break;
      case "whoosh":
        place("whoosh", whoosh({ seed: i + 1, long: c.long }), t - 0.12, g);
        break;
      case "chime":
        place("chime", chime({ root, step: c.step ?? 0, sour: c.sour }), t, g, pan * 0.9);
        break;
      case "blip":
        place("blip", blip({ root, step: c.step ?? i }), t, g, pan * 0.6);
        break;
      case "tick":
        place("tick", tick({ tension: c.tension ?? 0, seed: i + 1 }), t, g, pan * 0.2);
        break;
      case "alarm":
        place("alarm", alarm({ tension: c.tension ?? 0.5 }), t, g, 0);
        break;
      case "thud":
        place("thud", thud({ seed: i + 1 }), t, g, 0);
        break;
      case "zap":
        place("zap", zap({ dur: Math.max(0.25, sec(c.to - c.f)), seed: i + 1 }), t, g, width > 1500 ? 0.15 : 0);
        break;
      case "riser":
        place("riser", riser({ dur: Math.max(0.3, sec(c.to - c.f)), seed: i + 1, root }), t, g, 0);
        break;
      case "chord":
        place("chord", chord({ root, big: c.big, bright: c.bright }), t, g);
        break;
      case "keys": {
        // one soft keystroke per typed burst, humanised but deterministic
        const rnd = makeRng(i * 613 + 17);
        for (let k = 0; k < c.n; k++) {
          const tk = t + ((k + rnd() * 0.5) / c.n) * sec(c.to - c.f);
          const key = click({ seed: i * 100 + k });
          onePoleHP(key, 3200);
          place("keys", key, tk, g * (0.7 + 0.6 * rnd()), (rnd() - 0.5) * 0.5);
        }
        break;
      }
      case "counter": {
        // soft rising ticks while a number counts up
        const span = sec(c.to - c.f);
        const steps = Math.max(6, Math.round(span * 14));
        for (let k = 0; k < steps; k++) {
          const p = k / (steps - 1);
          const tk = t + span * (0.5 - 0.5 * Math.cos(Math.PI * p)); // matches the eased count
          const tone = new Float32Array(Math.round(SR * 0.05));
          const f = root * 8 * Math.pow(2, p * 0.75);
          for (let s = 0; s < tone.length; s++) {
            const tt = s / SR;
            tone[s] = Math.sin(TAU * f * tt) * Math.exp(-tt * 90) * (1 - Math.exp(-tt * 3000));
          }
          place("counter", tone, tk, g, (p - 0.5) * 0.5);
        }
        break;
      }
      default:
        throw new Error(`Unknown SFX type "${c.type}" in ${beats.id}`);
    }
  });

  // Master: pad + dry + reverb return → gentle soft-clip → fades.
  const p = pad({ root, dur, minor: beats.id === "ChaosKillSwitch" || beats.id === "ArchitectureTeardown" ? 1 : 0 });
  const wetL = reverb(send.L, 0);
  const wetR = reverb(send.R, 23);
  const L = new Float32Array(dry.n);
  const R = new Float32Array(dry.n);
  const fadeN = Math.round(SR * 0.35);
  const socialGain = dB(6);
  let peak = 0;
  for (let i = 0; i < dry.n; i++) {
    let l = (p.l[i] * PAD_GAIN + dry.L[i] + wetL[i] * 0.55) * socialGain;
    let r = (p.r[i] * PAD_GAIN + dry.R[i] + wetR[i] * 0.55) * socialGain;
    l = Math.tanh(l * 1.15) / 1.15;
    r = Math.tanh(r * 1.15) / 1.15;
    const edge = Math.min(1, i / (SR * 0.02), (dry.n - 1 - i) / fadeN);
    L[i] = l * edge;
    R[i] = r * edge;
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  // Social-feed ready ceiling at −1.5 dBFS without clipping.
  const ceiling = dB(-1.5);
  if (peak > ceiling) {
    const k = ceiling / peak;
    for (let i = 0; i < dry.n; i++) {
      L[i] *= k;
      R[i] *= k;
    }
    peak = ceiling;
  }
  let sum = 0;
  for (let i = 0; i < dry.n; i++) sum += L[i] * L[i] + R[i] * R[i];
  const rms = Math.sqrt(sum / (dry.n * 2));
  const file = path.join(OUT_DIR, `${beats.file}.wav`);
  writeWav(file, L, R);
  console.log(
    `${beats.file}.wav  ${dur.toFixed(2)}s  cues=${String(sfx.cues.length).padStart(2)}  peak=${(20 * Math.log10(peak)).toFixed(1)} dBFS  rms=${(20 * Math.log10(rms)).toFixed(1)} dBFS`
  );
};

fs.mkdirSync(OUT_DIR, { recursive: true });
const only = process.argv[2];
for (const film of ALL) {
  if (only && film.beats.id !== only) continue;
  score(film);
}
