import { createHash } from "node:crypto";
import type { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type BoatScope,
  type BoatSnapshotTreeResponse,
  isValidSavedSnapshotName,
  type SessionInfo,
} from "@suite/boat-core";
import { assertNoCanaryLeak } from "@suite/boat-core/testing";
import type {
  ApiErrorBody,
  BranchesResponse,
  CapabilitiesResponse,
  CheckpointResponse,
  DiffResponse,
  ForkResponse,
  PromptResponse,
  TimelineResponse,
} from "../shared/types.ts";
import { createRewindApp, REWIND_SCOPES, type RewindAppOverrides } from "./app.ts";
import { computeLineDiff, computeSnapshotDiff, type SnapshotReader, validateSnapshotPath } from "./diff.ts";

const REDIRECT_URI = "http://localhost:3002/auth/boat/callback";
const SEED_SANDBOX = "bx_demo42a7";
const SEED_CHECKPOINT = "rw-demo42a7-turn1";
const OTHER_SANDBOX = "bx_arena9k3";

function makeApp(overrides: RewindAppOverrides = {}) {
  return createRewindApp({
    dbPath: ":memory:",
    allowDemo: true,
    checkpointPollIntervalMs: 5,
    repromptRetryDelaysMs: [0],
    ...overrides,
  });
}

/** Runs the real demo OAuth + PKCE flow, ticking only `scopes` on the consent screen. */
async function signIn(app: Hono, scopes: readonly BoatScope[] = REWIND_SCOPES): Promise<string> {
  const start = await app.request("/auth/boat/start?mode=demo");
  expect(start.status).toBe(302);
  const txCookie = start.headers.getSetCookie()[0]!.split(";")[0]!;
  const authorize = new URL(start.headers.get("location")!, "http://localhost:3002");

  const form = new URLSearchParams({
    state: authorize.searchParams.get("state")!,
    code_challenge: authorize.searchParams.get("code_challenge")!,
    redirect_uri: REDIRECT_URI,
    decision: "allow",
  });
  for (const scope of scopes) form.append("scopes", scope);
  form.append("orgs", "personal");

  const approve = await app.request("/auth/demo/approve", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  expect(approve.status).toBe(302);

  const callback = await app.request(approve.headers.get("location")!, { headers: { Cookie: txCookie } });
  expect(callback.headers.get("location")).toBe("/");
  const sid = callback.headers
    .getSetCookie()
    .map((c) => c.split(";")[0]!)
    .find((c) => c.startsWith("rewind_sid="));
  expect(sid).toBeTruthy();
  return sid!;
}

async function call<T>(
  app: Hono,
  cookie: string | null,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: T }> {
  const res = await app.request(path, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: (await res.json()) as T };
}

const get = <T>(app: Hono, cookie: string | null, path: string) => call<T>(app, cookie, "GET", path);

function diffUrl(from: string, to: string, path?: string): string {
  const qs = new URLSearchParams({ from, to });
  if (path !== undefined) qs.set("path", path);
  return `/api/rewind/diff?${qs.toString()}`;
}

async function seedSnapshots(app: Hono, cookie: string) {
  const { body } = await get<TimelineResponse>(app, cookie, `/api/rewind/sandboxes/${SEED_SANDBOX}/timeline`);
  const [base, second] = body.autoSnapshots;
  return { base: base!.id, second: second!.id };
}

interface SseFrame {
  id: string | null;
  event: string | null;
  data: string;
}

/** Reads SSE frames until `done` is satisfied, then cancels the stream like a closing browser tab. */
async function readSse(res: Response, done: (frames: SseFrame[]) => boolean): Promise<SseFrame[]> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const frames: SseFrame[] = [];
  let buf = "";
  const deadline = Date.now() + 5000;
  try {
    while (!done(frames)) {
      if (Date.now() > deadline) throw new Error(`SSE timed out after ${frames.length} frames`);
      const { value, done: ended } = await reader.read();
      if (ended) break;
      buf += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const frame: SseFrame = { id: null, event: null, data: "" };
        for (const line of raw.split("\n")) {
          if (line.startsWith("id:")) frame.id = line.slice(3).trim();
          else if (line.startsWith("event:")) frame.event = line.slice(6).trim();
          else if (line.startsWith("data:")) frame.data += line.slice(5).trim();
        }
        if (frame.event) frames.push(frame);
      }
    }
  } finally {
    await reader.cancel();
  }
  return frames;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("auth + two-tier timeline", () => {
  it("rejects unauthenticated calls and malformed or foreign sandbox ids", async () => {
    const { app } = makeApp();
    for (const path of [
      `/api/rewind/sandboxes/${SEED_SANDBOX}/timeline`,
      "/api/rewind/branches",
      "/api/rewind/capabilities",
      "/api/rewind/diff?from=a&to=b",
    ]) {
      const res = await get<ApiErrorBody>(app, null, path);
      expect(res.status, path).toBe(401);
      expect(res.body.code).toBe("unauthorized");
    }

    const cookie = await signIn(app);
    const bad = await get<ApiErrorBody>(app, cookie, "/api/rewind/sandboxes/not-a-sandbox/timeline");
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("invalid_sandbox_id");

    const missing = await get<ApiErrorBody>(app, cookie, "/api/rewind/sandboxes/bx_doesnotexist/timeline");
    expect(missing.status).toBe(404);

    // A sandbox in an org the consent screen did not grant is invisible to this connection.
    const foreign = await get<ApiErrorBody>(app, cookie, "/api/rewind/sandboxes/bx_team7m2p/timeline");
    expect(foreign.status).toBe(404);
  });

  it("lists auto scrub points and forkable saved checkpoints as separate tiers", async () => {
    const { app } = makeApp();
    const cookie = await signIn(app);

    const session = await get<SessionInfo>(app, cookie, "/api/session");
    expect(session.body.authenticated).toBe(true);
    expect(session.body.appName).toBe("Rewind");
    expect(session.body.appName.toLowerCase()).not.toContain("boat");
    expect(session.body.requestedScopes).toEqual(REWIND_SCOPES);

    const { status, body } = await get<TimelineResponse>(
      app,
      cookie,
      `/api/rewind/sandboxes/${SEED_SANDBOX}/timeline`
    );
    expect(status).toBe(200);
    expect(body.sandbox).toMatchObject({ id: SEED_SANDBOX, name: "checkout-api-sandbox" });
    assertNoCanaryLeak(body, "timeline");
    expect(body.warnings).toEqual([]);

    expect(body.autoSnapshots.map((s) => s.generation)).toEqual([1, 2]);
    expect(body.nodes).toHaveLength(2);
    const [first, second] = body.nodes;
    expect(first).toMatchObject({ tier: "auto", generation: 1, forkable: false, previousSnapshotId: null });
    expect(first!.checkpoints).toEqual([]);
    expect(second).toMatchObject({
      tier: "saved",
      generation: 2,
      forkable: true,
      previousSnapshotId: first!.snapshotId,
    });
    expect(second!.checkpoints).toHaveLength(1);
    expect(second!.checkpoints[0]).toMatchObject({
      name: SEED_CHECKPOINT,
      status: "ready",
      forkable: true,
      tracked: false,
      kind: "external",
      snapshotId: second!.snapshotId,
    });

    expect(body.allowance).toEqual({ used: 1, max: 50, remaining: 49, extra: 0 });
    expect(body.capabilities).toMatchObject({
      canInspect: true,
      canSaveCheckpoint: true,
      canForkCheckpoint: true,
      canForkLatest: true,
      canPrompt: true,
      canDeleteBranch: true,
      readOnly: false,
    });

    expect(body.turns).toHaveLength(1);
    expect(body.turns[0]).toMatchObject({
      id: "prompt_seed_1",
      provider: "claude-code",
      status: "finished",
      responseCount: 2,
      toolCount: 3,
    });
    expect(body.events.map((e) => e.id)).toEqual(["prompt_seed_1", "resp_seed_1_tools", "resp_seed_1_final"]);
    expect(body.lineage).toEqual({ parent: null, children: [] });
  });
});

describe("saved checkpoints", () => {
  it("creates a forkable checkpoint, polls it to ready and persists it in rw_checkpoint", async () => {
    const { app, db } = makeApp();
    const cookie = await signIn(app);
    const base = `/api/rewind/sandboxes/${SEED_SANDBOX}`;

    // wait: false returns Boat's initial `saving` state so the client polls the status route.
    const created = await call<CheckpointResponse>(app, cookie, "POST", `${base}/checkpoints`, {
      label: "after pricing audit",
      wait: false,
    });
    expect(created.status).toBe(202);
    const name = created.body.checkpoint.name;
    expect(name).toMatch(/^rw-demo42a7-[a-z0-9]+-[a-z0-9]+$/);
    expect(isValidSavedSnapshotName(name)).toBe(true);
    expect(created.body.checkpoint).toMatchObject({
      status: "saving",
      forkable: false,
      tracked: true,
      kind: "manual",
      label: "after pricing audit",
    });
    expect(created.body.allowance).toEqual({ used: 2, max: 50, remaining: 48, extra: 0 });

    const rowBefore = db.prepare("SELECT status FROM rw_checkpoint WHERE name = ?").get(name);
    expect(rowBefore).toEqual({ status: "saving" });

    let polled = await get<CheckpointResponse>(app, cookie, `${base}/checkpoints/${name}/status`);
    for (let i = 0; i < 20 && polled.body.checkpoint.status === "saving"; i++) {
      polled = await get<CheckpointResponse>(app, cookie, `${base}/checkpoints/${name}/status`);
    }
    expect(polled.status).toBe(200);
    expect(polled.body.checkpoint).toMatchObject({ name, status: "ready", forkable: true });
    expect(polled.body.checkpoint.snapshotId).toBeTruthy();

    const rowAfter = db
      .prepare("SELECT status, sandbox_id, snapshot_id, label FROM rw_checkpoint WHERE name = ?")
      .get(name);
    expect(rowAfter).toEqual({
      status: "ready",
      sandbox_id: SEED_SANDBOX,
      snapshot_id: polled.body.checkpoint.snapshotId,
      label: "after pricing audit",
    });

    // The default (wait: true) request polls server-side and answers once Boat reports ready.
    const waited = await call<CheckpointResponse>(app, cookie, "POST", `${base}/checkpoints`, {});
    expect(waited.status).toBe(201);
    expect(waited.body.checkpoint.status).toBe("ready");

    const timeline = await get<TimelineResponse>(app, cookie, `${base}/timeline`);
    expect(timeline.body.checkpoints.map((c) => c.name).sort()).toEqual(
      [SEED_CHECKPOINT, name, waited.body.checkpoint.name].sort()
    );
    expect(timeline.body.allowance).toMatchObject({ used: 3, remaining: 47 });
    const node = timeline.body.nodes.find((n) => n.snapshotId === polled.body.checkpoint.snapshotId);
    expect(node).toMatchObject({ tier: "saved", forkable: true });
    expect(node!.checkpoints[0]).toMatchObject({ name, tracked: true });

    // A checkpoint is only reachable through the sandbox it was saved from.
    const wrongSandbox = await get<ApiErrorBody>(
      app,
      cookie,
      `/api/rewind/sandboxes/${OTHER_SANDBOX}/checkpoints/${name}/status`
    );
    expect(wrongSandbox.status).toBe(404);
  });

  it("rejects invalid, reserved and duplicate names before calling Boat", async () => {
    const { app, db } = makeApp();
    const cookie = await signIn(app);
    const base = `/api/rewind/sandboxes/${SEED_SANDBOX}`;

    for (const name of ["latest", "tree", "self", "Bad_Name", "-leading-dash", "has space", "a".repeat(64), 42]) {
      const res = await call<ApiErrorBody>(app, cookie, "POST", `${base}/checkpoints`, { name });
      expect(res.status, String(name)).toBe(400);
      expect(res.body.code).toBe("invalid_snapshot_name");
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_checkpoint").get()).toEqual({ n: 0 });

    const reservedStatus = await get<ApiErrorBody>(app, cookie, `${base}/checkpoints/latest/status`);
    expect(reservedStatus.status).toBe(400);
    expect(reservedStatus.body.code).toBe("invalid_snapshot_name");

    const custom = await call<CheckpointResponse>(app, cookie, "POST", `${base}/checkpoints`, {
      name: "rw-custom-1",
    });
    expect(custom.status).toBe(201);
    expect(custom.body.checkpoint.name).toBe("rw-custom-1");

    for (const name of ["rw-custom-1", SEED_CHECKPOINT]) {
      const dup = await call<ApiErrorBody>(app, cookie, "POST", `${base}/checkpoints`, { name });
      expect(dup.status).toBe(409);
      expect(dup.body.code).toBe("checkpoint_exists");
    }

    const notJson = await app.request(`${base}/checkpoints`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: "{nope",
    });
    expect(notJson.status).toBe(400);
  });

  it("marks a checkpoint missing once Boat no longer has it, and stops offering it", async () => {
    const ctx = makeApp();
    const { app, db } = ctx;
    const cookie = await signIn(app);
    const base = `/api/rewind/sandboxes/${SEED_SANDBOX}`;

    const created = await call<CheckpointResponse>(app, cookie, "POST", `${base}/checkpoints`, {});
    const { name, snapshotId } = created.body.checkpoint;

    // Deleted from Boat directly (another tool, the dashboard), behind Rewind's back.
    const conn = db.prepare("SELECT id FROM core_connection LIMIT 1").get() as { id: string };
    await ctx.getBoatClientByConnection(conn.id, "personal").deleteSavedSnapshot(name);

    const timeline = await get<TimelineResponse>(app, cookie, `${base}/timeline`);
    expect(timeline.body.checkpoints.find((c) => c.name === name)).toMatchObject({
      status: "missing",
      forkable: false,
      tracked: true,
    });
    // Its auto snapshot is still there to inspect, but the rung is no longer a forkable one.
    expect(timeline.body.nodes.find((n) => n.snapshotId === snapshotId)).toMatchObject({
      tier: "auto",
      forkable: false,
    });
    expect(timeline.body.allowance).toMatchObject({ used: 1 });

    const status = await get<CheckpointResponse>(app, cookie, `${base}/checkpoints/${name}/status`);
    expect(status.status).toBe(200);
    expect(status.body.checkpoint).toMatchObject({ status: "missing", forkable: false });
    expect(db.prepare("SELECT status FROM rw_checkpoint WHERE name = ?").get(name)).toEqual({ status: "failed" });

    const fork = await call<ApiErrorBody>(app, cookie, "POST", "/api/rewind/fork", {
      mode: "checkpoint",
      savedSnapshotName: name,
      parentSandboxId: SEED_SANDBOX,
      confirmCost: true,
    });
    expect(fork.status).toBe(404);
    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_branch").get()).toEqual({ n: 0 });
  });

  it("refuses to save once the allowance has no room left", async () => {
    const { app, db } = makeApp({ maxSavedCheckpoints: 1 });
    const cookie = await signIn(app);
    const base = `/api/rewind/sandboxes/${SEED_SANDBOX}`;

    const timeline = await get<TimelineResponse>(app, cookie, `${base}/timeline`);
    expect(timeline.body.allowance).toEqual({ used: 1, max: 1, remaining: 0, extra: 0 });

    const res = await call<ApiErrorBody>(app, cookie, "POST", `${base}/checkpoints`, {});
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("checkpoint_allowance_exhausted");
    expect(res.body.details).toMatchObject({ allowance: { used: 1, max: 1, remaining: 0 } });
    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_checkpoint").get()).toEqual({ n: 0 });
  });
});

describe("snapshot diff", () => {
  it("diffs the file tree and the lines of a selected file between two snapshots", async () => {
    const { app, db } = makeApp();
    const cookie = await signIn(app);
    const { base, second } = await seedSnapshots(app, cookie);

    const tree = await get<DiffResponse>(app, cookie, diffUrl(base, second));
    expect(tree.status).toBe(200);
    expect(tree.body.from).toMatchObject({ snapshotId: base, generation: 1 });
    expect(tree.body.to).toMatchObject({ snapshotId: second, generation: 2 });
    expect(tree.body.summary).toEqual({ added: 1, removed: 0, modified: 1, unchanged: 4, unverified: 0 });
    expect(Object.fromEntries(tree.body.files.map((f) => [f.path, f.status]))).toEqual({
      "package.json": "unchanged",
      "src/format.ts": "added",
      "src/index.ts": "unchanged",
      "src/pricing.ts": "modified",
      "src/ui/CheckoutCard.tsx": "unchanged",
      "tests/pricing.test.ts": "unchanged",
    });
    expect(tree.body.file).toBeNull();
    // Equal-size files were hashed, and the digests are cached per immutable snapshot.
    expect(tree.body.files.every((f) => f.contentChecked)).toBe(true);
    expect((db.prepare("SELECT COUNT(*) AS n FROM rw_file_hash").get() as { n: number }).n).toBe(8);

    const modified = await get<DiffResponse>(app, cookie, diffUrl(base, second, "src/pricing.ts"));
    const file = modified.body.file!;
    expect(file).toMatchObject({ path: "src/pricing.ts", status: "modified", binary: false, tooLarge: false });
    expect(file.additions).toBe(5);
    expect(file.deletions).toBe(2);
    const lines = file.hunks.flatMap((h) => h.lines);
    expect(lines.find((l) => l.text === "export function roundCents(n: number): number {")).toMatchObject({
      type: "add",
      oldNo: null,
      newNo: 2,
    });
    expect(lines.find((l) => l.text.includes("return subtotal * 0.8"))).toMatchObject({ type: "del", oldNo: 3 });
    expect(lines.find((l) => l.text === "export const TAX_RATE = 0.08;")).toMatchObject({
      type: "context",
      oldNo: 1,
      newNo: 1,
    });
    expect(file.unified).toContain("--- a/src/pricing.ts\n+++ b/src/pricing.ts\n@@ -1,5 +1,8 @@");
    expect(file.unified).toContain("+  return Math.round(n * 100) / 100;");

    const added = await get<DiffResponse>(app, cookie, diffUrl(base, second, "src/format.ts"));
    expect(added.body.file).toMatchObject({ status: "added", additions: 3, deletions: 0, fromSize: null });
    expect(added.body.file!.unified.startsWith("--- /dev/null\n+++ b/src/format.ts\n")).toBe(true);

    // Rewinding (target older than base) flips the direction.
    const reversed = await get<DiffResponse>(app, cookie, diffUrl(second, base, "src/format.ts"));
    expect(reversed.body.summary).toMatchObject({ added: 0, removed: 1, modified: 1 });
    expect(reversed.body.file).toMatchObject({ status: "removed", additions: 0, deletions: 3 });

    // An unchanged file returns its content so a single snapshot can be inspected.
    const unchanged = await get<DiffResponse>(app, cookie, diffUrl(base, second, "src/index.ts"));
    expect(unchanged.body.file).toMatchObject({ status: "unchanged", additions: 0, deletions: 0, unified: "" });
    expect(unchanged.body.file!.hunks[0]!.lines.map((l) => l.type)).toEqual(["context", "context", "context"]);

    const same = await get<DiffResponse>(app, cookie, diffUrl(second, second));
    expect(same.body.summary).toEqual({ added: 0, removed: 0, modified: 0, unchanged: 6, unverified: 0 });
  });

  it("blocks path traversal and bad snapshot ids, and caps the diff payload", async () => {
    const { app } = makeApp();
    const cookie = await signIn(app);
    const { base, second } = await seedSnapshots(app, cookie);

    for (const path of ["../../etc/passwd", "/etc/passwd", "src/../package.json", "src//index.ts", "./package.json", "src\\index.ts", "a".repeat(1025)]) {
      const res = await get<ApiErrorBody>(app, cookie, diffUrl(base, second, path));
      expect(res.status, path).toBe(400);
      expect(res.body.code).toBe("invalid_path");
    }
    // A well-formed path still has to be a file Boat listed in one of the two trees.
    for (const path of ["etc/passwd", "src", "src/nope.ts"]) {
      const res = await get<ApiErrorBody>(app, cookie, diffUrl(base, second, path));
      expect(res.status, path).toBe(404);
      expect(res.body.code).toBe("path_not_in_snapshots");
    }
    for (const [from, to] of [["../secrets", second], [base, "a/b"], [base, ""]] as const) {
      const res = await get<ApiErrorBody>(app, cookie, diffUrl(from, to));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_snapshot_id");
    }
    const unknown = await get<ApiErrorBody>(app, cookie, diffUrl(base, "00000000-0000-4000-8000-000000000000"));
    expect(unknown.status).toBe(404);

    const lineCapped = makeApp({ diffLimits: { maxDiffLines: 3 } });
    const cookie2 = await signIn(lineCapped.app);
    const snaps2 = await seedSnapshots(lineCapped.app, cookie2);
    const capped = await get<DiffResponse>(lineCapped.app, cookie2, diffUrl(snaps2.base, snaps2.second, "src/pricing.ts"));
    expect(capped.body.file!.truncated).toBe(true);
    expect(capped.body.file!.hunks.flatMap((h) => h.lines)).toHaveLength(3);
    expect(capped.body.file!.additions).toBe(5);

    const byteCapped = makeApp({ diffLimits: { maxDiffBytes: 64 } });
    const cookie3 = await signIn(byteCapped.app);
    const snaps3 = await seedSnapshots(byteCapped.app, cookie3);
    const tooLarge = await get<DiffResponse>(byteCapped.app, cookie3, diffUrl(snaps3.base, snaps3.second, "src/pricing.ts"));
    expect(tooLarge.body.file).toMatchObject({ status: "modified", tooLarge: true, hunks: [], unified: "" });
  });

  it("refuses to diff snapshots of a sandbox outside the connection's granted organization", async () => {
    const ctx = makeApp();
    const cookie = await signIn(ctx.app); // consent granted the personal org only
    const { second } = await seedSnapshots(ctx.app, cookie);

    // Find a snapshot id of the team-org sandbox with a separate, team-scoped simulator token.
    const sim = ctx.simulator;
    const simFetch = sim.createFetch();
    const verifier = "verifier_for_team_token_0123456789_abcdefghij";
    const code = sim.issueAuthCode({
      codeChallenge: createHash("sha256").update(verifier, "ascii").digest("base64url"),
      redirectUri: REDIRECT_URI,
      scopes: ["sandbox.read", "snapshot.read"],
      allowedOrgs: ["team_yc26demo"],
      allowedSandboxIds: null,
    });
    const tokenRes = await simFetch(`${sim.issuer}/api/boat/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      }).toString(),
    });
    const { access_token } = (await tokenRes.json()) as { access_token: string };
    const listRes = await simFetch(`${sim.issuer}/api/v1/sandboxes/bx_team7m2p/snapshots`, {
      headers: { Authorization: `Bearer ${access_token}` },
    });
    const teamSnapshot = ((await listRes.json()) as { snapshots: Array<{ id: string }> }).snapshots[0]!.id;
    expect(teamSnapshot).toBeTruthy();

    for (const url of [
      diffUrl(teamSnapshot, teamSnapshot),
      diffUrl(second, teamSnapshot, "README.md"),
      diffUrl(teamSnapshot, second),
    ]) {
      const res = await get<ApiErrorBody>(ctx.app, cookie, url);
      expect(res.status, url).toBe(404);
      expect(res.body.code).toBe("snapshot_not_found");
      expect(JSON.stringify(res.body)).not.toContain("YC Demo Staging");
    }
  });

  it("detects a same-size content change that Boat's { path, kind, size } tree cannot show", async () => {
    const { app } = makeApp();
    const cookie = await signIn(app);

    // Two forks of the same state, prompted 50ms apart: each agent appends a "touched at <ISO time>"
    // line to src/pricing.ts, so the two files end up byte-for-byte the same length but different.
    const forks: string[] = [];
    for (const key of ["same-size-fork-a", "same-size-fork-b"]) {
      const fork = await call<ForkResponse>(
        app,
        cookie,
        "POST",
        "/api/rewind/fork",
        { mode: "latest", parentSandboxId: SEED_SANDBOX, confirmCost: true },
        { "Idempotency-Key": key }
      );
      expect(fork.status).toBe(201);
      forks.push(fork.body.sandbox!.id);
    }

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const snapshotIds: string[] = [];
    for (const [i, sandboxId] of forks.entries()) {
      if (i > 0) await vi.advanceTimersByTimeAsync(50);
      const prompted = await call<PromptResponse>(app, cookie, "POST", `/api/rewind/sandboxes/${sandboxId}/prompt`, {
        prompt: "add tax",
        provider: "kimi",
        new: true,
      });
      expect(prompted.status).toBe(202);
    }
    await vi.advanceTimersByTimeAsync(3600);
    for (const sandboxId of forks) {
      const saved = await call<CheckpointResponse>(app, cookie, "POST", `/api/rewind/sandboxes/${sandboxId}/checkpoints`, {});
      expect(saved.body.checkpoint.status).toBe("ready");
      snapshotIds.push(saved.body.checkpoint.snapshotId!);
    }
    vi.useRealTimers();

    const [from, to] = snapshotIds as [string, string];
    const tree = await get<DiffResponse>(app, cookie, diffUrl(from, to));
    const pricing = tree.body.files.find((f) => f.path === "src/pricing.ts")!;
    expect(pricing.fromSize).toBe(pricing.toSize);
    expect(pricing).toMatchObject({ status: "modified", contentChecked: true });
    // The file both agents generated identically is correctly left alone.
    expect(tree.body.files.find((f) => f.path === "src/kimi-add-tax.ts")).toMatchObject({
      status: "unchanged",
      contentChecked: true,
    });
    expect(tree.body.summary).toMatchObject({ added: 0, removed: 0, modified: 1, unverified: 0 });

    const file = (await get<DiffResponse>(app, cookie, diffUrl(from, to, "src/pricing.ts"))).body.file!;
    expect(file).toMatchObject({ status: "modified", additions: 1, deletions: 1 });
    const changed = file.hunks.flatMap((h) => h.lines).filter((l) => l.type !== "context");
    expect(changed.map((l) => l.type)).toEqual(["del", "add"]);
    expect(changed.every((l) => l.text.startsWith("// touched by kimi at "))).toBe(true);
    expect(changed[0]!.text).not.toBe(changed[1]!.text);
    expect(changed[0]!.text.length).toBe(changed[1]!.text.length);
  });
});

describe("diff engine", () => {
  function fakeReader(snapshots: Record<string, Record<string, string>>): SnapshotReader & { reads: string[] } {
    const reads: string[] = [];
    return {
      reads,
      async getTree(id): Promise<BoatSnapshotTreeResponse> {
        const files = snapshots[id]!;
        const entries = Object.entries(files).map(([path, text]) => ({
          path,
          kind: "file" as const,
          size: Buffer.byteLength(text, "utf8"),
        }));
        return {
          ok: true,
          type: "snapshot.tree",
          snapshotId: id,
          sandboxId: "bx_fake0001",
          generation: 1,
          treeAvailable: true,
          truncated: false,
          fileCount: entries.length,
          totalSizeBytes: entries.reduce((n, e) => n + e.size, 0),
          entries: [{ path: "src", kind: "dir" }, ...entries],
        };
      },
      async getFileText(id, path) {
        reads.push(`${id}:${path}`);
        return snapshots[id]![path]!;
      },
    };
  }

  it("only trusts equal sizes when it could not read the bytes, and says so", async () => {
    const big = (fill: string) => fill.repeat(200);
    const reader = fakeReader({
      a: { "src/flag.ts": "export const ON = true;\n", "src/big.bin": big("x"), "src/same.ts": "same\n" },
      b: { "src/flag.ts": "export const ON = !!0 ;\n", "src/big.bin": big("y"), "src/same.ts": "same\n" },
    });
    const limits = { smallFileMaxBytes: 100 };

    const tree = await computeSnapshotDiff(reader, null, { from: "a", to: "b", limits });
    const byPath = Object.fromEntries(tree.files.map((f) => [f.path, f]));
    expect(byPath["src/flag.ts"]).toMatchObject({ status: "modified", contentChecked: true, fromSize: 24, toSize: 24 });
    expect(byPath["src/same.ts"]).toMatchObject({ status: "unchanged", contentChecked: true });
    // Over the small-file threshold and not selected: reported unchanged but flagged unverified.
    expect(byPath["src/big.bin"]).toMatchObject({ status: "unchanged", contentChecked: false });
    expect(tree.summary).toEqual({ added: 0, removed: 0, modified: 1, unchanged: 2, unverified: 1 });
    expect(reader.reads.some((r) => r.endsWith("big.bin"))).toBe(false);

    // Selecting that file forces the read, which reveals the change.
    const selected = await computeSnapshotDiff(reader, null, { from: "a", to: "b", path: "src/big.bin", limits });
    expect(selected.files.find((f) => f.path === "src/big.bin")).toMatchObject({
      status: "modified",
      contentChecked: true,
    });
    expect(selected.file).toMatchObject({ status: "modified", additions: 1, deletions: 1 });
    expect(selected.summary).toMatchObject({ modified: 2, unverified: 0 });
  });

  it("reuses cached digests and skips line diffs for binary content", async () => {
    const reader = fakeReader({
      a: { "a.txt": "one\n", "blob.dat": "ab\0cd" },
      b: { "a.txt": "two\n", "blob.dat": "ab\0ce" },
    });
    const cache = new Map<string, { size: number; sha256: string }>();
    const hashCache = {
      get: (id: string, path: string) => cache.get(`${id}:${path}`) ?? null,
      put: (id: string, path: string, size: number, sha256: string) => void cache.set(`${id}:${path}`, { size, sha256 }),
    };

    await computeSnapshotDiff(reader, hashCache, { from: "a", to: "b" });
    expect(reader.reads).toHaveLength(4);
    await computeSnapshotDiff(reader, hashCache, { from: "a", to: "b" });
    expect(reader.reads).toHaveLength(4);

    const binary = await computeSnapshotDiff(reader, hashCache, { from: "a", to: "b", path: "blob.dat" });
    expect(binary.file).toMatchObject({ status: "modified", binary: true, hunks: [] });
  });

  it("produces minimal line edits, including a missing trailing newline", () => {
    const opts = { contextLines: 1, maxLines: 100, maxLineLength: 200 };
    const edit = computeLineDiff("a\nb\nc\nd\ne\n", "a\nb\nC\nd\ne\nf\n", opts);
    expect(edit).toMatchObject({ additions: 2, deletions: 1, truncated: false });
    expect(edit.hunks).toHaveLength(1);
    expect(edit.hunks[0]).toMatchObject({ oldStart: 2, oldLines: 4, newStart: 2, newLines: 5 });
    expect(edit.hunks[0]!.lines.map((l) => `${l.type[0]}${l.text}`)).toEqual(["cb", "dc", "aC", "cd", "ce", "af"]);

    const far = computeLineDiff("1\n2\n3\n4\n5\n6\n7\n8\n9\n", "X\n2\n3\n4\n5\n6\n7\n8\nY\n", opts);
    expect(far.hunks).toHaveLength(2);

    const newline = computeLineDiff("a\nb", "a\nb\n", opts);
    expect(newline).toMatchObject({ additions: 1, deletions: 1 });

    expect(computeLineDiff("", "x\ny\n", opts)).toMatchObject({ additions: 2, deletions: 0 });
    expect(computeLineDiff("x\ny\n", "", opts)).toMatchObject({ additions: 0, deletions: 2 });
    expect(computeLineDiff("same\n", "same\n", opts).hunks).toEqual([]);
    expect(computeLineDiff("z".repeat(500), "", opts).hunks[0]!.lines[0]!.text).toHaveLength(201);

    expect(() => validateSnapshotPath("ok/file.ts")).not.toThrow();
    expect(() => validateSnapshotPath("../up")).toThrow();
  });
});

describe("fork from a saved checkpoint", () => {
  it("enforces the cost guard, records lineage in rw_branch and re-prompts the fork", async () => {
    const { app, db } = makeApp();
    const cookie = await signIn(app);
    const request = {
      mode: "checkpoint",
      savedSnapshotName: SEED_CHECKPOINT,
      parentSandboxId: SEED_SANDBOX,
      prompt: "Rewrite the discount logic with integer cents.",
      provider: "codex",
    };
    const sandboxCount = async () =>
      (await get<{ sandboxes: unknown[] }>(app, cookie, "/api/sandboxes")).body.sandboxes.length;
    const before = await sandboxCount();

    for (const confirmCost of [false, undefined, "true", 1]) {
      const res = await call<ApiErrorBody>(app, cookie, "POST", "/api/rewind/fork", { ...request, confirmCost });
      expect(res.status, String(confirmCost)).toBe(400);
      expect(res.body.code).toBe("cost_confirmation_required");
      expect(res.body.details).toMatchObject({ estimatedHourlyUsd: 0.018, size: "small" });
    }
    expect(await sandboxCount()).toBe(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_branch").get()).toEqual({ n: 0 });

    const forked = await call<ForkResponse>(
      app,
      cookie,
      "POST",
      "/api/rewind/fork",
      { ...request, confirmCost: true },
      { "Idempotency-Key": "fork-checkpoint-0001" }
    );
    expect(forked.status).toBe(201);
    assertNoCanaryLeak(forked.body, "fork response");
    const forkId = forked.body.sandbox!.id;
    expect(forkId).toMatch(/^bx_[a-z0-9]+$/);
    expect(forkId).not.toBe(SEED_SANDBOX);
    expect(forked.body).toMatchObject({ replayed: false, estimatedHourlyUsd: 0.018 });
    expect(forked.body.sandbox).toMatchObject({
      type: "small",
      labels: { app: "rewind", "rw-parent": SEED_SANDBOX, "rw-checkpoint": SEED_CHECKPOINT },
    });
    expect(forked.body.branch).toMatchObject({
      sandboxId: forkId,
      parentSandboxId: SEED_SANDBOX,
      mode: "checkpoint",
      checkpointName: SEED_CHECKPOINT,
      status: "active",
      provider: "codex",
      prompt: request.prompt,
    });
    expect(await sandboxCount()).toBe(before + 1);

    // The optional re-prompt fired on the fork with the chosen harness.
    expect(forked.body.reprompt).toMatchObject({ sent: true, provider: "codex", model: "gpt-5.4" });
    const reprompt = forked.body.reprompt as Extract<ForkResponse["reprompt"], { sent: true }>;

    const row = db.prepare("SELECT * FROM rw_branch WHERE sandbox_id = ?").get(forkId);
    expect(row).toMatchObject({
      sandbox_id: forkId,
      parent_sandbox_id: SEED_SANDBOX,
      mode: "checkpoint",
      checkpoint_name: SEED_CHECKPOINT,
      idempotency_key: "fork-checkpoint-0001",
      org_id: "personal",
      provider: "codex",
      prompt_id: reprompt.promptId,
      conversation_id: reprompt.conversationId,
      status: "active",
    });

    const forkTimeline = await get<TimelineResponse>(app, cookie, `/api/rewind/sandboxes/${forkId}/timeline`);
    expect(forkTimeline.body.turns).toHaveLength(1);
    expect(forkTimeline.body.turns[0]).toMatchObject({
      id: reprompt.promptId,
      prompt: request.prompt,
      provider: "codex",
      status: "running",
    });
    expect(forkTimeline.body.lineage.parent).toMatchObject({
      parentSandboxId: SEED_SANDBOX,
      checkpointName: SEED_CHECKPOINT,
    });

    // The fork starts from the checkpoint's files: diffing across the two sandboxes shows no change.
    const seedTimeline = await get<TimelineResponse>(app, cookie, `/api/rewind/sandboxes/${SEED_SANDBOX}/timeline`);
    const checkpointSnapshot = seedTimeline.body.checkpoints.find((c) => c.name === SEED_CHECKPOINT)!.snapshotId!;
    const crossDiff = await get<DiffResponse>(
      app,
      cookie,
      diffUrl(checkpointSnapshot, forkTimeline.body.autoSnapshots[0]!.id)
    );
    expect(crossDiff.body.summary).toEqual({ added: 0, removed: 0, modified: 0, unchanged: 6, unverified: 0 });
    expect(seedTimeline.body.lineage.children.map((b) => b.sandboxId)).toEqual([forkId]);

    const branches = await get<BranchesResponse>(app, cookie, "/api/rewind/branches");
    expect(branches.body.branches).toHaveLength(1);
    expect(branches.body.tree).toHaveLength(1);
    expect(branches.body.tree[0]).toMatchObject({
      sandboxId: SEED_SANDBOX,
      name: "checkout-api-sandbox",
      isRoot: true,
      branch: null,
    });
    expect(branches.body.tree[0]!.children).toHaveLength(1);
    expect(branches.body.tree[0]!.children[0]).toMatchObject({ sandboxId: forkId, isRoot: false, children: [] });
    assertNoCanaryLeak(branches.body, "branches");

    // Retrying with the same Idempotency-Key returns the same fork: no second sandbox, no second prompt.
    const replay = await call<ForkResponse>(
      app,
      cookie,
      "POST",
      "/api/rewind/fork",
      { ...request, confirmCost: true },
      { "Idempotency-Key": "fork-checkpoint-0001" }
    );
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({ replayed: true, reprompt: null });
    expect(replay.body.sandbox!.id).toBe(forkId);
    expect(await sandboxCount()).toBe(before + 1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_branch").get()).toEqual({ n: 1 });

    const reused = await call<ApiErrorBody>(
      app,
      cookie,
      "POST",
      "/api/rewind/fork",
      { mode: "latest", parentSandboxId: SEED_SANDBOX, confirmCost: true },
      { "Idempotency-Key": "fork-checkpoint-0001" }
    );
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe("idempotency_key_reused");
  });

  it("validates the fork request before any sandbox is created", async () => {
    const { app, db } = makeApp();
    const cookie = await signIn(app);
    const fork = (body: Record<string, unknown>, headers?: Record<string, string>) =>
      call<ApiErrorBody>(app, cookie, "POST", "/api/rewind/fork", { confirmCost: true, ...body }, headers);
    const ok = { mode: "checkpoint", savedSnapshotName: SEED_CHECKPOINT, parentSandboxId: SEED_SANDBOX };

    const cases: Array<[Record<string, unknown>, number, string]> = [
      [{ ...ok, mode: "auto" }, 400, "invalid_mode"],
      [{ ...ok, parentSandboxId: "../bx_demo42a7" }, 400, "invalid_sandbox_id"],
      [{ ...ok, savedSnapshotName: "latest" }, 400, "invalid_snapshot_name"],
      [{ mode: "checkpoint", parentSandboxId: SEED_SANDBOX }, 400, "invalid_snapshot_name"],
      [{ ...ok, provider: "not-a-harness", prompt: "x" }, 400, "invalid_provider"],
      [{ ...ok, savedSnapshotName: "rw-does-not-exist" }, 404, "snapshot_not_found"],
      // An auto snapshot id is not a saved checkpoint, so it cannot be forked directly.
      [{ ...ok, savedSnapshotName: "0b7c1d2e-auto-snapshot-id" }, 404, "snapshot_not_found"],
      [{ ...ok, parentSandboxId: OTHER_SANDBOX }, 409, "checkpoint_parent_mismatch"],
      [{ ...ok, parentSandboxId: "bx_doesnotexist" }, 404, "not_found"],
    ];
    for (const [body, status, code] of cases) {
      const res = await fork(body);
      expect(res.status, code).toBe(status);
      expect(res.body.code).toBe(code);
    }
    const badKey = await fork(ok, { "Idempotency-Key": "short" });
    expect(badKey.status).toBe(400);
    expect(badKey.body.code).toBe("invalid_idempotency_key");

    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_branch").get()).toEqual({ n: 0 });
  });
});

describe("fork from latest and delete", () => {
  it("forks HEAD, tracks the branch, then deletes only Rewind-created sandboxes", async () => {
    const { app, db } = makeApp();
    const cookie = await signIn(app);

    const guarded = await call<ApiErrorBody>(app, cookie, "POST", "/api/rewind/fork", {
      mode: "latest",
      parentSandboxId: SEED_SANDBOX,
      confirmCost: false,
    });
    expect(guarded.status).toBe(400);
    expect(guarded.body.code).toBe("cost_confirmation_required");

    const forked = await call<ForkResponse>(app, cookie, "POST", "/api/rewind/fork", {
      mode: "latest",
      parentSandboxId: SEED_SANDBOX,
      confirmCost: true,
    });
    expect(forked.status).toBe(201);
    const forkId = forked.body.sandbox!.id;
    expect(forked.body.sandbox!.labels).toEqual({ app: "rewind", "rw-parent": SEED_SANDBOX });
    expect(forked.body.branch).toMatchObject({ mode: "latest", checkpointName: null, prompt: null, status: "active" });
    expect(forked.body.reprompt).toBeNull();
    // Without a client key the server still sends Boat a unique Idempotency-Key and records it.
    const row = db.prepare("SELECT idempotency_key, mode FROM rw_branch WHERE sandbox_id = ?").get(forkId) as {
      idempotency_key: string;
      mode: string;
    };
    expect(row.mode).toBe("latest");
    expect(row.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);

    // HEAD of the parent, including the file the seeded turn added, came along.
    const forkTimeline = await get<TimelineResponse>(app, cookie, `/api/rewind/sandboxes/${forkId}/timeline`);
    const { second } = await seedSnapshots(app, cookie);
    const same = await get<DiffResponse>(app, cookie, diffUrl(second, forkTimeline.body.autoSnapshots[0]!.id));
    expect(same.body.summary).toMatchObject({ added: 0, removed: 0, modified: 0, unchanged: 6 });

    // A sandbox Rewind did not create is off limits, even though the scope would allow it upstream.
    const refused = await call<ApiErrorBody>(app, cookie, "DELETE", `/api/rewind/sandboxes/${OTHER_SANDBOX}`);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe("not_rewind_branch");
    expect((await get(app, cookie, `/api/rewind/sandboxes/${OTHER_SANDBOX}/timeline`)).status).toBe(200);

    const deleted = await call<{ ok: boolean; id: string; alreadyGone: boolean }>(
      app,
      cookie,
      "DELETE",
      `/api/rewind/sandboxes/${forkId}`
    );
    expect(deleted.status).toBe(200);
    expect(deleted.body).toMatchObject({ ok: true, id: forkId, alreadyGone: false });

    const after = db.prepare("SELECT status, deleted_at FROM rw_branch WHERE sandbox_id = ?").get(forkId) as {
      status: string;
      deleted_at: number | null;
    };
    expect(after.status).toBe("deleted");
    expect(after.deleted_at).toBeGreaterThan(0);
    expect((await get(app, cookie, `/api/rewind/sandboxes/${forkId}/timeline`)).status).toBe(404);
    // Its snapshots stop being readable through Rewind the moment the sandbox is gone.
    const gone = await get<ApiErrorBody>(app, cookie, diffUrl(second, forkTimeline.body.autoSnapshots[0]!.id));
    expect(gone.status).toBe(404);

    const branches = await get<BranchesResponse>(app, cookie, "/api/rewind/branches");
    expect(branches.body.branches).toHaveLength(1);
    expect(branches.body.branches[0]).toMatchObject({ sandboxId: forkId, status: "deleted", state: null });
    expect(branches.body.tree).toEqual([]);

    // Deleting again is a clean no-op rather than an upstream 404.
    const again = await call<{ alreadyGone: boolean }>(app, cookie, "DELETE", `/api/rewind/sandboxes/${forkId}`);
    expect(again.status).toBe(200);
    expect(again.body.alreadyGone).toBe(true);

    const untracked = await call<ApiErrorBody>(app, cookie, "DELETE", "/api/rewind/sandboxes/bx_doesnotexist");
    expect(untracked.status).toBe(404);
  });
});

describe("prompt composer and live stream", () => {
  it("prompts with a chosen harness, continues a conversation and can save a rewind point first", async () => {
    const { app, db } = makeApp();
    const cookie = await signIn(app);
    const url = `/api/rewind/sandboxes/${SEED_SANDBOX}/prompt`;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

    const fresh = await call<PromptResponse>(app, cookie, "POST", url, {
      prompt: "Add a coupon field",
      provider: "opencode",
      new: true,
    });
    expect(fresh.status).toBe(202);
    expect(fresh.body).toMatchObject({
      provider: "opencode",
      model: "openrouter:anthropic/claude-sonnet-4.5",
      marker: null,
    });
    expect(fresh.body.conversationId).not.toBe("8f1c2b7a-3d4e-4f5a-9b0c-1d2e3f4a5b6c");

    const continued = await call<PromptResponse>(app, cookie, "POST", url, {
      prompt: "Now add tests",
      provider: "pi",
      model: "pi-coder-large",
      conversationId: fresh.body.conversationId,
      marker: true,
    });
    expect(continued.status).toBe(202);
    expect(continued.body).toMatchObject({
      conversationId: fresh.body.conversationId,
      provider: "pi",
      model: "pi-coder-large",
    });
    const marker = continued.body.marker as Extract<PromptResponse["marker"], { recorded: true }>;
    expect(marker.recorded).toBe(true);
    expect(marker.checkpoint).toMatchObject({
      kind: "pre-prompt",
      status: "ready",
      forkable: true,
      label: "Before: Now add tests",
      promptId: continued.body.promptId,
    });
    expect(db.prepare("SELECT kind, prompt_id FROM rw_checkpoint WHERE name = ?").get(marker.checkpoint.name)).toEqual({
      kind: "pre-prompt",
      prompt_id: continued.body.promptId,
    });

    const invalid: Array<[Record<string, unknown>, string]> = [
      [{ prompt: "   " }, "prompt_required"],
      [{}, "prompt_required"],
      [{ prompt: "x".repeat(20_001) }, "prompt_too_long"],
      [{ prompt: "x", provider: "gpt" }, "invalid_provider"],
      [{ prompt: "x", provider: "constructor" }, "invalid_provider"],
      [{ prompt: "x", new: true, conversationId: "abc" }, "invalid_body"],
      [{ prompt: "x", conversationId: "bad id!" }, "invalid_conversation_id"],
    ];
    for (const [body, code] of invalid) {
      const res = await call<ApiErrorBody>(app, cookie, "POST", url, body);
      expect(res.status, code).toBe(400);
      expect(res.body.code).toBe(code);
    }

    const timeline = await get<TimelineResponse>(app, cookie, `/api/rewind/sandboxes/${SEED_SANDBOX}/timeline`);
    expect(timeline.body.turns.map((t) => [t.prompt, t.provider, t.status])).toEqual([
      ["Audit src/pricing.ts for rounding issues and add currency formatting tests.", "claude-code", "finished"],
      ["Add a coupon field", "opencode", "running"],
      ["Now add tests", "pi", "running"],
    ]);
  });

  it("streams agent events over SSE and resumes from Last-Event-ID without replaying history", async () => {
    const { app } = makeApp();
    const cookie = await signIn(app);
    const url = `/api/rewind/sandboxes/${SEED_SANDBOX}/events/stream`;

    expect((await app.request(url)).status).toBe(401);
    expect((await app.request("/api/rewind/sandboxes/bx_doesnotexist/events/stream", { headers: { Cookie: cookie } })).status).toBe(404);

    const first = await app.request(url, { headers: { Cookie: cookie } });
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toContain("text/event-stream");
    const frames = await readSse(first, (f) => f.some((x) => x.data.includes("resp_seed_1_final")));
    expect(frames[0]).toMatchObject({ event: "snapshot", id: "0" });
    expect(JSON.parse(frames[0]!.data)).toEqual({ events: [] });
    const eventFrames = frames.filter((f) => f.event === "event");
    expect(eventFrames.map((f) => f.id)).toEqual(["1", "2", "3"]);
    expect(eventFrames.map((f) => (JSON.parse(f.data) as { id: string }).id)).toEqual([
      "prompt_seed_1",
      "resp_seed_1_tools",
      "resp_seed_1_final",
    ]);

    // Let the hub finish tearing down the first upstream reader before reconnecting.
    await new Promise((r) => setTimeout(r, 100));

    const resumed = await app.request(url, { headers: { Cookie: cookie, "Last-Event-ID": "1" } });
    const replayed = await readSse(resumed, (f) => f.length >= 2);
    expect(replayed.map((f) => [f.event, f.id])).toEqual([
      ["event", "2"],
      ["event", "3"],
    ]);

    await new Promise((r) => setTimeout(r, 100));
    // A garbage Last-Event-ID falls back to a full snapshot of the folded events.
    const reset = await app.request(url, { headers: { Cookie: cookie, "Last-Event-ID": "not-a-number" } });
    const snapshot = await readSse(reset, (f) => f.length >= 1);
    expect(snapshot[0]!.event).toBe("snapshot");
    expect((JSON.parse(snapshot[0]!.data) as { events: unknown[] }).events).toHaveLength(3);
  });
});

describe("graceful scope degradation", () => {
  it("runs as a read-only diff & snapshot inspector when the mutation scopes are unticked", async () => {
    const { app, db } = makeApp();
    // sandbox.create, sandbox.fork and snapshot.write are left unticked on the consent screen.
    const cookie = await signIn(app, ["account.read", "sandbox.read", "sandbox.delete-own", "agent.prompt", "snapshot.read"]);

    const session = await get<SessionInfo>(app, cookie, "/api/session");
    expect(session.body.authenticated).toBe(true);
    expect(session.body.missingScopes.sort()).toEqual(["sandbox.create", "sandbox.fork", "snapshot.write"]);
    expect(session.body.capabilities.isZeroSpend).toBe(true);

    const caps = await get<CapabilitiesResponse>(app, cookie, "/api/rewind/capabilities");
    expect(caps.status).toBe(200);
    expect(caps.body.missingScopes.sort()).toEqual(["sandbox.create", "sandbox.fork", "snapshot.write"]);
    expect(caps.body.capabilities).toEqual({
      canInspect: true,
      canSaveCheckpoint: false,
      canForkCheckpoint: false,
      canForkLatest: false,
      canPrompt: true,
      canDeleteBranch: true,
      readOnly: true,
      missing: {
        inspect: [],
        saveCheckpoint: ["snapshot.write"],
        forkCheckpoint: ["sandbox.create"],
        forkLatest: ["sandbox.fork"],
        prompt: [],
        deleteBranch: [],
      },
    });

    // Inspection is fully intact: both tiers, allowance, branches and diffs.
    const timeline = await get<TimelineResponse>(app, cookie, `/api/rewind/sandboxes/${SEED_SANDBOX}/timeline`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.capabilities.readOnly).toBe(true);
    expect(timeline.body.warnings).toEqual([]);
    expect(timeline.body.nodes.map((n) => n.tier)).toEqual(["auto", "saved"]);
    expect(timeline.body.allowance).toMatchObject({ used: 1, max: 50 });

    const [base, second] = timeline.body.autoSnapshots.map((s) => s.id) as [string, string];
    const diff = await get<DiffResponse>(app, cookie, diffUrl(base, second, "src/pricing.ts"));
    expect(diff.status).toBe(200);
    expect(diff.body.summary).toMatchObject({ added: 1, modified: 1 });
    expect(diff.body.file!.additions).toBe(5);

    const status = await get<CheckpointResponse>(
      app,
      cookie,
      `/api/rewind/sandboxes/${SEED_SANDBOX}/checkpoints/${SEED_CHECKPOINT}/status`
    );
    expect(status.body.checkpoint).toMatchObject({ status: "ready", tracked: false });
    expect((await get<BranchesResponse>(app, cookie, "/api/rewind/branches")).body).toMatchObject({ ok: true, branches: [] });

    // Each ungranted mutation is a clean 403 naming the scope the UI should ask for.
    const denied: Array<[string, Record<string, unknown>, string, string]> = [
      [`/api/rewind/sandboxes/${SEED_SANDBOX}/checkpoints`, {}, "snapshot.write", "saveCheckpoint"],
      [
        "/api/rewind/fork",
        { mode: "checkpoint", savedSnapshotName: SEED_CHECKPOINT, parentSandboxId: SEED_SANDBOX, confirmCost: true },
        "sandbox.create",
        "forkCheckpoint",
      ],
      ["/api/rewind/fork", { mode: "latest", parentSandboxId: SEED_SANDBOX, confirmCost: true }, "sandbox.fork", "forkLatest"],
    ];
    for (const [path, body, scope, capability] of denied) {
      const res = await call<ApiErrorBody>(app, cookie, "POST", path, body);
      expect(res.status, path).toBe(403);
      expect(res.body.code).toBe("missing_scope");
      expect(res.body.details).toMatchObject({ requiredScope: scope, capability });
      expect(res.body.message).toContain(scope);
    }
    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_branch").get()).toEqual({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM rw_checkpoint").get()).toEqual({ n: 0 });

    // Prompting was granted, so it still works; the rewind-point marker degrades instead of failing it.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const prompted = await call<PromptResponse>(app, cookie, "POST", `/api/rewind/sandboxes/${SEED_SANDBOX}/prompt`, {
      prompt: "Summarize the repo",
      marker: true,
    });
    expect(prompted.status).toBe(202);
    expect(prompted.body.marker).toMatchObject({ recorded: false, code: "missing_scope", requiredScope: "snapshot.write" });
  });

  it("explains which scope is missing when snapshots or prompting were not granted at all", async () => {
    const { app } = makeApp();
    const cookie = await signIn(app, ["account.read", "sandbox.read"]);

    const timeline = await get<TimelineResponse>(app, cookie, `/api/rewind/sandboxes/${SEED_SANDBOX}/timeline`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.capabilities).toMatchObject({ canInspect: false, canPrompt: false, readOnly: true });
    expect(timeline.body.nodes).toEqual([]);
    expect(timeline.body.allowance).toBeNull();
    expect(timeline.body.warnings).toEqual([expect.objectContaining({ code: "missing_scope", requiredScope: "snapshot.read" })]);
    // Agent turns come from sandbox.read, so the turn history still renders.
    expect(timeline.body.turns).toHaveLength(1);

    const diff = await get<ApiErrorBody>(app, cookie, diffUrl("a", "b"));
    expect(diff.status).toBe(403);
    expect(diff.body.details).toMatchObject({ requiredScope: "snapshot.read" });

    const prompt = await call<ApiErrorBody>(app, cookie, "POST", `/api/rewind/sandboxes/${SEED_SANDBOX}/prompt`, { prompt: "hi" });
    expect(prompt.status).toBe(403);
    expect(prompt.body.details).toMatchObject({ requiredScope: "agent.prompt" });

    const del = await call<ApiErrorBody>(app, cookie, "DELETE", `/api/rewind/sandboxes/${OTHER_SANDBOX}`);
    expect(del.status).toBe(403);
    expect(del.body.details).toMatchObject({ requiredScope: "sandbox.delete-own" });
  });
});
