import type { BoatEvent } from "../index.ts";
import { BoatClient } from "./boat-client.ts";

export interface HubMessage {
  seq: number;
  kind: "snapshot" | "event" | "auth_required" | "status";
  payload: unknown;
}

interface ChannelState {
  key: string;
  connectionId: string;
  sandboxId: string;
  orgId: string | null;
  subscribers: Set<(msg: HubMessage) => void>;
  eventsById: Map<string, BoatEvent>;
  eventOrder: string[];
  ringBuffer: HubMessage[];
  seq: number;
  etag: string | null;
  abortController: AbortController | null;
  running: boolean;
  pumpGen: number;
}

const MAX_RING_SIZE = 200;

/**
 * Single upstream stream/poller per (connectionId, sandboxId) fanned out to N browser SSE subscribers.
 * Prevents N browser tabs from burning Boat's 10k req/min IP limit and reconnects cleanly on token rotation.
 */
export class SandboxEventHub {
  readonly #channels = new Map<string, ChannelState>();
  readonly #createClient: (connectionId: string, orgId: string | null) => BoatClient;

  constructor(createClient: (connectionId: string, orgId: string | null) => BoatClient) {
    this.#createClient = createClient;
  }

  #key(connectionId: string, sandboxId: string, orgId: string | null): string {
    return `${connectionId}::${orgId ?? "personal"}::${sandboxId}`;
  }

  notifyAuthRequired(connectionId: string, reason: string): void {
    for (const ch of this.#channels.values()) {
      if (ch.connectionId !== connectionId) continue;
      this.#emit(ch, "auth_required", { reason });
      ch.abortController?.abort();
    }
  }

  notifyTokenRotated(connectionId: string): void {
    for (const ch of this.#channels.values()) {
      if (ch.connectionId !== connectionId) continue;
      // Trigger upstream reconnect with new generation token
      ch.abortController?.abort();
    }
  }

  getFoldedEvents(connectionId: string, sandboxId: string, orgId: string | null): BoatEvent[] {
    const ch = this.#channels.get(this.#key(connectionId, sandboxId, orgId));
    if (!ch) return [];
    return ch.eventOrder
      .map((id) => ch.eventsById.get(id))
      .filter((e): e is BoatEvent => Boolean(e));
  }

  subscribe(
    connectionId: string,
    sandboxId: string,
    orgId: string | null,
    listener: (msg: HubMessage) => void,
    lastEventId?: number
  ): () => void {
    const key = this.#key(connectionId, sandboxId, orgId);
    let ch = this.#channels.get(key);
    if (!ch) {
      ch = {
        key,
        connectionId,
        sandboxId,
        orgId,
        subscribers: new Set(),
        eventsById: new Map(),
        eventOrder: [],
        ringBuffer: [],
        seq: 0,
        etag: null,
        abortController: null,
        running: false,
        pumpGen: 0,
      };
      this.#channels.set(key, ch);
    }

    ch.subscribers.add(listener);

    // Replay missed frames or send full folded snapshot for late joiners
    if (lastEventId !== undefined && lastEventId > 0) {
      const missed = ch.ringBuffer.filter((m) => m.seq > lastEventId);
      if (missed.length > 0 && ch.ringBuffer[0] && lastEventId >= ch.ringBuffer[0].seq - 1) {
        for (const m of missed) listener(m);
      } else {
        listener({
          seq: ch.seq,
          kind: "snapshot",
          payload: { events: this.#orderedEvents(ch) },
        });
      }
    } else {
      listener({
        seq: ch.seq,
        kind: "snapshot",
        payload: { events: this.#orderedEvents(ch) },
      });
    }

    if (!ch.running) {
      ch.pumpGen += 1;
      ch.running = true;
      void this.#pump(ch, ch.pumpGen);
    }

    return () => {
      ch!.subscribers.delete(listener);
      if (ch!.subscribers.size === 0) {
        ch!.running = false;
        ch!.pumpGen += 1;
        ch!.abortController?.abort();
        // Keep folded events warm briefly, delete channel if idle
        setTimeout(() => {
          const current = this.#channels.get(key);
          if (current && current.subscribers.size === 0) {
            this.#channels.delete(key);
          }
        }, 30_000).unref?.();
      }
    };
  }

  #orderedEvents(ch: ChannelState): BoatEvent[] {
    return ch.eventOrder
      .map((id) => ch.eventsById.get(id))
      .filter((e): e is BoatEvent => Boolean(e));
  }

  #upsertEvent(ch: ChannelState, ev: BoatEvent): void {
    if (!ch.eventsById.has(ev.id)) {
      ch.eventOrder.push(ev.id);
    }
    ch.eventsById.set(ev.id, ev);
    this.#emit(ch, "event", ev);
  }

  #emit(ch: ChannelState, kind: HubMessage["kind"], payload: unknown): void {
    ch.seq += 1;
    const msg: HubMessage = { seq: ch.seq, kind, payload };
    ch.ringBuffer.push(msg);
    if (ch.ringBuffer.length > MAX_RING_SIZE) {
      ch.ringBuffer.shift();
    }
    for (const fn of ch.subscribers) {
      try {
        fn(msg);
      } catch {
        // Subscriber write failure ignored
      }
    }
  }

  async #pump(ch: ChannelState, myGen: number): Promise<void> {
    const client = this.#createClient(ch.connectionId, ch.orgId);

    try {
      let lastCursor: string | null = null;
      while (ch.running && ch.pumpGen === myGen && ch.subscribers.size > 0) {
        // Initial/incremental ETag + cursor pagination for complete history consistency
        try {
          let cursor: string | null = lastCursor;
          let pages = 0;
          do {
            const page = await client.listEvents(ch.sandboxId, {
              sort: "asc",
              limit: 200,
              cursor,
              etag: cursor ? null : ch.etag,
            });
            if (ch.pumpGen !== myGen) break;
            if (page.notModified) break;
            if (!cursor) ch.etag = page.etag;
            for (const ev of page.events) {
              this.#upsertEvent(ch, ev);
            }
            const next = page.pageInfo?.nextCursor ?? null;
            if (next) lastCursor = next;
            if (!page.pageInfo?.hasMore || !next) break;
            cursor = next;
            pages += 1;
          } while (pages < 10 && ch.running && ch.pumpGen === myGen && ch.subscribers.size > 0);
        } catch {
          // Fall through to stream/retry backoff
        }

        if (!ch.running || ch.pumpGen !== myGen || ch.subscribers.size === 0) break;

        // Try upstream NDJSON stream with a 45s watchdog; fall back gracefully to ETag poll
        const ac = new AbortController();
        ch.abortController = ac;
        let watchdog: ReturnType<typeof setTimeout> | null = null;
        const resetWatchdog = () => {
          if (watchdog) clearTimeout(watchdog);
          watchdog = setTimeout(() => ac.abort(), 45_000);
        };

        try {
          resetWatchdog();
          for await (const frame of client.streamEvents(ch.sandboxId, {
            cursor: lastCursor,
            signal: ac.signal,
          })) {
            resetWatchdog();
            if (!ch.running || ch.pumpGen !== myGen || ch.subscribers.size === 0) break;
            if (typeof frame.cursor === "string" && frame.cursor) {
              lastCursor = frame.cursor;
            }
            if (frame.type === "event" && frame.event) {
              this.#upsertEvent(ch, frame.event);
            } else if (frame.type === "reconnect") {
              break;
            }
          }
        } catch {
          // Stream unavailable or aborted (e.g., token rotation) -> brief backoff and re-poll
        } finally {
          if (watchdog) clearTimeout(watchdog);
          if (ch.abortController === ac) ch.abortController = null;
        }

        if (ch.running && ch.pumpGen === myGen && ch.subscribers.size > 0) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    } finally {
      if (ch.pumpGen === myGen) {
        ch.running = false;
      }
    }
  }
}
