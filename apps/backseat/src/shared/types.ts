import type { BoatEvent, BoatHarnessProvider } from "@suite/boat-core";

export type RoomStatus = "live" | "paused" | "ended";
export type ModerationMode = "auto" | "veto_5s" | "host_approve";
export type RoundStatus = "open" | "veto_window" | "dispatched" | "vetoed" | "closed";

/**
 * STRICT PUBLIC ALLOWLIST DTO for spectators.
 * Must NEVER contain sandboxId, connectionId, orgId, desktopUrl, sshEndpoint, ip, or private host tokens.
 */
export interface PublicRoomDto {
  slug: string;
  title: string;
  hostName: string;
  sandboxLabel: string;
  provider: BoatHarnessProvider;
  status: RoomStatus;
  moderationMode: ModerationMode;
  roundDurationSec: number;
  spectatorCount: number;
  publicPreviewUrl: string | null;
  createdAt: number;
  endedAt: number | null;
  activeRound: PublicRoundDto | null;
  suggestions: PublicSuggestionDto[];
  recentDispatches: PublicDispatchDto[];
  myVoteSuggestionId: string | null;
}

export interface HostRoomDto extends PublicRoomDto {
  sandboxId: string;
  model: string | null;
  conversationId: string | null;
  sharePreview: boolean;
  isHost: true;
}

export interface PublicRoundDto {
  id: string;
  roundNumber: number;
  status: RoundStatus;
  opensAt: number;
  closesAt: number;
  vetoUntil: number | null;
  winningSuggestionId: string | null;
  winningText: string | null;
  dispatchMethod: "steer" | "prompt_fallback" | null;
  dispatchError: string | null;
  dispatchedAt: number | null;
}

export interface PublicSuggestionDto {
  id: string;
  roundId: string;
  authorHandle: string;
  text: string;
  votesCount: number;
  status: "pending" | "approved" | "rejected" | "won";
  createdAt: number;
}

export interface PublicDispatchDto {
  id: string;
  roundNumber: number;
  promptText: string;
  method: "steer" | "prompt_fallback" | "host_direct" | "interrupt";
  ok: boolean;
  detail: string | null;
  createdAt: number;
}

export type BackseatStreamMessage =
  | { type: "room_snapshot"; room: PublicRoomDto; events: BoatEvent[] }
  | { type: "room_updated"; room: PublicRoomDto }
  | { type: "agent_event"; event: BoatEvent }
  | { type: "spectator_count"; count: number }
  | { type: "auth_required"; reason: string };
