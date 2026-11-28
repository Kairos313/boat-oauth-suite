import type { DiffLine } from "./types.ts";

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

/** Pairs each run of deletions with the run of additions that follows it, side by side. */
export function buildSplitRows(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.type === "context") {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.type === "del") dels.push(lines[i++]!);
    while (i < lines.length && lines[i]!.type === "add") adds.push(lines[i++]!);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}

export interface IntralineRange {
  /** Characters shared at the start of both lines. */
  prefix: number;
  /** Characters shared at the end of both lines. */
  suffix: number;
}

/** Common prefix/suffix of a replaced line pair, so only the edited middle is emphasized. */
export function intralineRange(a: string, b: string): IntralineRange | null {
  const max = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < max && a.charCodeAt(prefix) === b.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < max - prefix && a.charCodeAt(a.length - 1 - suffix) === b.charCodeAt(b.length - 1 - suffix)) suffix++;
  // Emphasis only helps when the lines are mostly alike.
  if (prefix + suffix < Math.max(a.length, b.length) * 0.3) return null;
  return { prefix, suffix };
}
