import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type BoatEvent, type BoatScope, computeCapabilities, type SessionInfo } from "@suite/boat-core";
import type { CrownResponse, MultiverseConfig, RunView, SlotView } from "../shared/types.ts";
import { Arena, ReapReportBanner } from "./components/Arena.tsx";
import { ConcurrencyMeter } from "./components/ConcurrencyMeter.tsx";
import { DEMO_PROMPTS, Launcher } from "./components/Launcher.tsx";
import { RunHistoryBar } from "./components/RunHistoryBar.tsx";
import {
  EMPTY_RUN_STATE,
  formatElapsed,
  liveElapsedMs,
  readCapacity,
  reduceStream,
  standings,
  upsertEvent,
  withAlpha,
} from "./runState.ts";

const ALL_SCOPES: BoatScope[] = [
  "account.read",
  "sandbox.read",
  "sandbox.fork",
  "sandbox.delete-own",
  "agent.prompt",
  "desktop",
  "snapshot.read",
];

function session(granted: BoatScope[] = ALL_SCOPES): SessionInfo {
  return {
    authenticated: true,
    appName: "Multiverse",
    mode: "demo",
    connectionStatus: "active",
    user: { id: "usr_1", name: "Demo Captain" },
    orgs: [{ id: "personal", name: "Personal", isPersonal: true }],
    activeOrgId: "personal",
    requestedScopes: ALL_SCOPES,
    grantedScopes: granted,
    missingScopes: ALL_SCOPES.filter((s) => !granted.includes(s)),
    capabilities: computeCapabilities(granted),
    allowDemo: true,
    liveOAuthConfigured: false,
  };
}

function slot(over: Partial<SlotView>): SlotView {
  return {
    id: "r1-s0",
    runId: "r1",
    idx: 0,
    provider: "claude-code",
    model: null,
    status: "running",
    displayStatus: "running",
    sandboxId: "bx_fork0001",
    forkedSandboxId: "bx_fork0001",
    conversationId: "c0",
    promptId: "p0",
    startedAt: 1000,
    finishedAt: null,
    elapsedMs: 500,
    eventCount: 2,
    lastEventAt: 1400,
    error: null,
    isWinner: false,
    reaped: false,
    reapedAt: null,
    reapError: null,
    expiresAt: 2_000_000,
    ...over,
  };
}

function run(over: Partial<RunView> = {}): RunView {
  return {
    id: "r1",
    mode: "fork",
    status: "racing",
    prompt: "Create an interactive Pomodoro timer",
    baseSandboxId: "bx_demo42a7",
    orgId: "personal",
    winnerSlotId: null,
    createdAt: 900,
    crownedAt: null,
    updatedAt: 1500,
    serverNow: 1500,
    liveForkCount: 3,
    slots: [
      slot({}),
      slot({ id: "r1-s1", idx: 1, provider: "codex", sandboxId: "bx_fork0002", forkedSandboxId: "bx_fork0002", status: "done", displayStatus: "done", finishedAt: 8000, elapsedMs: 7000 }),
      slot({ id: "r1-s2", idx: 2, provider: "kimi", sandboxId: "bx_fork0003", forkedSandboxId: "bx_fork0003", status: "forking", displayStatus: "forking", startedAt: null, elapsedMs: null }),
    ],
    ...over,
  };
}

const config: MultiverseConfig = {
  ok: true,
  providers: ["claude-code", "codex", "kimi", "mistral", "opencode", "pi"],
  minSlots: 2,
  maxSlots: 6,
  forkSize: "small",
  forkTtlSeconds: 1800,
  forkHourlyUsd: 0.018,
  maxConcurrentSandboxes: null,
};

const ev = (id: string, timestamp: number, over: Partial<BoatEvent> = {}): BoatEvent => ({
  id,
  type: "response",
  timestamp,
  ...over,
});

describe("run stream state", () => {
  it("builds the run and per-slot feeds from stream messages", () => {
    const r = run();
    let s = reduceStream(EMPTY_RUN_STATE, { type: "run_snapshot", runId: "r1", run: r, events: { "r1-s0": [ev("a", 10)] } }, 1000);
    expect(s.run?.id).toBe("r1");
    expect(s.clockOffsetMs).toBe(500);

    s = reduceStream(s, { type: "slot_event", runId: "r1", slotId: "r1-s0", provider: "claude-code", sandboxId: "bx_fork0001", event: ev("b", 30) }, 0);
    s = reduceStream(s, { type: "slot_event", runId: "r1", slotId: "r1-s0", provider: "claude-code", sandboxId: "bx_fork0001", event: ev("c", 20) }, 0);
    // A repeat of an event replaces it in place instead of adding a second copy.
    s = reduceStream(s, { type: "slot_event", runId: "r1", slotId: "r1-s0", provider: "claude-code", sandboxId: "bx_fork0001", event: ev("b", 30, { data: { content: "updated" } }) }, 0);
    expect(s.events["r1-s0"]!.map((e) => e.id)).toEqual(["a", "c", "b"]);
    expect(s.events["r1-s0"]![2]!.data?.content).toBe("updated");

    const done = slot({ status: "done", displayStatus: "done", elapsedMs: 4200 });
    s = reduceStream(s, { type: "slot_status", runId: "r1", slotId: done.id, provider: "claude-code", sandboxId: done.sandboxId, slot: done }, 0);
    expect(s.run!.slots[0]!.status).toBe("done");
    expect(s.run!.slots[1]!.provider).toBe("codex");

    s = reduceStream(s, { type: "run_updated", runId: "r1", run: run({ status: "crowned", winnerSlotId: "r1-s1" }) }, 1200);
    expect(s.run!.status).toBe("crowned");
    expect(s.events["r1-s0"]).toHaveLength(3);

    // Messages for another run never leak into this one.
    const other = reduceStream(s, { type: "run_updated", runId: "r2", run: run({ id: "r2", status: "reaped" }) }, 0);
    expect(other.run!.id).toBe("r1");
    expect(reduceStream(s, { type: "auth_required", runId: "r1", reason: "revoked" }, 0).authRequired).toBe("revoked");
  });

  it("formats timers, ranks finishers and reads capacity", () => {
    expect(formatElapsed(null)).toBe("–:––");
    expect(formatElapsed(7340)).toBe("0:07.3");
    expect(formatElapsed(125_000)).toBe("2:05.0");
    expect(liveElapsedMs(slot({ startedAt: 1000 }), 4000)).toBe(3000);
    expect(liveElapsedMs(slot({ status: "done", elapsedMs: 900 }), 4000)).toBe(900);
    expect(liveElapsedMs(slot({ startedAt: null }), 4000)).toBeNull();

    const ranked = standings([
      slot({ id: "a", status: "running" }),
      slot({ id: "b", status: "done", elapsedMs: 9000 }),
      slot({ id: "c", status: "done", elapsedMs: 7000 }),
    ]);
    expect(ranked.map((r) => [r.slot.id, r.rank])).toEqual([["c", 1], ["b", 2], ["a", null]]);

    expect(readCapacity({ activeSandboxes: 2, maxActiveSandboxes: 10 }, null)).toEqual({ running: 2, max: 10, available: 8 });
    expect(readCapacity({ activeSandboxes: 2, maxActiveSandboxes: 10 }, 3)).toEqual({ running: 2, max: 3, available: 1 });
    expect(readCapacity(null, null)).toBeNull();
    expect(withAlpha("#f59e0b", 0.5)).toBe("rgba(245, 158, 11, 0.5)");
    expect(upsertEvent([ev("a", 5)], ev("b", 1)).map((e) => e.id)).toEqual(["b", "a"]);
  });
});

describe("arena components render", () => {
  it("shows the cost guard in fork mode and the shared-sandbox note in zero-spend mode", () => {
    const props = {
      config,
      sandboxes: [
        { id: "bx_demo42a7", name: "checkout-api-sandbox", state: "ready" as const, type: "default" as const, labels: {}, desktopAvailable: true, snapshotAvailable: true },
      ],
      sandboxesError: null,
      capacity: { running: 2, max: 10, available: 8 },
      providerModels: {},
      onLaunched: () => undefined,
    };
    const fork = renderToStaticMarkup(<Launcher session={session()} {...props} />);
    expect(fork).toContain("Launch Multiverse");
    expect(fork).toContain('data-testid="cost-guard"');
    expect(fork).toContain("Fork 3 small sandboxes");
    expect(fork).toContain("$0.054/hr");
    expect(fork).toContain("expires after 30 minutes");
    expect(fork).toContain('data-testid="confirm-cost"');
    expect(fork).not.toContain('data-testid="shared-sandbox-note"');
    for (const p of DEMO_PROMPTS) expect(fork).toContain(p.title);
    for (const id of config.providers) expect(fork).toContain(`data-testid="harness-card-${id}"`);
    expect(DEMO_PROMPTS).toHaveLength(3);

    const zero = renderToStaticMarkup(
      <Launcher session={session(ALL_SCOPES.filter((s) => s !== "sandbox.fork"))} {...props} />
    );
    expect(zero).toContain('data-testid="shared-sandbox-note"');
    expect(zero).toContain("share the files of one sandbox");
    expect(zero).not.toContain('data-testid="cost-guard"');
    expect(zero).toContain("Needs the sandbox.fork permission");
  });

  it("blocks fork mode when the account has no room for two forks", () => {
    const html = renderToStaticMarkup(
      <Launcher
        session={session()}
        config={config}
        sandboxes={[]}
        sandboxesError={null}
        capacity={{ running: 9, max: 10, available: 1 }}
        providerModels={{}}
        onLaunched={() => undefined}
      />
    );
    expect(html).toContain("9 of 10 sandboxes are already running");
    expect(html).not.toContain('data-testid="cost-guard"');
  });

  it("renders every lane with its status, timer, feed and crown button", () => {
    const html = renderToStaticMarkup(
      <Arena
        run={run()}
        events={{ "r1-s0": [ev("p0", 1000, { type: "prompt", data: { prompt: "Create an interactive Pomodoro timer", provider: "claude-code" } })] }}
        session={session()}
        clockOffsetMs={0}
        connected
        streamError={null}
        onRunChanged={() => undefined}
        outcome={null}
        onOutcome={() => undefined}
      />
    );
    for (const p of ["claude-code", "codex", "kimi"]) expect(html).toContain(`data-testid="slot-card-${p}"`);
    expect(html).toContain("Claude Code");
    expect(html).toContain('data-status="forking"');
    expect(html).toContain('data-status="done"');
    expect(html.match(/Crown Winner &amp; Reap Losers/g)).toHaveLength(3);
    expect(html).toContain("0:07.0");
    expect(html).toContain("PROMPT (claude-code)");
    expect(html).toContain("Forking a sandbox for this harness");
    expect(html).toContain("Isolated forks");
    // Desktop tiles stay closed until someone opens one.
    expect(html).not.toContain('data-testid="desktop-tile"');

    const crowned = renderToStaticMarkup(
      <Arena
        run={run({
          mode: "conversations",
          status: "crowned",
          winnerSlotId: "r1-s1",
          liveForkCount: 0,
          slots: run().slots.map((s) =>
            s.id === "r1-s1" ? { ...s, isWinner: true, displayStatus: "winner" as const } : s
          ),
        })}
        events={{}}
        session={session(["account.read", "agent.prompt"])}
        clockOffsetMs={0}
        connected={false}
        streamError="Reconnecting live stream…"
        onRunChanged={() => undefined}
        outcome={null}
        onOutcome={() => undefined}
      />
    );
    expect(crowned).toContain('data-testid="winner-banner"');
    expect(crowned).toContain("Zero-Spend conversations");
    expect(crowned).toContain("share its files");
    expect(crowned).toContain("Reconnecting live stream");
    expect(crowned).not.toContain("Reap Losers");
  });

  it("reports exactly what a crown deleted and what it could not", () => {
    const report: CrownResponse = {
      ok: true,
      run: run(),
      winnerSlotId: "r1-s1",
      winnerSandboxId: "bx_fork0002",
      reapedIds: ["bx_fork0001"],
      failedIds: ["bx_fork0003"],
      failures: [{ slotId: "r1-s2", sandboxId: "bx_fork0003", code: "scope_missing", message: "Deleting forks needs the sandbox.delete-own permission" }],
      skippedIds: [],
      reapSkippedReason: null,
    };
    const html = renderToStaticMarkup(
      <ReapReportBanner outcome={{ kind: "crown", report }} onDismiss={() => undefined} onRetry={() => undefined} />
    );
    expect(html).toContain("Winner kept: bx_fork0002.");
    expect(html).toContain("Deleted 1: bx_fork0001.");
    expect(html).toContain("Could not delete 1:");
    expect(html).toContain("sandbox.delete-own");
    expect(html).toContain("Try deleting them again");
  });

  it("lists past runs with winner and reaped badges and the cleanup button", () => {
    const old = run({
      id: "r0",
      status: "crowned",
      winnerSlotId: "r0-s1",
      liveForkCount: 1,
      slots: [
        slot({ id: "r0-s0", reaped: true, displayStatus: "reaped" }),
        slot({ id: "r0-s1", provider: "codex", isWinner: true, displayStatus: "winner" }),
      ],
    });
    const html = renderToStaticMarkup(
      <RunHistoryBar runs={[run(), old]} activeRunId="r1" onSelect={() => undefined} onNewRun={() => undefined} onReaped={() => undefined} />
    );
    expect(html.match(/data-testid="history-run"/g)).toHaveLength(2);
    expect(html).toContain("Reap All Forked Sandboxes (3)");
    expect(html).toContain("4 forked sandboxes still alive in 2 runs");
    expect(html).toContain('data-testid="history-winner"');
    expect(html).toContain("1 reaped");

    const empty = renderToStaticMarkup(
      <RunHistoryBar runs={[]} activeRunId={null} onSelect={() => undefined} onNewRun={() => undefined} onReaped={() => undefined} />
    );
    expect(empty).toContain("No runs yet");
  });

  it("shows running sandboxes against the account limit", () => {
    const html = renderToStaticMarkup(<ConcurrencyMeter capacity={{ running: 2, max: 10, available: 8 }} error={null} />);
    expect(html.replace(/<!-- -->/g, "")).toContain("2 / 10");
    expect(html).toContain("sandboxes running");
    expect(renderToStaticMarkup(<ConcurrencyMeter capacity={null} error="nope" />)).toContain("Limits unavailable");
  });
});
