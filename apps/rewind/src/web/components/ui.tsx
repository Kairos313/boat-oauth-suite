import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2, Lock } from "lucide-react";
import type { BoatScope } from "@suite/boat-core";

type Tone = "sky" | "emerald" | "rose" | "amber" | "zinc" | "violet";

const BADGE_TONES: Record<Tone, string> = {
  sky: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  emerald: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
  rose: "border-rose-500/30 bg-rose-500/10 text-rose-300",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  zinc: "border-zinc-700 bg-zinc-800/60 text-zinc-300",
  violet: "border-violet-500/30 bg-violet-500/10 text-violet-300",
};

export function Badge({
  tone = "zinc",
  children,
  title,
  className = "",
}: {
  tone?: Tone;
  children: ReactNode;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider ${BADGE_TONES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

const BUTTON_VARIANTS = {
  primary: "bg-sky-500 text-zinc-950 hover:bg-sky-400 disabled:bg-zinc-800 disabled:text-zinc-500",
  emerald: "bg-emerald-500 text-zinc-950 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500",
  ghost:
    "border border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800 disabled:text-zinc-600 disabled:hover:border-zinc-800 disabled:hover:bg-zinc-900",
  danger:
    "border border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 disabled:border-zinc-800 disabled:bg-zinc-900 disabled:text-zinc-600",
} as const;

export function Button({
  variant = "ghost",
  size = "sm",
  busy = false,
  icon,
  children,
  className = "",
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof BUTTON_VARIANTS;
  size?: "xs" | "sm" | "md";
  busy?: boolean;
  icon?: ReactNode;
}) {
  const sizing =
    size === "xs" ? "h-6 gap-1 px-2 text-[11px]" : size === "md" ? "h-9 gap-2 px-4 text-sm" : "h-7 gap-1.5 px-2.5 text-xs";
  return (
    <button
      type="button"
      disabled={disabled || busy}
      className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 disabled:cursor-not-allowed ${sizing} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/** Explains why an action is disabled: which consent-screen scope was left unticked, and how to grant it. */
export function ScopeHint({
  scopes,
  action,
  reauthHref,
  className = "",
}: {
  scopes: readonly BoatScope[];
  action: string;
  reauthHref: string;
  className?: string;
}) {
  if (scopes.length === 0) return null;
  return (
    <p
      data-testid="scope-hint"
      className={`flex items-start gap-1.5 text-[11px] leading-snug text-zinc-400 ${className}`}
    >
      <Lock className="mt-px h-3 w-3 shrink-0 text-amber-400/80" />
      <span>
        {action} needs{" "}
        {scopes.map((s, i) => (
          <span key={s}>
            {i > 0 && " + "}
            <code className="rounded bg-zinc-800 px-1 py-px font-mono text-[10px] text-amber-200">{s}</code>
          </span>
        ))}
        , which was unticked at sign-in.{" "}
        <a href={reauthHref} className="font-medium text-sky-400 underline-offset-2 hover:underline">
          Re-authorize
        </a>
      </span>
    </p>
  );
}

export function Panel({
  title,
  icon,
  actions,
  children,
  className = "",
  bodyClassName = "",
  testId,
}: {
  title: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  testId?: string;
}) {
  return (
    <section
      data-testid={testId}
      className={`flex min-h-0 flex-col overflow-hidden rounded-xl border border-zinc-800/80 bg-zinc-900/40 ${className}`}
    >
      <header className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 bg-zinc-900/60 px-3 py-1.5">
        <h2 className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-400">
          {icon}
          {title}
        </h2>
        {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
      </header>
      <div className={`min-h-0 flex-1 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function EmptyState({ title, detail, icon }: { title: string; detail?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 p-6 text-center">
      {icon && <div className="text-zinc-600">{icon}</div>}
      <p className="text-sm font-medium text-zinc-300">{title}</p>
      {detail && <p className="max-w-sm text-xs leading-relaxed text-zinc-500">{detail}</p>}
    </div>
  );
}

export function StateDot({ state }: { state: string | null }) {
  const color =
    state === "running"
      ? "bg-sky-400 animate-pulse"
      : state === "ready" || state === "idle"
        ? "bg-emerald-400"
        : state === "error"
          ? "bg-rose-400"
          : state === null || state === "archived" || state === "cancelled"
            ? "bg-zinc-600"
            : "bg-amber-400 animate-pulse";
  return <span title={state ?? "gone"} className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${color}`} />;
}
