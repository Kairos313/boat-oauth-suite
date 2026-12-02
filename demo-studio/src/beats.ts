// ─────────────────────────────────────────────────────────────────────────────
// BEAT SHEETS — single source of truth for every frame number.
//
// Each composition imports its named frame constants from here, and
// scripts/score-sfx.mjs imports the same file to place every sound on the
// exact frame the picture changes. Keep this file free of TypeScript-only
// syntax: Node imports it directly (type stripping).
// ─────────────────────────────────────────────────────────────────────────────

export const FPS = 30;

// ── 01 · Flagship launch film · 35s · 1920×1080 ─────────────────────────────
export const V1 = {
  id: "Flagship",
  file: "01-backseat-flagship-launch",
  width: 1920,
  height: 1080,
  duration: 1050,

  // Cold open (0–3s)
  OPEN_LINE1: 3,
  OPEN_LINE2: 20,
  OPEN_TAG: 50,
  OPEN_OUT: 80,

  // Act 1 — OAuth PKCE & $0 spend (3–9s)
  A1_IN: 90,
  A1_SCOPE_FIRST: 108,
  A1_SCOPE_STAGGER: 7,
  A1_STRIKE_FIRST: 152,
  A1_STRIKE_STAGGER: 9,
  A1_PILL: 186,
  A1_CLICK_ALLOW: 234,
  A1_GRANTED: 240,
  A1_OUT: 258,

  // Act 2 — Host Studio goes live (9–17s)
  A2_IN: 270,
  A2_CLICK_GOLIVE: 334,
  A2_LIVE: 350,
  A2_EV_PROMPT: 360,
  A2_COUNT_START: 366,
  A2_EV_AGENT1: 384,
  A2_TOOL_READ: 410,
  A2_EV_AGENT2: 432,
  A2_TOOL_WRITE: 456,
  A2_TOOL_BASH: 470,
  A2_COUNT_END: 486,
  A2_OUT: 498,

  // Act 3 — split-screen crowd steer hijack (17–26s)
  A3_IN: 510,
  A3_TYPE_START: 528,
  A3_TYPE_END: 572,
  A3_CLICK_PITCH: 586,
  A3_RACE_START: 592,
  A3_TICK3: 600,
  A3_TICK2: 630,
  A3_TICK1: 660,
  A3_RACE_END: 684,
  A3_ROUND_CLOSE: 690,
  A3_CLICK_DISPATCH: 708,
  A3_ARC_START: 710,
  A3_STEER_LAND: 730,
  A3_PIVOT: 742,
  A3_OUT: 770,

  // Act 4 — zero-leak allowlist shield (26–31s)
  A4_IN: 780,
  A4_RAW: 790,
  A4_FLAG: 814,
  A4_SHIELD_HIT: 842,
  A4_CLEAN: 856,
  A4_SCRUBBED: 884,
  A4_OUT: 920,

  // Finale lockup (31–35s)
  F_IN: 930,
  F_LOCKUP: 938,
  F_TAGLINE: 952,
  F_PILLS: 966,
  F_URL: 984,
  F_BOAT: 998,
};

// Chime ladder for the Act 3 vote race.
const V1_CHIMES = [596, 606, 616, 626, 636, 644, 652, 660, 668, 676, 684];

export const V1_SFX = {
  root: 110, // A2
  cues: [
    { f: V1.OPEN_LINE1, type: "whoosh", gain: 0.7 },
    { f: V1.OPEN_LINE2, type: "whoosh", gain: 0.5 },
    { f: V1.OPEN_TAG, type: "chime", step: 2, gain: 0.6 },
    { f: V1.A1_IN - 4, type: "whoosh" },
    ...[0, 1, 2, 3, 4].map((i) => ({
      f: V1.A1_SCOPE_FIRST + i * V1.A1_SCOPE_STAGGER,
      type: "chime",
      step: i,
      gain: 0.45,
    })),
    ...[0, 1, 2].map((i) => ({
      f: V1.A1_STRIKE_FIRST + i * V1.A1_STRIKE_STAGGER,
      type: "tick",
      tension: 0.1,
      gain: 0.6,
    })),
    { f: V1.A1_PILL, type: "chime", step: 7, gain: 0.8 },
    { f: V1.A1_CLICK_ALLOW, type: "click" },
    { f: V1.A1_GRANTED, type: "chord", gain: 0.55, bright: 1 },
    { f: V1.A2_IN - 4, type: "whoosh" },
    { f: V1.A2_CLICK_GOLIVE, type: "click", heavy: 1 },
    { f: V1.A2_LIVE, type: "chord", gain: 0.6 },
    { f: V1.A2_EV_PROMPT, type: "blip", gain: 0.5 },
    { f: V1.A2_EV_AGENT1, type: "blip", gain: 0.5 },
    { f: V1.A2_TOOL_READ, type: "tick", tension: 0, gain: 0.5 },
    { f: V1.A2_EV_AGENT2, type: "blip", gain: 0.5 },
    { f: V1.A2_TOOL_WRITE, type: "tick", tension: 0, gain: 0.5 },
    { f: V1.A2_TOOL_BASH, type: "tick", tension: 0, gain: 0.5 },
    { f: V1.A2_COUNT_START, to: V1.A2_COUNT_END, type: "counter", gain: 0.5 },
    { f: V1.A3_IN - 4, type: "whoosh" },
    { f: V1.A3_TYPE_START, to: V1.A3_TYPE_END, type: "keys", n: 22 },
    { f: V1.A3_CLICK_PITCH, type: "click" },
    ...V1_CHIMES.map((f, i) => ({ f, type: "chime", step: i, gain: 0.55 })),
    { f: V1.A3_TICK3, type: "tick", tension: 0.3 },
    { f: V1.A3_TICK2, type: "tick", tension: 0.55 },
    { f: V1.A3_TICK1, type: "tick", tension: 0.8 },
    { f: V1.A3_ROUND_CLOSE, type: "tick", tension: 1, gain: 1.1 },
    { f: V1.A3_CLICK_DISPATCH, type: "click", heavy: 1 },
    { f: V1.A3_ARC_START, to: V1.A3_STEER_LAND, type: "zap" },
    { f: V1.A3_STEER_LAND, type: "chord", gain: 1, bright: 1 },
    { f: V1.A3_PIVOT, type: "blip", gain: 0.6 },
    { f: V1.A4_IN - 4, type: "whoosh" },
    { f: V1.A4_FLAG, type: "tick", tension: 0.9, gain: 0.8 },
    { f: V1.A4_FLAG + 8, type: "tick", tension: 1, gain: 0.8 },
    { f: V1.A4_SHIELD_HIT, type: "thud" },
    { f: V1.A4_CLEAN, type: "chime", step: 5, gain: 0.7 },
    { f: V1.A4_SCRUBBED, type: "chime", step: 9, gain: 0.8 },
    { f: V1.F_IN - 6, type: "whoosh", gain: 1.1 },
    { f: V1.F_LOCKUP, type: "chord", gain: 1.15, big: 1 },
    { f: V1.F_PILLS, type: "chime", step: 4, gain: 0.5 },
    { f: V1.F_URL, type: "chime", step: 6, gain: 0.5 },
    { f: V1.F_BOAT, type: "chime", step: 9, gain: 0.55 },
  ],
};

// ── 02 · X muted-autoplay hook · 15s · 1920×1080 ────────────────────────────
export const V2 = {
  id: "XHook",
  file: "02-backseat-x-autoplay-hook",
  width: 1920,
  height: 1080,
  duration: 450,

  TITLE_HIT: 0,
  TITLE_UNDERLINE: 6,
  TITLE_DOCK: 34,
  RACE_IN: 40,
  RACE_START: 62,
  LEAD_CHANGE_1: 104,
  LEAD_CHANGE_2: 156,
  TICK3: 150,
  TICK2: 180,
  TICK1: 210,
  RACE_LOCK: 240,
  STEER_FLASH: 252,
  STEER_LAND: 266,
  PIVOT: 276,
  BADGES_IN: 318,
  BADGE_1: 326,
  BADGE_2: 340,
  SCOPE_FIRST: 350,
  SCOPE_STAGGER: 4,
  END_IN: 390,
  END_LOCKUP: 398,
  END_URL: 414,
};

const V2_CHIMES = [66, 76, 86, 96, 104, 114, 124, 134, 144, 156, 166, 178, 190, 202, 214, 226, 236];

export const V2_SFX = {
  root: 98, // G2
  cues: [
    { f: V2.TITLE_HIT, type: "chord", gain: 0.9, bright: 1 },
    { f: V2.TITLE_UNDERLINE, type: "whoosh", gain: 0.6 },
    { f: V2.TITLE_DOCK - 2, type: "whoosh" },
    ...V2_CHIMES.map((f, i) => ({ f, type: "chime", step: i % 12, gain: 0.5 })),
    { f: V2.LEAD_CHANGE_1, type: "blip", gain: 0.8 },
    { f: V2.LEAD_CHANGE_2, type: "blip", gain: 0.8 },
    { f: V2.TICK3, type: "tick", tension: 0.4 },
    { f: V2.TICK2, type: "tick", tension: 0.7 },
    { f: V2.TICK1, type: "tick", tension: 0.95 },
    { f: V2.RACE_LOCK, type: "tick", tension: 1, gain: 1.2 },
    { f: V2.RACE_LOCK, to: V2.STEER_FLASH, type: "riser" },
    { f: V2.STEER_FLASH, type: "thud", gain: 0.9 },
    { f: V2.STEER_FLASH, to: V2.STEER_LAND, type: "zap", gain: 1.1 },
    { f: V2.STEER_LAND, type: "chord", gain: 1.1, bright: 1 },
    { f: V2.PIVOT, type: "blip", gain: 0.6 },
    { f: V2.BADGES_IN - 4, type: "whoosh" },
    { f: V2.BADGE_1, type: "click", heavy: 1 },
    { f: V2.BADGE_2, type: "click", heavy: 1 },
    ...[0, 1, 2, 3, 4].map((i) => ({
      f: V2.SCOPE_FIRST + i * V2.SCOPE_STAGGER,
      type: "chime",
      step: i * 2,
      gain: 0.45,
    })),
    { f: V2.END_IN - 5, type: "whoosh", gain: 1.1 },
    { f: V2.END_LOCKUP, type: "chord", gain: 1.15, big: 1 },
    { f: V2.END_URL, type: "chime", step: 7, gain: 0.5 },
  ],
};

// ── 03 · Chaos vs. kill switch · 24s · 1920×1080 ────────────────────────────
export const V3 = {
  id: "ChaosKillSwitch",
  file: "03-backseat-chaos-vs-killswitch",
  width: 1920,
  height: 1080,
  duration: 720,

  UI_IN: 0,
  CALM_TYPE_START: 24,
  CALM_TYPE_END: 50,
  CALM_PITCH_LAND: 58,
  CALM_VOTES_START: 64,
  CALM_VOTES_END: 140,
  TROLL_TYPE_START: 150,
  TROLL_TYPE_END: 192,
  TROLL_LAND: 200,
  EXPLODE_START: 206,
  TROLL_TAKES_LEAD: 246,
  EXPLODE_END: 296,
  VETO_OPEN: 300, // "Veto window 5s"
  VETO_4: 330,
  VETO_3: 360,
  VETO_2: 390,
  CLICK_VETO: 404,
  CLICK_PAUSE: 432,
  CLICK_INTERRUPT: 460,
  CALM_RETURN: 474,
  SHIELD_IN: 510,
  HEADLINE: 524,
  PILL_FIRST: 560,
  PILL_STAGGER: 9,
  END_TAG: 628,
};

const V3_CALM_CHIMES = [68, 82, 96, 110, 124, 138];
const V3_CHAOS_CHIMES = [208, 214, 220, 226, 232, 238, 244, 250, 256, 262, 268, 274, 280, 286, 292];

export const V3_SFX = {
  root: 87.31, // F2
  cues: [
    { f: V3.UI_IN + 2, type: "whoosh", gain: 0.7 },
    { f: V3.CALM_TYPE_START, to: V3.CALM_TYPE_END, type: "keys", n: 10 },
    { f: V3.CALM_PITCH_LAND, type: "blip", gain: 0.7 },
    ...V3_CALM_CHIMES.map((f, i) => ({ f, type: "chime", step: i, gain: 0.45 })),
    { f: V3.TROLL_TYPE_START, to: V3.TROLL_TYPE_END, type: "keys", n: 24, gain: 1.2 },
    { f: V3.TROLL_LAND, type: "thud", gain: 0.6 },
    { f: V3.EXPLODE_START, to: V3.VETO_OPEN, type: "riser", gain: 1.1 },
    ...V3_CHAOS_CHIMES.map((f, i) => ({ f, type: "chime", step: i, gain: 0.5, sour: 1 })),
    { f: V3.TROLL_TAKES_LEAD, type: "thud", gain: 0.8 },
    { f: V3.VETO_OPEN, type: "alarm", tension: 0.5 },
    { f: V3.VETO_OPEN + 15, type: "tick", tension: 0.55, gain: 0.6 },
    { f: V3.VETO_4, type: "alarm", tension: 0.7 },
    { f: V3.VETO_4 + 15, type: "tick", tension: 0.75, gain: 0.7 },
    { f: V3.VETO_3, type: "alarm", tension: 0.85 },
    { f: V3.VETO_3 + 10, type: "tick", tension: 0.9, gain: 0.8 },
    { f: V3.VETO_3 + 20, type: "tick", tension: 0.95, gain: 0.8 },
    { f: V3.VETO_2, type: "alarm", tension: 1 },
    { f: V3.VETO_2 + 8, type: "tick", tension: 1, gain: 0.9 },
    { f: V3.CLICK_VETO, type: "click", heavy: 1, gain: 1.3 },
    { f: V3.CLICK_VETO, type: "thud", gain: 0.9 },
    { f: V3.CLICK_PAUSE, type: "click", heavy: 1, gain: 1.3 },
    { f: V3.CLICK_PAUSE, type: "thud", gain: 0.7 },
    { f: V3.CLICK_INTERRUPT, type: "click", heavy: 1, gain: 1.3 },
    { f: V3.CLICK_INTERRUPT, type: "thud", gain: 1 },
    { f: V3.CALM_RETURN, type: "whoosh", gain: 1.1, long: 1 },
    { f: V3.HEADLINE, type: "chord", gain: 1.15, big: 1 },
    ...[0, 1, 2, 3].map((i) => ({
      f: V3.PILL_FIRST + i * V3.PILL_STAGGER,
      type: "chime",
      step: i * 2 + 1,
      gain: 0.55,
    })),
    { f: V3.END_TAG, type: "chime", step: 9, gain: 0.5 },
  ],
};

// ── 04 · Architecture teardown · 28s · 1920×1080 ────────────────────────────
export const V4 = {
  id: "ArchitectureTeardown",
  file: "04-backseat-architecture-teardown",
  width: 1920,
  height: 1080,
  duration: 840,

  TITLE: 2,
  // Section A — node graph
  NODE_FIRST: 24,
  NODE_STAGGER: 34, // 5 nodes: 24, 58, 92, 126, 160
  PACKET_RUN: 196,
  FANOUT_START: 204,
  FANOUT_END: 286,
  A_OUT: 312,
  // Section B — packet inspector
  B_IN: 324,
  RAW_LINE_FIRST: 338,
  RAW_LINE_STAGGER: 5,
  SCAN_START: 408,
  SCAN_END: 474,
  GATE_HIT: 480,
  CLEAN_LINE_FIRST: 488,
  CLEAN_LINE_STAGGER: 7,
  B_STATS: 540,
  B_OUT: 584,
  // Section C — steer state machine
  C_IN: 596,
  STEER_REQ: 612,
  STEER_409: 638,
  FALLBACK_REQ: 664,
  FALLBACK_200: 690,
  BADGE_SCOPES: 712,
  BADGE_TESTS: 726,
  TESTS_DONE: 772,
  // Lockup
  END_IN: 786,
  END_LOCKUP: 794,
};

export const V4_SFX = {
  root: 73.42, // D2
  cues: [
    { f: V4.TITLE, type: "whoosh", gain: 0.7 },
    ...[0, 1, 2, 3, 4].map((i) => ({
      f: V4.NODE_FIRST + i * V4.NODE_STAGGER,
      type: "blip",
      gain: 0.75,
      step: i,
    })),
    ...[0, 1, 2, 3].map((i) => ({
      f: V4.NODE_FIRST + i * V4.NODE_STAGGER + 16,
      type: "tick",
      tension: 0.1 + i * 0.1,
      gain: 0.5,
    })),
    { f: V4.PACKET_RUN, to: V4.FANOUT_START + 10, type: "zap", gain: 0.7 },
    { f: V4.FANOUT_START, to: V4.FANOUT_END, type: "counter", gain: 0.6 },
    { f: V4.FANOUT_END, type: "chord", gain: 0.7 },
    { f: V4.B_IN - 6, type: "whoosh" },
    { f: V4.RAW_LINE_FIRST, to: V4.RAW_LINE_FIRST + 13 * V4.RAW_LINE_STAGGER, type: "keys", n: 14 },
    { f: V4.SCAN_START, to: V4.SCAN_END, type: "riser", gain: 0.6 },
    { f: V4.SCAN_START + 14, type: "tick", tension: 0.9, gain: 0.7 },
    { f: V4.SCAN_START + 36, type: "tick", tension: 1, gain: 0.7 },
    { f: V4.SCAN_START + 52, type: "tick", tension: 1, gain: 0.7 },
    { f: V4.GATE_HIT, type: "thud" },
    ...[0, 1, 2, 3, 4, 5].map((i) => ({
      f: V4.CLEAN_LINE_FIRST + i * V4.CLEAN_LINE_STAGGER,
      type: "chime",
      step: i,
      gain: 0.5,
    })),
    { f: V4.B_STATS, type: "chord", gain: 0.7, bright: 1 },
    { f: V4.C_IN - 6, type: "whoosh" },
    { f: V4.STEER_REQ, type: "click" },
    { f: V4.STEER_REQ, to: V4.STEER_REQ + 16, type: "zap", gain: 0.6 },
    { f: V4.STEER_409, type: "alarm", tension: 0.6, gain: 0.8 },
    { f: V4.FALLBACK_REQ, type: "click" },
    { f: V4.FALLBACK_REQ, to: V4.FALLBACK_REQ + 16, type: "zap", gain: 0.6 },
    { f: V4.FALLBACK_200, type: "chime", step: 7, gain: 0.8 },
    { f: V4.BADGE_SCOPES, type: "click", heavy: 1 },
    { f: V4.BADGE_TESTS, to: V4.TESTS_DONE, type: "counter", gain: 0.6 },
    { f: V4.TESTS_DONE, type: "chime", step: 11, gain: 0.8 },
    { f: V4.END_IN - 5, type: "whoosh", gain: 1.1 },
    { f: V4.END_LOCKUP, type: "chord", gain: 1.1, big: 1 },
  ],
};

// ── 05 · Vertical reel · 20s · 1080×1920 ────────────────────────────────────
export const V5 = {
  id: "VerticalReel",
  file: "05-backseat-vertical-reel",
  width: 1080,
  height: 1920,
  duration: 600,

  HOOK: 0,
  CARD_TOP_IN: 8,
  CARD_BOTTOM_IN: 16,
  EV_PROMPT: 26,
  EV_AGENT: 46,
  TOOL_READ: 70,
  TOOL_WRITE: 86,
  CAP_CROWD: 108,
  TYPE_START: 122,
  TYPE_END: 170,
  TAP_PITCH: 186,
  RACE_START: 194,
  CAP_VOTES: 200,
  TICK3: 240,
  TICK2: 270,
  TICK1: 300,
  RACE_END: 322,
  ROUND_CLOSE: 330,
  BEAM_START: 340,
  STEER_LAND: 360,
  PIVOT: 372,
  CAP_ZERO: 420,
  SPEND_PULSE: 428,
  END_IN: 480,
  END_LOCKUP: 490,
  END_GITHUB: 510,
  END_BOAT: 526,
};

const V5_CHIMES = [198, 208, 218, 228, 238, 248, 258, 268, 278, 288, 298, 308, 318];

export const V5_SFX = {
  root: 110, // A2
  cues: [
    { f: V5.HOOK, type: "chord", gain: 0.8, bright: 1 },
    { f: V5.CARD_TOP_IN, type: "whoosh", gain: 0.7 },
    { f: V5.CARD_BOTTOM_IN, type: "whoosh", gain: 0.6 },
    { f: V5.EV_PROMPT, type: "blip", gain: 0.5 },
    { f: V5.EV_AGENT, type: "blip", gain: 0.5 },
    { f: V5.TOOL_READ, type: "tick", tension: 0, gain: 0.5 },
    { f: V5.TOOL_WRITE, type: "tick", tension: 0, gain: 0.5 },
    { f: V5.CAP_CROWD, type: "whoosh", gain: 0.6 },
    { f: V5.TYPE_START, to: V5.TYPE_END, type: "keys", n: 22 },
    { f: V5.TAP_PITCH, type: "click" },
    ...V5_CHIMES.map((f, i) => ({ f, type: "chime", step: i % 12, gain: 0.55 })),
    { f: V5.TICK3, type: "tick", tension: 0.4 },
    { f: V5.TICK2, type: "tick", tension: 0.7 },
    { f: V5.TICK1, type: "tick", tension: 0.95 },
    { f: V5.ROUND_CLOSE, type: "tick", tension: 1, gain: 1.2 },
    { f: V5.ROUND_CLOSE, to: V5.BEAM_START, type: "riser", gain: 0.8 },
    { f: V5.BEAM_START, to: V5.STEER_LAND, type: "zap", gain: 1.1 },
    { f: V5.STEER_LAND, type: "chord", gain: 1.1, bright: 1 },
    { f: V5.PIVOT, type: "blip", gain: 0.6 },
    { f: V5.CAP_ZERO, type: "whoosh", gain: 0.6 },
    { f: V5.SPEND_PULSE, type: "chime", step: 7, gain: 0.8 },
    { f: V5.END_IN - 5, type: "whoosh", gain: 1.1 },
    { f: V5.END_LOCKUP, type: "chord", gain: 1.15, big: 1 },
    { f: V5.END_GITHUB, type: "chime", step: 5, gain: 0.5 },
    { f: V5.END_BOAT, type: "chime", step: 9, gain: 0.55 },
  ],
};

// ── 06 · Rewind X muted-autoplay hook · 15s · 1920×1080 ─────────────────────
export const V6 = {
  id: "RewindHook",
  file: "06-rewind-x-autoplay-hook",
  width: 1920,
  height: 1080,
  duration: 450,

  TITLE_HIT: 0,
  TITLE_UNDERLINE: 6,
  TITLE_DOCK: 34,
  STAGE_IN: 40,
  FAIL_PULSE: 62,
  SCRUB_CLICK: 112,
  DIFF_GREEN: 122,
  FORK_CLICK: 196,
  FORK_ARC_START: 202,
  FORK_ARC_LAND: 222,
  BRANCH_LIVE: 236,
  HARNESS_SWITCH: 256,
  BADGES_IN: 318,
  BADGE_1: 326,
  BADGE_2: 340,
  SCOPE_FIRST: 350,
  SCOPE_STAGGER: 4,
  END_IN: 390,
  END_LOCKUP: 398,
  END_URL: 414,
};

export const V6_SFX = {
  root: 110, // A2
  cues: [
    { f: V6.TITLE_HIT, type: "chord", gain: 0.9, bright: 1 },
    { f: V6.TITLE_UNDERLINE, type: "whoosh", gain: 0.6 },
    { f: V6.TITLE_DOCK - 2, type: "whoosh" },
    { f: V6.FAIL_PULSE, type: "alarm", tension: 0.55, gain: 0.65 },
    { f: V6.SCRUB_CLICK - 12, type: "whoosh", gain: 0.45 },
    { f: V6.SCRUB_CLICK, type: "click", heavy: 1 },
    { f: V6.DIFF_GREEN, type: "chime", step: 5, gain: 0.75 },
    { f: V6.DIFF_GREEN + 10, type: "chime", step: 7, gain: 0.55 },
    { f: V6.FORK_CLICK - 14, type: "riser", to: V6.FORK_CLICK, gain: 0.7 },
    { f: V6.FORK_CLICK, type: "click", heavy: 1, gain: 1.1 },
    { f: V6.FORK_ARC_START, to: V6.FORK_ARC_LAND, type: "zap", gain: 1.05 },
    { f: V6.FORK_ARC_LAND, type: "chord", gain: 1.05, bright: 1 },
    { f: V6.BRANCH_LIVE, type: "blip", step: 4, gain: 0.75 },
    { f: V6.HARNESS_SWITCH, type: "chime", step: 9, gain: 0.8 },
    { f: V6.BADGES_IN - 4, type: "whoosh" },
    { f: V6.BADGE_1, type: "click", heavy: 1 },
    { f: V6.BADGE_2, type: "click", heavy: 1 },
    ...[0, 1, 2, 3, 4].map((i) => ({
      f: V6.SCOPE_FIRST + i * V6.SCOPE_STAGGER,
      type: "chime",
      step: i * 2,
      gain: 0.45,
    })),
    { f: V6.END_IN - 5, type: "whoosh", gain: 1.1 },
    { f: V6.END_LOCKUP, type: "chord", gain: 1.15, big: 1 },
    { f: V6.END_URL, type: "chime", step: 7, gain: 0.5 },
  ],
};

// ── 07 · Multiverse X muted-autoplay hook · 15s · 1920×1080 ─────────────────
export const V7 = {
  id: "MultiverseHook",
  file: "07-multiverse-x-autoplay-hook",
  width: 1920,
  height: 1080,
  duration: 450,

  TITLE_HIT: 0,
  TITLE_UNDERLINE: 6,
  TITLE_DOCK: 34,
  STAGE_IN: 40,
  RACE_START: 54,
  TOOLS_1: 86,
  TOOLS_2: 118,
  KIMI_DONE: 152,
  CLAUDE_DONE: 174,
  CODEX_DONE: 184,
  CROWN_CLICK: 222,
  REAP_ARC_START: 226,
  REAP_ARC_LAND: 244,
  WINNER_HALO: 252,
  BADGES_IN: 318,
  BADGE_1: 326,
  BADGE_2: 340,
  HARNESS_FIRST: 348,
  HARNESS_STAGGER: 4,
  END_IN: 390,
  END_LOCKUP: 398,
  END_URL: 414,
};

const V7_TICKS = [64, 78, 92, 106, 120, 134, 146];

export const V7_SFX = {
  root: 123.47, // B2
  cues: [
    { f: V7.TITLE_HIT, type: "chord", gain: 0.9, bright: 1 },
    { f: V7.TITLE_UNDERLINE, type: "whoosh", gain: 0.6 },
    { f: V7.TITLE_DOCK - 2, type: "whoosh" },
    { f: V7.RACE_START, type: "blip", step: 0, gain: 0.65 },
    ...V7_TICKS.map((f, i) => ({ f, type: "tick", tension: 0.2 + i * 0.1, gain: 0.45 })),
    { f: V7.TOOLS_1, type: "chime", step: 2, gain: 0.45 },
    { f: V7.TOOLS_2, type: "chime", step: 4, gain: 0.5 },
    { f: V7.KIMI_DONE, type: "chime", step: 9, gain: 0.9 },
    { f: V7.CLAUDE_DONE, type: "chime", step: 6, gain: 0.65 },
    { f: V7.CODEX_DONE, type: "chime", step: 5, gain: 0.6 },
    { f: V7.CODEX_DONE + 10, to: V7.CROWN_CLICK, type: "riser", gain: 0.75 },
    { f: V7.CROWN_CLICK, type: "click", heavy: 1, gain: 1.2 },
    { f: V7.CROWN_CLICK, type: "thud", gain: 0.85 },
    { f: V7.REAP_ARC_START, to: V7.REAP_ARC_LAND, type: "zap", gain: 1.15 },
    { f: V7.REAP_ARC_LAND, type: "chord", gain: 1.1, bright: 1 },
    { f: V7.WINNER_HALO, type: "chime", step: 11, gain: 0.75 },
    { f: V7.BADGES_IN - 4, type: "whoosh" },
    { f: V7.BADGE_1, type: "click", heavy: 1 },
    { f: V7.BADGE_2, type: "click", heavy: 1 },
    ...[0, 1, 2, 3, 4, 5].map((i) => ({
      f: V7.HARNESS_FIRST + i * V7.HARNESS_STAGGER,
      type: "chime",
      step: i * 2,
      gain: 0.42,
    })),
    { f: V7.END_IN - 5, type: "whoosh", gain: 1.1 },
    { f: V7.END_LOCKUP, type: "chord", gain: 1.15, big: 1 },
    { f: V7.END_URL, type: "chime", step: 7, gain: 0.5 },
  ],
};

export const ALL = [
  { beats: V1, sfx: V1_SFX },
  { beats: V2, sfx: V2_SFX },
  { beats: V3, sfx: V3_SFX },
  { beats: V4, sfx: V4_SFX },
  { beats: V5, sfx: V5_SFX },
  { beats: V6, sfx: V6_SFX },
  { beats: V7, sfx: V7_SFX },
];
