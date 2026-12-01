import { loadFont as loadInter } from "@remotion/google-fonts/Inter";
import { loadFont as loadMono } from "@remotion/google-fonts/JetBrainsMono";

const inter = loadInter("normal", {
  weights: ["400", "500", "600", "700", "800", "900"],
  subsets: ["latin"],
});
const mono = loadMono("normal", {
  weights: ["400", "500", "700"],
  subsets: ["latin"],
});

export const SANS = `${inter.fontFamily}, system-ui, sans-serif`;
export const MONO = `${mono.fontFamily}, ui-monospace, monospace`;

// Palette mirrors the Tailwind classes used by apps/backseat and packages/ui.
export const C = {
  stage: "#070A12",
  stage2: "#0B1120",
  app: "#07090f",
  card: "#0d111b",
  header: "#090c14",
  s950: "#020617",
  s900: "#0f172a",
  s800: "#1e293b",
  s700: "#334155",
  s600: "#475569",
  s500: "#64748b",
  s400: "#94a3b8",
  s300: "#cbd5e1",
  s200: "#e2e8f0",
  s100: "#f1f5f9",
  white: "#ffffff",
  amber: "#F59E0B",
  amber400: "#fbbf24",
  amber300: "#fcd34d",
  amber200: "#fde68a",
  emerald: "#10B981",
  emerald600: "#059669",
  emerald400: "#34d399",
  emerald300: "#6ee7b7",
  emerald200: "#a7f3d0",
  sky: "#38BDF8",
  sky300: "#7dd3fc",
  sky500: "#0ea5e9",
  sky600: "#0284c7",
  rose: "#F43F5E",
  rose400: "#fb7185",
  rose300: "#fda4af",
  rose200: "#fecdd3",
  indigo: "#6366f1",
  indigo300: "#a5b4fc",
  indigo200: "#c7d2fe",
  fuchsia: "#d946ef",
  fuchsia300: "#f0abfc",
  fuchsia50: "#fdf4ff",
  // Boat OAuth consent screen (packages/boat-core simulator HTML)
  consentCard: "#111520",
  consentBorder: "#262e42",
  consentRow: "#0c1018",
  consentRowBorder: "#1f2738",
  consentAllow: "#3b82f6",
  consentCancel: "#1e2536",
};

/** hex + alpha → rgba() */
export const al = (hex: string, a: number): string => {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
};
