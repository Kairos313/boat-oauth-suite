import { describe, it, expect, afterEach } from "vitest";
import {
  assertNoCanaryLeak,
  CANARY_DESKTOP_TOKEN,
  CANARY_HOST_TOKEN,
} from "@suite/boat-core/testing";
import { createBackseatApp, projectPublicEvent, type BackseatAppHandle } from "./app.ts";

function extractCookies(res: Response): string {
  const setCookies = res.headers.getSetCookie?.() ?? [];
  return setCookies.map((c) => c.split(";")[0]).join("; ");
}

async function signInDemoHost(
  ctx: BackseatAppHandle,
  scopes: string[] = ["account.read", "sandbox.read", "agent.prompt", "desktop", "host"]
): Promise<string> {
  const startRes = await ctx.app.request("http://localhost:3001/auth/boat/start?mode=demo");
  expect(startRes.status).toBe(302);
  const txCookie = extractCookies(startRes);
  const location = startRes.headers.get("location")!;
  const authUrl = new URL(location, "http://localhost:3001");
  const state = authUrl.searchParams.get("state")!;
  const codeChallenge = authUrl.searchParams.get("code_challenge")!;

  const form = new URLSearchParams();
  form.set("state", state);
  form.set("code_challenge", codeChallenge);
  form.set("redirect_uri", "http://localhost:3001/auth/boat/callback");
  form.set("decision", "allow");
  form.append("orgs", "personal");
  for (const s of scopes) form.append("scopes", s);

  const approveRes = await ctx.app.request("http://localhost:3001/auth/demo/approve", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: "http://localhost:3001",
      Cookie: txCookie,
    },
    body: form.toString(),
  });
  expect(approveRes.status).toBe(302);
  const cbLoc = approveRes.headers.get("location")!;

  const cbRes = await ctx.app.request(cbLoc, {
    headers: { Cookie: txCookie },
  });
  expect(cbRes.status).toBe(302);
  const setCookies = cbRes.headers.getSetCookie?.() ?? [];
  const sidCookie = setCookies.find((c) => c.startsWith("backseat_sid="))!.split(";")[0]!;
  return sidCookie;
}

describe("apps/backseat integration", () => {
  const handles: BackseatAppHandle[] = [];
  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()!.close();
    }
  });

  it("runs crowd voting, dispatches winning steer with 409->prompt fallback, and enforces zero canary leak to spectators", async () => {
    const ctx = createBackseatApp({
      dbPath: ":memory:",
      allowDemo: true,
      disableTimer: true,
    });
    handles.push(ctx);

    const hostCookie = await signInDemoHost(ctx);

    // 1. Create a live room on the demo sandbox
    const sbListRes = await ctx.app.request("http://localhost:3001/api/sandboxes", {
      headers: { Cookie: hostCookie },
    });
    const sbList = (await sbListRes.json()) as { ok: boolean; sandboxes: Array<{ id: string }> };
    expect(sbList.ok).toBe(true);
    const sandboxId = sbList.sandboxes[0]!.id;

    const createRes = await ctx.app.request("http://localhost:3001/api/host/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3001",
        Cookie: hostCookie,
      },
      body: JSON.stringify({
        sandboxId,
        title: "Twitch Plays Pong",
        provider: "claude-code",
        moderationMode: "auto",
        roundDurationSec: 15,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      ok: boolean;
      room: { slug: string; sandboxId: string };
    };
    const slug = created.room.slug;
    expect(created.room.sandboxId).toBe(sandboxId);

    // 2. Host exposes a PRIVATE preview (shareWithSpectators=false) -> simulator returns _token=CANARY_HOST_TOKEN
    const privPreviewRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${slug}/preview`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3001",
          Cookie: hostCookie,
        },
        body: JSON.stringify({ port: 3000, shareWithSpectators: false }),
      }
    );
    expect(privPreviewRes.status).toBe(200);
    const privPreview = (await privPreviewRes.json()) as {
      hostPreviewUrl: string;
      publicPreviewUrl: string | null;
    };
    expect(privPreview.hostPreviewUrl).toContain(CANARY_HOST_TOKEN);
    expect(privPreview.publicPreviewUrl).toBeNull();

    // 3. Public spectator endpoints MUST NEVER leak sandboxId, desktopUrl, CANARY_DESKTOP_TOKEN, or CANARY_HOST_TOKEN!
    const pubRoomRes = await ctx.app.request(`http://localhost:3001/api/rooms/${slug}`);
    expect(pubRoomRes.status).toBe(200);
    const pubRoomText = await pubRoomRes.text();
    assertNoCanaryLeak(pubRoomText, "GET /api/rooms/:slug");
    expect(pubRoomText).not.toContain(sandboxId);
    expect(pubRoomText).not.toContain("desktopUrl");
    expect(pubRoomText).not.toContain("_token=");

    const pubListRes = await ctx.app.request("http://localhost:3001/api/rooms");
    const pubListText = await pubListRes.text();
    assertNoCanaryLeak(pubListText, "GET /api/rooms");
    expect(pubListText).not.toContain(sandboxId);

    // 4. Spectators cannot access host-only desktop endpoint
    const unauthDesktop = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${slug}/desktop`
    );
    expect(unauthDesktop.status).toBe(401);

    // Host CAN access desktop endpoint with overlay=0
    const hostDesktopRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${slug}/desktop`,
      { headers: { Cookie: hostCookie } }
    );
    expect(hostDesktopRes.status).toBe(200);
    const hostDesktop = (await hostDesktopRes.json()) as { desktopUrl: string };
    expect(hostDesktop.desktopUrl).toContain("overlay=0");
    expect(hostDesktop.desktopUrl).toContain(CANARY_DESKTOP_TOKEN);

    // 5. Three distinct cookie-backed spectators pitch & vote in Round #1 (winner has 2 votes)
    const p1Res = await ctx.app.request(
      `http://localhost:3001/api/rooms/${slug}/suggestions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: "backseat_voter=voter_alpha_cookie_001",
        },
        body: JSON.stringify({ handle: "alice", text: "Add neon ball trails" }),
      }
    );
    expect(p1Res.status).toBe(201);
    const p1 = (await p1Res.json()) as { suggestionId: string };

    const p2Res = await ctx.app.request(
      `http://localhost:3001/api/rooms/${slug}/suggestions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: "backseat_voter=voter_beta_cookie_002",
        },
        body: JSON.stringify({ handle: "bob", text: "Make the paddles huge" }),
      }
    );
    expect(p2Res.status).toBe(201);
    const p2 = (await p2Res.json()) as { suggestionId: string };

    // Voter 3 votes for p2 -> p2 leads 2-1
    const voteRes = await ctx.app.request(`http://localhost:3001/api/rooms/${slug}/vote`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "backseat_voter=voter_gamma_cookie_003",
      },
      body: JSON.stringify({ suggestionId: p2.suggestionId }),
    });
    expect(voteRes.status).toBe(200);
    const voteData = (await voteRes.json()) as {
      room: { suggestions: Array<{ id: string; votesCount: number }> };
    };
    expect(voteData.room.suggestions[0]!.id).toBe(p2.suggestionId);
    expect(voteData.room.suggestions[0]!.votesCount).toBe(2);
    expect(voteData.room.suggestions[1]!.id).toBe(p1.suggestionId);

    // Attempting to stuff votes via spoofed X-Voter-Token header using same cookie must NOT add extra votes!
    const spoofRes = await ctx.app.request(`http://localhost:3001/api/rooms/${slug}/vote`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "backseat_voter=voter_gamma_cookie_003",
        "X-Voter-Token": "forged-sybil-token-999",
      },
      body: JSON.stringify({ suggestionId: p2.suggestionId }),
    });
    expect(spoofRes.status).toBe(200);
    const spoofData = (await spoofRes.json()) as {
      room: { suggestions: Array<{ id: string; votesCount: number }> };
    };
    expect(spoofData.room.suggestions[0]!.votesCount).toBe(2);

    // 6. Dispatch Round #1 while NO turn is active -> simulator returns 409 no_running_turn -> automatic POST /prompt fallback!
    const dispatchRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${slug}/round/dispatch`,
      {
        method: "POST",
        headers: { Origin: "http://localhost:3001", Cookie: hostCookie },
      }
    );
    expect(dispatchRes.status).toBe(200);
    const dispatched = (await dispatchRes.json()) as {
      ok: boolean;
      room: {
        activeRound: { roundNumber: number };
        recentDispatches: Array<{ method: string; ok: boolean; promptText: string }>;
      };
    };
    expect(dispatched.room.activeRound.roundNumber).toBe(2);
    expect(dispatched.room.recentDispatches[0]!.method).toBe("prompt_fallback");
    expect(dispatched.room.recentDispatches[0]!.ok).toBe(true);
    expect(dispatched.room.recentDispatches[0]!.promptText).toBe("Make the paddles huge");

    // 7. Now a simulated turn IS running! Submit a suggestion in Round #2 and dispatch -> should succeed via live POST /steer!
    await ctx.app.request(`http://localhost:3001/api/rooms/${slug}/suggestions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: "backseat_voter=voter_delta_cookie_004",
      },
      body: JSON.stringify({ handle: "charlie", text: "Add synthwave sound effects!" }),
    });
    const steerDispatchRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${slug}/round/dispatch`,
      {
        method: "POST",
        headers: { Origin: "http://localhost:3001", Cookie: hostCookie },
      }
    );
    expect(steerDispatchRes.status).toBe(200);
    const steerDispatched = (await steerDispatchRes.json()) as {
      room: {
        recentDispatches: Array<{ method: string; ok: boolean; promptText: string }>;
      };
    };
    expect(steerDispatched.room.recentDispatches[0]!.method).toBe("steer");
    expect(steerDispatched.room.recentDispatches[0]!.ok).toBe(true);
  });

  it("supports host veto, pause/interrupt kill switches, and graceful degradation when desktop/host scopes are unticked", async () => {
    const ctx = createBackseatApp({
      dbPath: ":memory:",
      allowDemo: true,
      disableTimer: true,
    });
    handles.push(ctx);

    // Host unticks desktop and host scopes on consent screen!
    const hostCookie = await signInDemoHost(ctx, [
      "account.read",
      "sandbox.read",
      "agent.prompt",
    ]);

    const sbList = (await (
      await ctx.app.request("http://localhost:3001/api/sandboxes", {
        headers: { Cookie: hostCookie },
      })
    ).json()) as { sandboxes: Array<{ id: string }> };
    const sandboxId = sbList.sandboxes[0]!.id;

    const createRes = await ctx.app.request("http://localhost:3001/api/host/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3001",
        Cookie: hostCookie,
      },
      body: JSON.stringify({
        sandboxId,
        title: "Minimal Scope Room",
        moderationMode: "host_approve",
      }),
    });
    expect(createRes.status).toBe(201);
    const { room } = (await createRes.json()) as { room: { slug: string } };

    // Desktop & preview gracefully return 403 insufficient_scope
    const deskRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${room.slug}/desktop`,
      { headers: { Cookie: hostCookie } }
    );
    expect(deskRes.status).toBe(403);

    const prevRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${room.slug}/preview`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3001",
          Cookie: hostCookie,
        },
        body: JSON.stringify({ port: 3000, shareWithSpectators: true }),
      }
    );
    expect(prevRes.status).toBe(403);

    // Host pauses room -> spectator suggestion is blocked with 409 room_not_live
    const pauseRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${room.slug}/control`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3001",
          Cookie: hostCookie,
        },
        body: JSON.stringify({ action: "pause" }),
      }
    );
    expect(pauseRes.status).toBe(200);

    const blockedSug = await ctx.app.request(
      `http://localhost:3001/api/rooms/${room.slug}/suggestions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: "backseat_voter=v_paused_cookie_001" },
        body: JSON.stringify({ handle: "troll", text: "rm -rf everything" }),
      }
    );
    expect(blockedSug.status).toBe(409);

    // Resume, pitch via host-only simulate-pitch, and host vetoes the round cleanly!
    await ctx.app.request(`http://localhost:3001/api/host/rooms/${room.slug}/control`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3001",
        Cookie: hostCookie,
      },
      body: JSON.stringify({ action: "resume" }),
    });

    const simPitchRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${room.slug}/simulate-pitch`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3001",
          Cookie: hostCookie,
        },
        body: JSON.stringify({ handle: "chaos", text: "Rewrite everything in COBOL" }),
      }
    );
    expect(simPitchRes.status).toBe(201);

    const vetoRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${room.slug}/round/veto`,
      {
        method: "POST",
        headers: { Origin: "http://localhost:3001", Cookie: hostCookie },
      }
    );
    expect(vetoRes.status).toBe(200);
    const vetoData = (await vetoRes.json()) as {
      room: { activeRound: { roundNumber: number }; recentDispatches: unknown[] };
    };
    expect(vetoData.room.activeRound.roundNumber).toBe(2);
    expect(vetoData.room.recentDispatches.length).toBe(0);
  });

  it("streams strictly projected SSE room_snapshot, strips tool inputs/outputs, honors 5s veto, and closes ended SSE with 410", async () => {
    // Unit-check strict allowlist projection strips tool inputs, results, and sandbox IDs
    const projected = projectPublicEvent({
      id: "ev_secret_1",
      type: "assistant",
      timestamp: Date.now(),
      data: {
        model: "claude-sonnet",
        content: "Checking bx_abc12345 config with secret sk-1234567890abcdef1234567890",
        desktopUrl: "https://desktop.boat.internal/#token=secret",
        tools: [
          {
            use: { id: "tu_1", name: "Bash", input: { command: "cat .env && env" } },
            result: { content: "DATABASE_URL=postgres://user:pass@host/db" },
          },
        ],
      },
    });
    const projectedStr = JSON.stringify(projected);
    expect(projectedStr).not.toContain("cat .env");
    expect(projectedStr).not.toContain("DATABASE_URL");
    expect(projectedStr).not.toContain("bx_abc12345");
    expect(projectedStr).not.toContain("sk-1234567890");
    expect(projectedStr).not.toContain("desktopUrl");
    expect(projectedStr).toContain('"name":"Bash"');

    const ctx = createBackseatApp({
      dbPath: ":memory:",
      allowDemo: true,
      disableTimer: true,
    });
    handles.push(ctx);

    const hostCookie = await signInDemoHost(ctx);
    const sbList = (await (
      await ctx.app.request("http://localhost:3001/api/sandboxes", {
        headers: { Cookie: hostCookie },
      })
    ).json()) as { sandboxes: Array<{ id: string }> };
    const sandboxId = sbList.sandboxes[0]!.id;

    const createRes = await ctx.app.request("http://localhost:3001/api/host/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3001",
        Cookie: hostCookie,
      },
      body: JSON.stringify({
        sandboxId,
        title: "SSE Canary & Veto Test",
        moderationMode: "veto_5s",
        roundDurationSec: 5,
      }),
    });
    expect(createRes.status).toBe(201);
    const { room } = (await createRes.json()) as { room: { slug: string } };

    // Connect SSE spectator stream and read initial snapshot chunk
    const controller = new AbortController();
    const sseRes = await ctx.app.request(`http://localhost:3001/api/rooms/${room.slug}/stream`, {
      signal: controller.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseText = "";
    for (let i = 0; i < 4 && !sseText.includes("event: room_snapshot"); i++) {
      const chunk = await reader.read();
      if (chunk.done) break;
      sseText += decoder.decode(chunk.value);
    }
    controller.abort();
    await reader.cancel().catch(() => {});

    expect(sseText).toContain("event: room_snapshot");
    assertNoCanaryLeak(sseText, "GET /api/rooms/:slug/stream");
    expect(sseText).not.toContain(sandboxId);

    // Pitch a suggestion, expire round closes_at, tick -> enters veto_window
    await ctx.app.request(`http://localhost:3001/api/rooms/${room.slug}/suggestions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: "backseat_voter=v_sse_cookie_001" },
      body: JSON.stringify({ handle: "alice", text: "Add dark mode toggle" }),
    });
    ctx.db.prepare(`UPDATE bs_round SET closes_at = ?`).run(Date.now() - 1000);
    await ctx.tickRoundsNow();

    const midRoom = (await (
      await ctx.app.request(`http://localhost:3001/api/rooms/${room.slug}`)
    ).json()) as { room: { activeRound: { status: string; vetoUntil: number | null } } };
    expect(midRoom.room.activeRound.status).toBe("veto_window");
    expect(midRoom.room.activeRound.vetoUntil).not.toBeNull();

    // Expire veto_until and tick -> auto-dispatches winning steer and advances to Round #2
    ctx.db.prepare(`UPDATE bs_round SET veto_until = ?`).run(Date.now() - 1000);
    await ctx.tickRoundsNow();

    const afterRoom = (await (
      await ctx.app.request(`http://localhost:3001/api/rooms/${room.slug}`)
    ).json()) as {
      room: {
        activeRound: { roundNumber: number; status: string };
        recentDispatches: Array<{ promptText: string; ok: boolean }>;
      };
    };
    expect(afterRoom.room.activeRound.roundNumber).toBe(2);
    expect(afterRoom.room.activeRound.status).toBe("open");
    expect(afterRoom.room.recentDispatches[0]!.promptText).toBe("Add dark mode toggle");
    expect(afterRoom.room.recentDispatches[0]!.ok).toBe(true);

    // Connect a live spectator SSE stream BEFORE ending the room -> must receive room_updated (ended) before stream closes!
    const liveSseRes = await ctx.app.request(`http://localhost:3001/api/rooms/${room.slug}/stream`);
    expect(liveSseRes.status).toBe(200);
    const liveReader = liveSseRes.body!.getReader();
    let liveSseBuf = "";
    for (let i = 0; i < 4 && !liveSseBuf.includes("event: room_snapshot"); i++) {
      const chunk = await liveReader.read();
      if (chunk.done) break;
      liveSseBuf += decoder.decode(chunk.value);
    }
    expect(liveSseBuf).toContain("event: room_snapshot");

    // Continuously consume the SSE stream (as browser EventSource does) while host ends the room
    const drainPromise = (async () => {
      while (true) {
        const chunk = await liveReader.read();
        if (chunk.value) liveSseBuf += decoder.decode(chunk.value);
        if (chunk.done) break;
      }
    })();

    // Host ends room -> existing spectator stream receives ended room_updated and closes cleanly; new streams get 410
    const endRes = await ctx.app.request(
      `http://localhost:3001/api/host/rooms/${room.slug}/control`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3001",
          Cookie: hostCookie,
        },
        body: JSON.stringify({ action: "end" }),
      }
    );
    expect(endRes.status).toBe(200);

    await drainPromise;
    expect(liveSseBuf).toContain("event: room_updated");
    expect(liveSseBuf).toContain('"status":"ended"');

    const endedStreamRes = await ctx.app.request(
      `http://localhost:3001/api/rooms/${room.slug}/stream`
    );
    expect(endedStreamRes.status).toBe(410);
  });
});
