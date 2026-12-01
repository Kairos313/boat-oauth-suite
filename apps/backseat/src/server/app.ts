import crypto from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { streamSSE } from "hono/streaming";
import {
  appendOverlayZero,
  type BoatEvent,
  type BoatHarnessProvider,
  type BoatScope,
  HARNESS_CATALOG,
  isValidSandboxId,
  scrubSecrets,
} from "@suite/boat-core";
import {
  BoatApiError,
  createBoatApp,
  type BoatAppContext,
  type CreateBoatAppConfig,
  randomBase64Url,
} from "@suite/boat-core/server";
import type {
  BackseatStreamMessage,
  HostRoomDto,
  ModerationMode,
  PublicDispatchDto,
  PublicRoomDto,
  PublicRoundDto,
  PublicSuggestionDto,
  RoomStatus,
  RoundStatus,
} from "../shared/types.ts";
import { BACKSEAT_MIGRATIONS } from "./migrations.ts";

export const BACKSEAT_SCOPES: BoatScope[] = [
  "account.read",
  "sandbox.read",
  "agent.prompt",
  "desktop",
  "host",
];

interface RoomRow {
  id: string;
  slug: string;
  title: string;
  host_connection_id: string;
  host_org_id: string | null;
  host_name: string;
  sandbox_id: string;
  sandbox_name: string;
  provider: string;
  model: string | null;
  conversation_id: string | null;
  status: string;
  moderation_mode: string;
  round_duration_sec: number;
  public_preview_url: string | null;
  share_preview: number;
  created_at: number;
  ended_at: number | null;
}

interface RoundRow {
  id: string;
  room_id: string;
  round_number: number;
  status: string;
  opens_at: number;
  closes_at: number;
  veto_until: number | null;
  winning_suggestion_id: string | null;
  dispatch_method: string | null;
  dispatch_error: string | null;
  dispatched_at: number | null;
}

interface SuggestionRow {
  id: string;
  room_id: string;
  round_id: string;
  author_handle: string;
  voter_token_hash: string;
  text: string;
  votes_count: number;
  status: string;
  created_at: number;
}

interface DispatchLogRow {
  id: string;
  room_id: string;
  round_number: number;
  prompt_text: string;
  method: string;
  ok: number;
  detail: string | null;
  created_at: number;
}

export interface BackseatAppHandle extends BoatAppContext {
  close: () => void;
  tickRoundsNow: () => Promise<void>;
}

const SLUG_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
function generateRoomSlug(): string {
  const bytes = crypto.randomBytes(8);
  let out = "";
  for (let i = 0; i < 8; i++) {
    out += SLUG_ALPHABET[bytes[i]! % SLUG_ALPHABET.length];
  }
  return out;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function isSafePublicPreviewUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    // NEVER leak private Boat host _token or desktop #token to spectators!
    if (parsed.searchParams.has("_token") || parsed.searchParams.has("token")) return null;
    if (parsed.hash.toLowerCase().includes("token=")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function scrubPublicText(text: string, maxLen = 1200): string {
  const cleaned = scrubSecrets(text).replace(/\bbx_[a-z0-9]{4,32}\b/gi, "[sandbox-redacted]");
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
}

/**
 * STRICT ALLOWLIST PROJECTION for spectator-facing Boat events.
 * Never exposes tool inputs (file paths, commands, env vars), tool results (file contents, stdout),
 * desktop URLs, SSH endpoints, IPs, sandbox IDs, or tokens.
 */
export function projectPublicEvent(ev: BoatEvent): BoatEvent {
  const src = ev.data as Record<string, unknown> | undefined;
  let data: Record<string, unknown> | undefined;
  if (src && typeof src === "object") {
    data = {};
    if (typeof src.provider === "string") data.provider = src.provider;
    if (typeof src.model === "string") data.model = src.model;
    if (typeof src.status === "string") data.status = src.status;
    if (typeof src.mode === "string") data.mode = src.mode;
    if (typeof src.is_streaming === "boolean") data.is_streaming = src.is_streaming;
    if (typeof src.prompt === "string") data.prompt = scrubPublicText(src.prompt, 800);
    if (typeof src.message === "string") data.message = scrubPublicText(src.message, 800);
    if (typeof src.content === "string") data.content = scrubPublicText(src.content, 2000);
    if (typeof src.text === "string") data.text = scrubPublicText(src.text, 2000);
    if (typeof src.delta === "string") data.delta = scrubPublicText(src.delta, 800);
    if (Array.isArray(src.tools)) {
      data.tools = src.tools.slice(0, 30).map((t) => {
        const tool = (t && typeof t === "object" ? t : {}) as {
          use?: { id?: unknown; name?: unknown };
          name?: unknown;
          status?: unknown;
        };
        const name =
          typeof tool.use?.name === "string"
            ? tool.use.name
            : typeof tool.name === "string"
              ? tool.name
              : "Tool";
        const id = typeof tool.use?.id === "string" ? tool.use.id : undefined;
        const status = typeof tool.status === "string" ? tool.status : undefined;
        return {
          use: id ? { id, name } : { name },
          ...(status ? { status } : {}),
        };
      });
    }
  }
  return {
    id: ev.id,
    type: ev.type,
    timestamp: ev.timestamp,
    data,
  };
}

export const scrubPublicEvent = projectPublicEvent;

function isEventVisibleToRoom(ev: BoatEvent, room: RoomRow): boolean {
  if (ev.timestamp !== undefined && ev.timestamp !== null) {
    const ts = typeof ev.timestamp === "number" ? ev.timestamp : Date.parse(String(ev.timestamp));
    if (Number.isFinite(ts) && ts < room.created_at - 2_000) {
      return false;
    }
  }
  if (room.conversation_id && ev.data && typeof ev.data === "object") {
    const d = ev.data as Record<string, unknown>;
    const conv =
      typeof d.conversationId === "string"
        ? d.conversationId
        : typeof d.conversation_id === "string"
          ? d.conversation_id
          : null;
    if (conv && conv !== room.conversation_id) {
      return false;
    }
  }
  return true;
}

const MAX_SPECTATORS_PER_ROOM = 200;

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function createBackseatApp(
  overrides: Partial<CreateBoatAppConfig> & { disableTimer?: boolean } = {}
): BackseatAppHandle {
  const port = Number(process.env.BACKSEAT_WEB_PORT ?? process.env.PORT ?? 3001);
  const boatCtx = createBoatApp({
    appName: "Backseat",
    appSlug: "backseat",
    requestedScopes: BACKSEAT_SCOPES,
    dbPath: overrides.dbPath ?? process.env.BACKSEAT_DB_PATH ?? ".data/backseat.sqlite",
    migrationsNamespace: "backseat",
    migrations: BACKSEAT_MIGRATIONS,
    clientId:
      overrides.clientId ??
      process.env.BACKSEAT_BOAT_CLIENT_ID ??
      process.env.BACKSEAT_CLIENT_ID ??
      "",
    clientSecret:
      overrides.clientSecret ??
      process.env.BACKSEAT_BOAT_CLIENT_SECRET ??
      process.env.BACKSEAT_CLIENT_SECRET ??
      "",
    redirectUri:
      overrides.redirectUri ??
      process.env.BACKSEAT_REDIRECT_URI ??
      `http://localhost:${port}/auth/boat/callback`,
    allowedOrigins: overrides.allowedOrigins ?? [
      "http://localhost:3001",
      "http://localhost:3101",
      `http://localhost:${port}`,
    ],
    allowDemo: overrides.allowDemo,
    boatOrigin: overrides.boatOrigin,
    encKeyHex: overrides.encKeyHex,
    liveFetch: overrides.liveFetch,
  });

  const { app, db, hub, getBoatClient, getBoatClientByConnection } = boatCtx;

  // Per-room SSE listeners, active stream closers, and bounded rate limit map
  const roomListeners = new Map<string, Set<(msg: BackseatStreamMessage) => void | Promise<void>>>();
  const roomStreamClosers = new Map<string, Set<() => void>>();
  const voterLastSuggestAt = new Map<string, number>();
  const dispatchingRounds = new Set<string>();

  function closeAllRoomStreams(roomId: string): void {
    const closers = roomStreamClosers.get(roomId);
    if (!closers) return;
    for (const closeFn of [...closers]) {
      try {
        closeFn();
      } catch {
        // Ignore already-closed stream
      }
    }
    roomStreamClosers.delete(roomId);
  }

  function getSpectatorCount(roomId: string): number {
    return roomListeners.get(roomId)?.size ?? 0;
  }

  function broadcastRoom(roomId: string, msg: BackseatStreamMessage): Promise<void> {
    const set = roomListeners.get(roomId);
    if (!set || set.size === 0) return Promise.resolve();
    const pending: Promise<void>[] = [];
    for (const fn of [...set]) {
      try {
        const res = fn(msg);
        if (res && typeof (res as Promise<void>).then === "function") {
          pending.push((res as Promise<void>).catch(() => {}));
        }
      } catch {
        // Ignore dead listener
      }
    }
    return pending.length > 0 ? Promise.all(pending).then(() => undefined) : Promise.resolve();
  }

  function getRoomBySlug(slug: string): RoomRow | null {
    const row = db.prepare(`SELECT * FROM bs_room WHERE slug = ?`).get(slug) as RoomRow | undefined;
    return row ?? null;
  }

  function getRoomById(id: string): RoomRow | null {
    const row = db.prepare(`SELECT * FROM bs_room WHERE id = ?`).get(id) as RoomRow | undefined;
    return row ?? null;
  }

  function getActiveRound(roomId: string): RoundRow | null {
    const row = db
      .prepare(`SELECT * FROM bs_round WHERE room_id = ? ORDER BY round_number DESC LIMIT 1`)
      .get(roomId) as RoundRow | undefined;
    return row ?? null;
  }

  function createNextRound(room: RoomRow, prevNumber: number): RoundRow {
    const now = Date.now();
    const id = `rnd_${randomBase64Url(10)}`;
    const roundNumber = prevNumber + 1;
    const closesAt = now + room.round_duration_sec * 1000;
    db.prepare(
      `INSERT OR IGNORE INTO bs_round (id, room_id, round_number, status, opens_at, closes_at)
       VALUES (?, ?, ?, 'open', ?, ?)`
    ).run(id, room.id, roundNumber, now, closesAt);
    return db
      .prepare(`SELECT * FROM bs_round WHERE room_id = ? AND round_number = ?`)
      .get(room.id, roundNumber) as unknown as RoundRow;
  }

  function buildPublicRoomDto(room: RoomRow, voterTokenHash: string | null = null): PublicRoomDto {
    const round = getActiveRound(room.id);
    let suggestions: PublicSuggestionDto[] = [];
    let myVoteSuggestionId: string | null = null;
    let winningText: string | null = null;

    if (round) {
      const sRows = db
        .prepare(
          `SELECT id, room_id, round_id, author_handle, text, votes_count, status, created_at
           FROM bs_suggestion
           WHERE round_id = ?
           ORDER BY votes_count DESC, created_at ASC
           LIMIT 50`
        )
        .all(round.id) as unknown as SuggestionRow[];

      suggestions = sRows.map((s) => ({
        id: s.id,
        roundId: s.round_id,
        authorHandle: s.author_handle,
        text: s.text,
        votesCount: s.votes_count,
        status: s.status as PublicSuggestionDto["status"],
        createdAt: s.created_at,
      }));

      if (round.winning_suggestion_id) {
        const winner = suggestions.find((s) => s.id === round.winning_suggestion_id);
        winningText = winner?.text ?? null;
      }

      if (voterTokenHash) {
        const vote = db
          .prepare(`SELECT suggestion_id FROM bs_vote WHERE round_id = ? AND voter_token_hash = ?`)
          .get(round.id, voterTokenHash) as { suggestion_id: string } | undefined;
        myVoteSuggestionId = vote?.suggestion_id ?? null;
      }
    }

    const dRows = db
      .prepare(
        `SELECT id, room_id, round_number, prompt_text, method, ok, detail, created_at
         FROM bs_dispatch_log
         WHERE room_id = ?
         ORDER BY created_at DESC
         LIMIT 25`
      )
      .all(room.id) as unknown as DispatchLogRow[];

    const recentDispatches: PublicDispatchDto[] = dRows.map((d) => ({
      id: d.id,
      roundNumber: d.round_number,
      promptText: scrubPublicText(d.prompt_text, 400),
      method: d.method as PublicDispatchDto["method"],
      ok: d.ok === 1,
      detail: d.detail ? scrubPublicText(d.detail, 240) : null,
      createdAt: d.created_at,
    }));

    const activeRound: PublicRoundDto | null = round
      ? {
          id: round.id,
          roundNumber: round.round_number,
          status: round.status as RoundStatus,
          opensAt: round.opens_at,
          closesAt: round.closes_at,
          vetoUntil: round.veto_until,
          winningSuggestionId: round.winning_suggestion_id,
          winningText,
          dispatchMethod: round.dispatch_method as PublicRoundDto["dispatchMethod"],
          dispatchError: round.dispatch_error ? scrubPublicText(round.dispatch_error, 240) : null,
          dispatchedAt: round.dispatched_at,
        }
      : null;

    return {
      slug: room.slug,
      title: room.title,
      hostName: room.host_name,
      sandboxLabel: room.sandbox_name,
      provider: room.provider as BoatHarnessProvider,
      status: room.status as RoomStatus,
      moderationMode: room.moderation_mode as ModerationMode,
      roundDurationSec: room.round_duration_sec,
      spectatorCount: getSpectatorCount(room.id),
      publicPreviewUrl:
        room.share_preview === 1 ? isSafePublicPreviewUrl(room.public_preview_url) : null,
      createdAt: room.created_at,
      endedAt: room.ended_at,
      activeRound,
      suggestions,
      recentDispatches,
      myVoteSuggestionId,
    };
  }

  function buildHostRoomDto(room: RoomRow): HostRoomDto {
    const pub = buildPublicRoomDto(room, null);
    return {
      ...pub,
      sandboxId: room.sandbox_id,
      model: room.model,
      conversationId: room.conversation_id,
      sharePreview: room.share_preview === 1,
      isHost: true,
    };
  }

  function getOrIssueVoterTokenHash(c: Context): string {
    let raw = getCookie(c, "backseat_voter");
    if (!raw || raw.length < 12) {
      raw = randomBase64Url(18);
      setCookie(c, "backseat_voter", raw, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/",
        maxAge: 7 * 24 * 60 * 60,
        secure: process.env.NODE_ENV === "production",
      });
    }
    return sha256Hex(`ck:${raw}`);
  }

  function getExistingVoterTokenHash(c: Context): string | null {
    const raw = getCookie(c, "backseat_voter");
    return raw && raw.length >= 12 ? sha256Hex(`ck:${raw}`) : null;
  }

  /**
   * Dispatches winning crowd steer text to Boat API:
   * 1. Attempts POST /sandboxes/{id}/steer
   * 2. On 409 no_running_turn:
   *    - reason === "turn_not_started": retries once after 400ms
   *    - reason === "turn_ended" | "no_turn" | "not_running" (or retry fail): falls back to POST /prompt
   *    - reason === "delivery_failed": records failure cleanly without crashing
   */
  async function dispatchSteerOrPrompt(
    room: RoomRow,
    round: RoundRow,
    suggestion: SuggestionRow
  ): Promise<{ method: "steer" | "prompt_fallback"; ok: boolean; detail: string | null }> {
    const client = getBoatClientByConnection(room.host_connection_id, room.host_org_id);
    const crowdMessage = `[Backseat Crowd • Round #${round.round_number} • ${suggestion.votes_count} vote${suggestion.votes_count === 1 ? "" : "s"} by @${suggestion.author_handle}]: ${suggestion.text}`;

    const trySteer = async () =>
      client.steerSandbox(room.sandbox_id, {
        message: crowdMessage,
        conversation: room.conversation_id ?? undefined,
      });

    try {
      await trySteer();
      return { method: "steer", ok: true, detail: "Delivered live mid-turn via POST /steer" };
    } catch (err) {
      if (err instanceof BoatApiError && err.status === 409 && err.code === "no_running_turn") {
        const reason = String(err.details?.reason ?? "no_turn");

        if (reason === "turn_not_started") {
          await sleep(400);
          try {
            await trySteer();
            return {
              method: "steer",
              ok: true,
              detail: "Delivered mid-turn via POST /steer after brief turn_not_started retry",
            };
          } catch {
            // Fall through to prompt fallback
          }
        }

        if (reason === "delivery_failed") {
          return {
            method: "steer",
            ok: false,
            detail: "Agent turn could not accept steer message (delivery_failed)",
          };
        }

        // Fallback to POST /prompt for turn_ended / no_turn / not_running
        try {
          const promptRes = await client.promptSandbox(room.sandbox_id, {
            prompt: crowdMessage,
            provider: room.provider as BoatHarnessProvider,
            model: room.model ?? undefined,
            conversationId: room.conversation_id ?? undefined,
          });
          if (promptRes.conversationId && promptRes.conversationId !== room.conversation_id) {
            db.prepare(`UPDATE bs_room SET conversation_id = ? WHERE id = ?`).run(
              promptRes.conversationId,
              room.id
            );
          }
          return {
            method: "prompt_fallback",
            ok: true,
            detail: `No active turn (${reason}) — started new turn via POST /prompt`,
          };
        } catch (fallbackErr) {
          const code = fallbackErr instanceof BoatApiError ? fallbackErr.code : "upstream_error";
          return { method: "prompt_fallback", ok: false, detail: `Prompt fallback failed (${code})` };
        }
      }

      const code = err instanceof BoatApiError ? err.code : "upstream_error";
      return { method: "steer", ok: false, detail: `Steer delivery failed (${code})` };
    }
  }

  async function executeRoundDispatch(room: RoomRow, round: RoundRow, winner: SuggestionRow): Promise<void> {
    if (dispatchingRounds.has(round.id)) return;
    dispatchingRounds.add(round.id);
    try {
      // Re-read room and round fresh to prevent racing with pause/end/veto
      const currentRoom = getRoomById(room.id);
      const currentRound = db
        .prepare(`SELECT * FROM bs_round WHERE id = ?`)
        .get(round.id) as RoundRow | undefined;
      if (
        !currentRoom ||
        currentRoom.status !== "live" ||
        !currentRound ||
        (currentRound.status !== "open" && currentRound.status !== "veto_window")
      ) {
        return;
      }

      const result = await dispatchSteerOrPrompt(currentRoom, currentRound, winner);
      const now = Date.now();

      db.prepare(`UPDATE bs_suggestion SET status = 'won' WHERE id = ?`).run(winner.id);
      db.prepare(
        `UPDATE bs_round
         SET status = 'dispatched',
             winning_suggestion_id = ?,
             dispatch_method = ?,
             dispatch_error = ?,
             dispatched_at = ?
         WHERE id = ?`
      ).run(winner.id, result.method, result.ok ? null : result.detail, now, currentRound.id);

      db.prepare(
        `INSERT INTO bs_dispatch_log (id, room_id, round_number, prompt_text, method, ok, detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `dsp_${randomBase64Url(10)}`,
        currentRoom.id,
        currentRound.round_number,
        winner.text,
        result.method,
        result.ok ? 1 : 0,
        result.detail,
        now
      );

      // Re-fetch room in case conversation_id or status changed during upstream call
      const freshRoom = getRoomById(currentRoom.id);
      if (freshRoom && freshRoom.status === "live") {
        createNextRound(freshRoom, currentRound.round_number);
        broadcastRoom(freshRoom.id, {
          type: "room_updated",
          room: buildPublicRoomDto(freshRoom),
        });
      }
    } finally {
      dispatchingRounds.delete(round.id);
    }
  }

  async function finalizeRoundSelection(
    room: RoomRow,
    round: RoundRow,
    forceImmediate = false
  ): Promise<void> {
    if (dispatchingRounds.has(round.id)) return;
    const currentRoom = getRoomById(room.id);
    const currentRound = db
      .prepare(`SELECT * FROM bs_round WHERE id = ?`)
      .get(round.id) as RoundRow | undefined;
    if (!currentRoom || currentRoom.status !== "live" || !currentRound || currentRound.status !== "open") {
      return;
    }

    const top = db
      .prepare(
        `SELECT * FROM bs_suggestion
         WHERE round_id = ? AND status = 'pending'
         ORDER BY votes_count DESC, created_at ASC
         LIMIT 1`
      )
      .get(currentRound.id) as SuggestionRow | undefined;

    if (!top) {
      // No suggestions submitted during this window; seamlessly roll into next round window
      const now = Date.now();
      db.prepare(`UPDATE bs_round SET closes_at = ? WHERE id = ?`).run(
        now + currentRoom.round_duration_sec * 1000,
        currentRound.id
      );
      broadcastRoom(currentRoom.id, { type: "room_updated", room: buildPublicRoomDto(currentRoom) });
      return;
    }

    if (!forceImmediate && currentRoom.moderation_mode === "host_approve") {
      db.prepare(
        `UPDATE bs_round SET status = 'veto_window', winning_suggestion_id = ?, veto_until = NULL WHERE id = ?`
      ).run(top.id, currentRound.id);
      broadcastRoom(currentRoom.id, { type: "room_updated", room: buildPublicRoomDto(currentRoom) });
      return;
    }

    if (!forceImmediate && currentRoom.moderation_mode === "veto_5s") {
      const vetoUntil = Date.now() + 5_000;
      db.prepare(
        `UPDATE bs_round SET status = 'veto_window', winning_suggestion_id = ?, veto_until = ? WHERE id = ?`
      ).run(top.id, vetoUntil, currentRound.id);
      broadcastRoom(currentRoom.id, { type: "room_updated", room: buildPublicRoomDto(currentRoom) });
      return;
    }

    await executeRoundDispatch(currentRoom, currentRound, top);
  }

  async function tickRoundsNow(): Promise<void> {
    const now = Date.now();
    const liveRooms = db
      .prepare(`SELECT * FROM bs_room WHERE status = 'live'`)
      .all() as unknown as RoomRow[];

    for (const room of liveRooms) {
      const freshRoom = getRoomById(room.id);
      if (!freshRoom || freshRoom.status !== "live") continue;
      const round = getActiveRound(freshRoom.id);
      if (!round || dispatchingRounds.has(round.id)) continue;

      if (round.status === "open" && now >= round.closes_at) {
        await finalizeRoundSelection(freshRoom, round, false);
      } else if (
        round.status === "veto_window" &&
        round.veto_until !== null &&
        now >= round.veto_until &&
        round.winning_suggestion_id
      ) {
        const winner = db
          .prepare(`SELECT * FROM bs_suggestion WHERE id = ? AND status = 'pending'`)
          .get(round.winning_suggestion_id) as SuggestionRow | undefined;
        if (winner) {
          await executeRoundDispatch(freshRoom, round, winner);
        }
      }
    }
  }

  let timerHandle: ReturnType<typeof setInterval> | null = null;
  if (!overrides.disableTimer) {
    timerHandle = setInterval(() => {
      void tickRoundsNow();
    }, 1000);
    timerHandle.unref?.();
  }

  // =========================================================================
  // HOST ROUTES (authenticated + host_connection_id verified)
  // =========================================================================

  function requireOwnedRoom(
    c: Context
  ):
    | { error: Response }
    | { ctx: NonNullable<ReturnType<typeof getBoatClient>>; room: RoomRow } {
    const ctx = getBoatClient(c);
    if (!ctx) return { error: c.json({ ok: false, code: "unauthorized" }, 401) };
    const slug = c.req.param("slug") ?? "";
    const room = getRoomBySlug(slug);
    if (!room) return { error: c.json({ ok: false, code: "room_not_found" }, 404) };
    if (room.host_connection_id !== ctx.connection.id) {
      return { error: c.json({ ok: false, code: "forbidden" }, 403) };
    }
    return { ctx, room };
  }

  app.get("/api/host/rooms", (c) => {
    const ctx = getBoatClient(c);
    if (!ctx) return c.json({ ok: false, code: "unauthorized" }, 401);
    const rows = db
      .prepare(`SELECT * FROM bs_room WHERE host_connection_id = ? ORDER BY created_at DESC LIMIT 20`)
      .all(ctx.connection.id) as unknown as RoomRow[];
    return c.json({ ok: true, rooms: rows.map((r) => buildHostRoomDto(r)) });
  });

  app.post("/api/host/rooms", async (c) => {
    const ctx = getBoatClient(c);
    if (!ctx) return c.json({ ok: false, code: "unauthorized" }, 401);

    if (!ctx.grantedScopes.includes("agent.prompt")) {
      return c.json(
        {
          ok: false,
          code: "insufficient_scope",
          requiredScope: "agent.prompt",
          message: "Backseat requires agent.prompt scope to steer the sandbox.",
        },
        403
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      sandboxId?: string;
      title?: string;
      provider?: string;
      model?: string;
      initialPrompt?: string;
      moderationMode?: ModerationMode;
      roundDurationSec?: number;
    };

    const sandboxId = body.sandboxId?.trim() ?? "";
    if (!isValidSandboxId(sandboxId)) {
      return c.json({ ok: false, code: "invalid_sandbox_id", message: "Invalid sandbox ID." }, 400);
    }

    const provider = (body.provider ?? "claude-code") as BoatHarnessProvider;
    if (!HARNESS_CATALOG[provider]) {
      return c.json({ ok: false, code: "invalid_provider", message: "Unknown harness provider." }, 400);
    }

    const moderationMode: ModerationMode =
      body.moderationMode === "auto" ||
      body.moderationMode === "veto_5s" ||
      body.moderationMode === "host_approve"
        ? body.moderationMode
        : "host_approve";

    const roundDurationSec = Math.min(120, Math.max(5, Number(body.roundDurationSec ?? 20) || 20));
    const title = (body.title?.trim() || "Live Coding Arena").slice(0, 80);

    // Verify host has access to this sandbox via Boat API (and grab safe display name)
    const sandbox = await ctx.client.getSandbox(sandboxId);
    const sandboxName = sandbox.name || `sandbox-${sandboxId.slice(-4)}`;

    const hostName = ctx.connection.boat_user_name?.trim() || "Host";

    const id = `rm_${randomBase64Url(10)}`;
    const slug = generateRoomSlug();
    const now = Date.now();
    let conversationId: string | null = null;

    // Optional initial kickoff prompt
    const initialPrompt = body.initialPrompt?.trim();
    if (initialPrompt) {
      const promptRes = await ctx.client.promptSandbox(sandboxId, {
        prompt: initialPrompt,
        provider,
        model: body.model?.trim() || undefined,
      });
      conversationId = promptRes.conversationId ?? null;
    }

    db.prepare(
      `INSERT INTO bs_room (
        id, slug, title, host_connection_id, host_org_id, host_name,
        sandbox_id, sandbox_name, provider, model, conversation_id,
        status, moderation_mode, round_duration_sec, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?, ?, ?)`
    ).run(
      id,
      slug,
      title,
      ctx.connection.id,
      ctx.orgId,
      hostName,
      sandboxId,
      sandboxName,
      provider,
      body.model?.trim() || null,
      conversationId,
      moderationMode,
      roundDurationSec,
      now
    );

    const room = getRoomById(id)!;
    createNextRound(room, 0);

    if (initialPrompt) {
      db.prepare(
        `INSERT INTO bs_dispatch_log (id, room_id, round_number, prompt_text, method, ok, detail, created_at)
         VALUES (?, ?, 0, ?, 'host_direct', 1, 'Initial host task prompt', ?)`
      ).run(`dsp_${randomBase64Url(10)}`, room.id, initialPrompt, now);
    }

    return c.json({ ok: true, room: buildHostRoomDto(room) }, 201);
  });

  app.get("/api/host/rooms/:slug", (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    return c.json({ ok: true, room: buildHostRoomDto(owned.room) });
  });

  app.patch("/api/host/rooms/:slug/settings", async (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    const body = (await c.req.json().catch(() => ({}))) as {
      moderationMode?: ModerationMode;
      roundDurationSec?: number;
      sharePreview?: boolean;
    };

    const nextMode =
      body.moderationMode === "auto" ||
      body.moderationMode === "veto_5s" ||
      body.moderationMode === "host_approve"
        ? body.moderationMode
        : owned.room.moderation_mode;

    const nextDuration =
      body.roundDurationSec !== undefined
        ? Math.min(120, Math.max(5, Number(body.roundDurationSec) || owned.room.round_duration_sec))
        : owned.room.round_duration_sec;

    const nextShare =
      typeof body.sharePreview === "boolean"
        ? body.sharePreview
          ? 1
          : 0
        : owned.room.share_preview;

    db.prepare(
      `UPDATE bs_room SET moderation_mode = ?, round_duration_sec = ?, share_preview = ? WHERE id = ?`
    ).run(nextMode, nextDuration, nextShare, owned.room.id);

    const fresh = getRoomById(owned.room.id)!;
    broadcastRoom(fresh.id, { type: "room_updated", room: buildPublicRoomDto(fresh) });
    return c.json({ ok: true, room: buildHostRoomDto(fresh) });
  });

  app.post("/api/host/rooms/:slug/control", async (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: "pause" | "resume" | "interrupt" | "end";
    };

    const { room, ctx } = owned;
    const now = Date.now();

    if (body.action === "pause") {
      db.prepare(`UPDATE bs_room SET status = 'paused' WHERE id = ?`).run(room.id);
    } else if (body.action === "resume") {
      if (room.status === "ended") {
        return c.json({ ok: false, code: "room_ended", message: "Ended rooms cannot be resumed." }, 409);
      }
      db.prepare(`UPDATE bs_room SET status = 'live' WHERE id = ?`).run(room.id);
      const round = getActiveRound(room.id);
      if (round && round.status === "open") {
        db.prepare(`UPDATE bs_round SET closes_at = ? WHERE id = ?`).run(
          now + room.round_duration_sec * 1000,
          round.id
        );
      }
    } else if (body.action === "end") {
      db.prepare(`UPDATE bs_room SET status = 'ended', ended_at = ? WHERE id = ?`).run(now, room.id);
      const endedRoom = getRoomById(room.id)!;
      await Promise.race([
        broadcastRoom(endedRoom.id, { type: "room_updated", room: buildPublicRoomDto(endedRoom) }),
        new Promise<void>((resolve) => setTimeout(resolve, 150)),
      ]);
      // Sever all spectator SSE streams and upstream hub subscriptions after flushing ended frame
      closeAllRoomStreams(endedRoom.id);
      return c.json({ ok: true, room: buildHostRoomDto(endedRoom) });
    } else if (body.action === "interrupt") {
      await ctx.client.interruptSandbox(
        room.sandbox_id,
        room.conversation_id ?? undefined
      );
      db.prepare(
        `INSERT INTO bs_dispatch_log (id, room_id, round_number, prompt_text, method, ok, detail, created_at)
         VALUES (?, ?, ?, 'Host triggered agent interrupt', 'interrupt', 1, 'POST /interrupt executed', ?)`
      ).run(
        `dsp_${randomBase64Url(10)}`,
        room.id,
        getActiveRound(room.id)?.round_number ?? 0,
        now
      );
    } else {
      return c.json({ ok: false, code: "invalid_action" }, 400);
    }

    const fresh = getRoomById(room.id)!;
    broadcastRoom(fresh.id, { type: "room_updated", room: buildPublicRoomDto(fresh) });
    return c.json({ ok: true, room: buildHostRoomDto(fresh) });
  });

  app.post("/api/host/rooms/:slug/prompt", async (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    const body = (await c.req.json().catch(() => ({}))) as { prompt?: string; steer?: boolean };
    const text = body.prompt?.trim();
    if (!text) return c.json({ ok: false, code: "empty_prompt" }, 400);

    const { room, ctx } = owned;
    const now = Date.now();
    let method: "steer" | "host_direct" = "host_direct";
    let detail = "Direct host prompt sent";

    if (body.steer) {
      try {
        await ctx.client.steerSandbox(room.sandbox_id, {
          message: text,
          conversation: room.conversation_id ?? undefined,
        });
        method = "steer";
        detail = "Direct host mid-turn steer";
      } catch (err) {
        if (err instanceof BoatApiError && err.status === 409 && err.code === "no_running_turn") {
          const res = await ctx.client.promptSandbox(room.sandbox_id, {
            prompt: text,
            provider: room.provider as BoatHarnessProvider,
            model: room.model ?? undefined,
            conversationId: room.conversation_id ?? undefined,
          });
          if (res.conversationId) {
            db.prepare(`UPDATE bs_room SET conversation_id = ? WHERE id = ?`).run(
              res.conversationId,
              room.id
            );
          }
          detail = "Host steer fell back to POST /prompt (no active turn)";
        } else {
          throw err;
        }
      }
    } else {
      const res = await ctx.client.promptSandbox(room.sandbox_id, {
        prompt: text,
        provider: room.provider as BoatHarnessProvider,
        model: room.model ?? undefined,
        conversationId: room.conversation_id ?? undefined,
      });
      if (res.conversationId) {
        db.prepare(`UPDATE bs_room SET conversation_id = ? WHERE id = ?`).run(
          res.conversationId,
          room.id
        );
      }
    }

    db.prepare(
      `INSERT INTO bs_dispatch_log (id, room_id, round_number, prompt_text, method, ok, detail, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
    ).run(
      `dsp_${randomBase64Url(10)}`,
      room.id,
      getActiveRound(room.id)?.round_number ?? 0,
      text,
      method,
      detail,
      now
    );

    const fresh = getRoomById(room.id)!;
    broadcastRoom(fresh.id, { type: "room_updated", room: buildPublicRoomDto(fresh) });
    return c.json({ ok: true, room: buildHostRoomDto(fresh) });
  });

  // Host-only crowd pitch simulator (replaces any public rate-limit/voter-token bypass)
  app.post("/api/host/rooms/:slug/simulate-pitch", async (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    const { room } = owned;
    if (room.status !== "live") {
      return c.json({ ok: false, code: "room_not_live" }, 409);
    }
    const round = getActiveRound(room.id);
    if (!round || round.status !== "open") {
      return c.json({ ok: false, code: "round_not_open" }, 409);
    }
    const body = (await c.req.json().catch(() => ({}))) as { text?: string; handle?: string };
    const text = (body.text ?? "").trim().replace(/\s+/g, " ");
    if (text.length < 2 || text.length > 280) {
      return c.json({ ok: false, code: "invalid_suggestion" }, 400);
    }
    const handle = ((body.handle ?? "viewer").trim().replace(/[^a-zA-Z0-9_.-]/g, "") || "viewer").slice(
      0,
      24
    );

    const voterHash = sha256Hex(`sim:${randomBase64Url(12)}`);
    const now = Date.now();
    const suggestionId = `sug_${randomBase64Url(10)}`;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        `INSERT INTO bs_suggestion (id, room_id, round_id, author_handle, voter_token_hash, text, votes_count, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?)`
      ).run(suggestionId, room.id, round.id, handle, voterHash, text, now);

      db.prepare(
        `INSERT INTO bs_vote (round_id, voter_token_hash, suggestion_id, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(round.id, voterHash, suggestionId, now);

      db.prepare(
        `UPDATE bs_suggestion
         SET votes_count = (SELECT COUNT(*) FROM bs_vote WHERE bs_vote.suggestion_id = bs_suggestion.id)
         WHERE round_id = ?`
      ).run(round.id);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }

    const fresh = getRoomById(room.id)!;
    broadcastRoom(fresh.id, { type: "room_updated", room: buildPublicRoomDto(fresh) });
    return c.json({ ok: true, suggestionId, room: buildHostRoomDto(fresh) }, 201);
  });

  app.post("/api/host/rooms/:slug/round/:action", async (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    const action = c.req.param("action");
    const { room } = owned;
    const round = getActiveRound(room.id);
    if (!round) return c.json({ ok: false, code: "no_active_round" }, 404);

    if (action === "dispatch") {
      if (dispatchingRounds.has(round.id)) {
        return c.json({ ok: false, code: "dispatch_in_progress" }, 409);
      }
      if (round.status === "veto_window" && round.winning_suggestion_id) {
        const winner = db
          .prepare(`SELECT * FROM bs_suggestion WHERE id = ?`)
          .get(round.winning_suggestion_id) as SuggestionRow | undefined;
        if (winner) {
          await executeRoundDispatch(room, round, winner);
        }
      } else {
        await finalizeRoundSelection(room, round, true);
      }
    } else if (action === "veto") {
      if (dispatchingRounds.has(round.id)) {
        return c.json(
          { ok: false, code: "dispatch_in_progress", message: "Round dispatch is already in progress." },
          409
        );
      }
      if (round.winning_suggestion_id) {
        db.prepare(`UPDATE bs_suggestion SET status = 'rejected' WHERE id = ?`).run(
          round.winning_suggestion_id
        );
      }
      db.prepare(`UPDATE bs_round SET status = 'vetoed' WHERE id = ?`).run(round.id);
      if (room.status === "live") {
        createNextRound(room, round.round_number);
      }
      const fresh = getRoomById(room.id)!;
      broadcastRoom(fresh.id, { type: "room_updated", room: buildPublicRoomDto(fresh) });
    } else {
      return c.json({ ok: false, code: "invalid_action" }, 400);
    }

    const fresh = getRoomById(room.id)!;
    return c.json({ ok: true, room: buildHostRoomDto(fresh) });
  });

  // Host-ONLY on-demand desktop URL — NEVER accessible to spectators!
  app.get("/api/host/rooms/:slug/desktop", async (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    if (!owned.ctx.grantedScopes.includes("desktop")) {
      return c.json(
        {
          ok: false,
          code: "insufficient_scope",
          requiredScope: "desktop",
          message: "Desktop scope was not granted during Sign in with Boat.",
        },
        403
      );
    }
    const desktop = await owned.ctx.client.getDesktopUrl(owned.room.sandbox_id, {
      theme: "dark",
    });
    return c.json({
      ok: true,
      desktopUrl: desktop.desktopUrl ? appendOverlayZero(desktop.desktopUrl) : null,
      provisioning: desktop.provisioning ?? false,
    });
  });

  // Host opt-in preview port publisher (only public URLs without _token are shareable)
  app.post("/api/host/rooms/:slug/preview", async (c) => {
    const owned = requireOwnedRoom(c);
    if ("error" in owned) return owned.error;
    if (!owned.ctx.grantedScopes.includes("host")) {
      return c.json(
        {
          ok: false,
          code: "insufficient_scope",
          requiredScope: "host",
          message: "Host scope was not granted during Sign in with Boat.",
        },
        403
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      port?: number;
      shareWithSpectators?: boolean;
    };
    const portNum = Number(body.port ?? 3000);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return c.json({ ok: false, code: "invalid_port" }, 400);
    }
    const shareWithSpectators = Boolean(body.shareWithSpectators);
    const exposed = await owned.ctx.client.exposePort(
      owned.room.sandbox_id,
      portNum,
      shareWithSpectators
    );

    // Only store in public_preview_url if host explicitly opted in AND URL is safe (no _token)
    const safePublic = shareWithSpectators ? isSafePublicPreviewUrl(exposed.url) : null;
    db.prepare(`UPDATE bs_room SET public_preview_url = ?, share_preview = ? WHERE id = ?`).run(
      safePublic,
      safePublic ? 1 : 0,
      owned.room.id
    );

    const fresh = getRoomById(owned.room.id)!;
    broadcastRoom(fresh.id, { type: "room_updated", room: buildPublicRoomDto(fresh) });

    return c.json({
      ok: true,
      hostPreviewUrl: exposed.url,
      publicPreviewUrl: safePublic,
      room: buildHostRoomDto(fresh),
    });
  });

  // =========================================================================
  // PUBLIC SPECTATOR ROUTES (ZERO sandboxId / desktopUrl / host token leakage!)
  // =========================================================================

  app.get("/api/rooms", (c) => {
    const rows = db
      .prepare(`SELECT * FROM bs_room WHERE status IN ('live', 'paused') ORDER BY created_at DESC LIMIT 20`)
      .all() as unknown as RoomRow[];
    return c.json({
      ok: true,
      rooms: rows.map((r) => buildPublicRoomDto(r, null)),
    });
  });

  app.get("/api/rooms/:slug", (c) => {
    const room = getRoomBySlug(c.req.param("slug"));
    if (!room) return c.json({ ok: false, code: "room_not_found" }, 404);
    const voterHash = getExistingVoterTokenHash(c);
    const events =
      room.status === "ended"
        ? []
        : hub
            .getFoldedEvents(room.host_connection_id, room.sandbox_id, room.host_org_id)
            .filter((ev) => isEventVisibleToRoom(ev, room))
            .map(projectPublicEvent);
    return c.json({
      ok: true,
      room: buildPublicRoomDto(room, voterHash),
      events,
    });
  });

  app.post("/api/rooms/:slug/suggestions", async (c) => {
    const room = getRoomBySlug(c.req.param("slug"));
    if (!room) return c.json({ ok: false, code: "room_not_found" }, 404);
    if (room.status !== "live") {
      return c.json({ ok: false, code: "room_not_live", message: "Room is currently paused or ended." }, 409);
    }

    const round = getActiveRound(room.id);
    if (!round || round.status !== "open") {
      return c.json(
        { ok: false, code: "round_not_open", message: "Current voting round is resolving — wait a moment!" },
        409
      );
    }

    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      handle?: string;
    };
    const text = (body.text ?? "").trim().replace(/\s+/g, " ");
    if (text.length < 2 || text.length > 280) {
      return c.json(
        { ok: false, code: "invalid_suggestion", message: "Steer prompt must be 2–280 characters." },
        400
      );
    }
    const handle = ((body.handle ?? "anon").trim().replace(/[^a-zA-Z0-9_.-]/g, "") || "anon").slice(
      0,
      24
    );

    const voterHash = getOrIssueVoterTokenHash(c);
    const rateKey = `${room.id}:${voterHash}`;
    const lastAt = voterLastSuggestAt.get(rateKey) ?? 0;
    const now = Date.now();
    if (now - lastAt < 3_000) {
      return c.json(
        { ok: false, code: "rate_limited", message: "Please wait a couple seconds between suggestions." },
        429
      );
    }
    if (voterLastSuggestAt.size > 5_000) {
      for (const [k, ts] of voterLastSuggestAt) {
        if (now - ts > 60_000) voterLastSuggestAt.delete(k);
      }
    }
    voterLastSuggestAt.set(rateKey, now);

    const suggestionId = `sug_${randomBase64Url(10)}`;
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        `INSERT INTO bs_suggestion (id, room_id, round_id, author_handle, voter_token_hash, text, votes_count, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', ?)`
      ).run(suggestionId, room.id, round.id, handle, voterHash, text, now);

      // Author automatically votes for their own suggestion (switching previous vote if any)
      db.prepare(
        `INSERT INTO bs_vote (round_id, voter_token_hash, suggestion_id, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(round_id, voter_token_hash) DO UPDATE SET
           suggestion_id = excluded.suggestion_id,
           created_at = excluded.created_at`
      ).run(round.id, voterHash, suggestionId, now);

      db.prepare(
        `UPDATE bs_suggestion
         SET votes_count = (SELECT COUNT(*) FROM bs_vote WHERE bs_vote.suggestion_id = bs_suggestion.id)
         WHERE round_id = ?`
      ).run(round.id);

      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }

    const dto = buildPublicRoomDto(room, voterHash);
    broadcastRoom(room.id, { type: "room_updated", room: buildPublicRoomDto(room, null) });
    return c.json({ ok: true, suggestionId, room: dto }, 201);
  });

  app.post("/api/rooms/:slug/vote", async (c) => {
    const room = getRoomBySlug(c.req.param("slug"));
    if (!room) return c.json({ ok: false, code: "room_not_found" }, 404);
    if (room.status !== "live") {
      return c.json({ ok: false, code: "room_not_live" }, 409);
    }
    const round = getActiveRound(room.id);
    if (!round || round.status !== "open") {
      return c.json({ ok: false, code: "round_not_open" }, 409);
    }

    const body = (await c.req.json().catch(() => ({}))) as { suggestionId?: string };
    const suggestionId = body.suggestionId?.trim() ?? "";
    const exists = db
      .prepare(`SELECT id FROM bs_suggestion WHERE id = ? AND round_id = ? AND status = 'pending'`)
      .get(suggestionId, round.id) as { id: string } | undefined;
    if (!exists) {
      return c.json({ ok: false, code: "suggestion_not_found" }, 404);
    }

    const voterHash = getOrIssueVoterTokenHash(c);
    const now = Date.now();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(
        `INSERT INTO bs_vote (round_id, voter_token_hash, suggestion_id, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(round_id, voter_token_hash) DO UPDATE SET
           suggestion_id = excluded.suggestion_id,
           created_at = excluded.created_at`
      ).run(round.id, voterHash, suggestionId, now);

      db.prepare(
        `UPDATE bs_suggestion
         SET votes_count = (SELECT COUNT(*) FROM bs_vote WHERE bs_vote.suggestion_id = bs_suggestion.id)
         WHERE round_id = ?`
      ).run(round.id);

      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }

    const dto = buildPublicRoomDto(room, voterHash);
    broadcastRoom(room.id, { type: "room_updated", room: buildPublicRoomDto(room, null) });
    return c.json({ ok: true, room: dto });
  });

  // Unified spectator SSE stream: room state + live strictly-projected agent events
  app.get("/api/rooms/:slug/stream", (c) => {
    const room = getRoomBySlug(c.req.param("slug"));
    if (!room) return c.json({ ok: false, code: "room_not_found" }, 404);
    if (room.status === "ended") {
      return c.json({ ok: false, code: "room_ended", message: "This room has ended." }, 410);
    }
    const existingCount = roomListeners.get(room.id)?.size ?? 0;
    if (existingCount >= MAX_SPECTATORS_PER_ROOM) {
      return c.json({ ok: false, code: "room_full", message: "Room spectator limit reached." }, 503);
    }

    const voterHash = getExistingVoterTokenHash(c);
    const lastIdRaw = c.req.header("Last-Event-ID");
    const lastEventId = lastIdRaw ? Number(lastIdRaw) : undefined;

    return streamSSE(c, async (stream) => {
      let seq = 1;
      let closed = false;
      const sendMsg = (msg: BackseatStreamMessage, idOverride?: number): Promise<void> => {
        if (closed) return Promise.resolve();
        const id = idOverride ?? ++seq;
        return stream
          .writeSSE({
            id: String(id),
            event: msg.type,
            data: JSON.stringify(msg),
          })
          .catch(() => {});
      };

      let listeners = roomListeners.get(room.id);
      if (!listeners) {
        listeners = new Set();
        roomListeners.set(room.id, listeners);
      }
      const listener = (msg: BackseatStreamMessage) => sendMsg(msg);
      listeners.add(listener);

      // Broadcast updated spectator count
      broadcastRoom(room.id, { type: "spectator_count", count: listeners.size });

      // Send initial room snapshot
      const initialEvents = hub
        .getFoldedEvents(room.host_connection_id, room.sandbox_id, room.host_org_id)
        .filter((ev) => isEventVisibleToRoom(ev, room))
        .map(projectPublicEvent);
      sendMsg({
        type: "room_snapshot",
        room: buildPublicRoomDto(room, voterHash),
        events: initialEvents,
      });

      // Subscribe to Boat upstream NDJSON/ETag event hub (1 upstream connection fanned out to N spectators!)
      const unsubHub = hub.subscribe(
        room.host_connection_id,
        room.sandbox_id,
        room.host_org_id,
        (hubMsg) => {
          if (closed) return;
          const freshRoom = getRoomById(room.id);
          if (!freshRoom || freshRoom.status === "ended") {
            finish();
            return;
          }
          if (hubMsg.kind === "snapshot") {
            const payload = hubMsg.payload as { events?: BoatEvent[] };
            sendMsg(
              {
                type: "room_snapshot",
                room: buildPublicRoomDto(freshRoom, voterHash),
                events: (payload.events ?? [])
                  .filter((ev) => isEventVisibleToRoom(ev, freshRoom))
                  .map(projectPublicEvent),
              },
              hubMsg.seq
            );
          } else if (hubMsg.kind === "event") {
            const raw = hubMsg.payload as BoatEvent | { event?: BoatEvent };
            const ev = "id" in raw && "type" in raw ? raw : raw.event;
            if (ev && isEventVisibleToRoom(ev, freshRoom)) {
              sendMsg({ type: "agent_event", event: projectPublicEvent(ev) }, hubMsg.seq);
            }
          } else if (hubMsg.kind === "auth_required") {
            sendMsg({ type: "auth_required", reason: "Host re-authentication required" }, hubMsg.seq);
          }
        },
        Number.isFinite(lastEventId) ? lastEventId : undefined
      );

      // Keepalive heartbeat every 15s
      const hb = setInterval(() => {
        if (!closed) {
          void stream.writeSSE({ event: "heartbeat", data: "{}" });
        }
      }, 15_000);

      let resolveDone: (() => void) | null = null;
      const finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(hb);
        unsubHub();
        listeners?.delete(listener);
        roomStreamClosers.get(room.id)?.delete(finish);
        if (roomStreamClosers.get(room.id)?.size === 0) {
          roomStreamClosers.delete(room.id);
        }
        if (listeners && listeners.size === 0) {
          roomListeners.delete(room.id);
        } else {
          broadcastRoom(room.id, { type: "spectator_count", count: listeners?.size ?? 0 });
        }
        resolveDone?.();
      };

      let closers = roomStreamClosers.get(room.id);
      if (!closers) {
        closers = new Set();
        roomStreamClosers.set(room.id, closers);
      }
      closers.add(finish);

      await new Promise<void>((resolve) => {
        resolveDone = resolve;
        stream.onAbort(finish);
        c.req.raw.signal.addEventListener("abort", finish, { once: true });
      });
    });
  });

  return {
    ...boatCtx,
    tickRoundsNow,
    close: () => {
      if (timerHandle) {
        clearInterval(timerHandle);
        timerHandle = null;
      }
      for (const roomId of [...roomStreamClosers.keys()]) {
        closeAllRoomStreams(roomId);
      }
      db.close();
    },
  };
}
