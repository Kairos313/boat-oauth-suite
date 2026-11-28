# Rewind

Time-travel undo and branching for coding agents, built on Boat's snapshot and fork APIs.

## The two snapshot tiers

| Tier | Boat API | Inspect / diff | Fork |
| --- | --- | --- | --- |
| Auto snapshot ("scrub point") | `GET /sandboxes/{id}/snapshots` | yes | no |
| Saved checkpoint | `POST /saved-snapshots`, `GET /saved-snapshots/{name}` | yes | yes, via `POST /sandboxes { from }` |

Boat can only create a sandbox from a saved checkpoint (or from a sandbox's latest snapshot with
`POST /sandboxes/{id}/fork`). A past auto snapshot cannot be made forkable after the fact: saving a
checkpoint always captures the sandbox as it is now.

## Run

```bash
pnpm --filter @suite/rewind dev      # web on :3002, API on :3102 (Vite proxies /api and /auth)
pnpm --filter @suite/rewind build    # writes apps/rewind/dist
pnpm --filter @suite/rewind start    # NODE_ENV=production: Hono serves dist/ + API on PORT (default 3002)
pnpm --filter @suite/rewind test
pnpm --filter @suite/rewind typecheck
```

Without a Boat OAuth client configured, "Sign in with Boat" falls back to the built-in simulator,
whose consent screen lets you untick scopes to try the read-only mode.

## Environment

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3102` in dev, `3002` in production | HTTP port |
| `REWIND_REDIRECT_URI` | `http://localhost:3002/auth/boat/callback` | OAuth redirect URI (its origin is the allowed CSRF origin) |
| `REWIND_DB_PATH` | `.data/rewind.sqlite` | SQLite file (`rw_branch`, `rw_checkpoint`, `rw_file_hash`, plus core tables) |
| `REWIND_BOAT_CLIENT_ID` / `BOAT_CLIENT_ID` | unset | Boat OAuth client id; unset means simulator only |
| `REWIND_BOAT_CLIENT_SECRET` / `BOAT_CLIENT_SECRET` | unset | Client secret, if the Boat app has one |
| `BOAT_ORIGIN`, `BOAT_TOKEN_ENC_KEY`, `BOAT_ALLOW_DEMO` | see `@suite/boat-core` | Shared core settings |

## API

All routes need a signed-in session and act with that user's own Boat token.

| Route | Needs scope | Notes |
| --- | --- | --- |
| `GET /api/rewind/capabilities` | — | What this grant can do, and which scope each disabled action is missing |
| `GET /api/rewind/sandboxes/:id/timeline` | `sandbox.read` (+ `snapshot.read` for snapshots) | Both tiers, allowance, lineage, turns, recent events |
| `GET /api/rewind/sandboxes/:id/events/stream` | `sandbox.read` | SSE; resumes from `Last-Event-ID` |
| `POST /api/rewind/sandboxes/:id/prompt` | `agent.prompt` | `{ prompt, provider?, model?, new? \| conversationId?, marker? }`; `marker: true` saves a checkpoint first |
| `POST /api/rewind/sandboxes/:id/checkpoints` | `snapshot.write`, `snapshot.read` | `{ name?, label?, wait? }`; refuses when the allowance is used up |
| `GET /api/rewind/sandboxes/:id/checkpoints/:name/status` | `snapshot.read` | Polls Boat and updates `rw_checkpoint` |
| `GET /api/rewind/diff?from=&to=&path=` | `snapshot.read` | File-tree diff, plus a line diff when `path` is given |
| `POST /api/rewind/fork` | `sandbox.create` or `sandbox.fork` | Requires `confirmCost: true`; honors `Idempotency-Key` |
| `DELETE /api/rewind/sandboxes/:id` | `sandbox.delete-own` | Only sandboxes Rewind created (tracked or labeled `app=rewind`) |
| `GET /api/rewind/branches` | — | Branch lineage as a flat list and a tree |

A mutation whose scope was unticked returns `403 { code: "missing_scope", details: { requiredScope } }`;
everything read-only keeps working.

## Diff limits

Boat's snapshot tree lists only `{ path, kind, size }`, so files with equal size are read and hashed
to catch same-size edits. That is done for files up to 64 KB, at most 150 per request; larger ones
are reported as unchanged with `contentChecked: false` until selected. Line diffs are capped at
512 KB per side and 4000 returned lines. `createRewindApp({ diffLimits })` overrides these.
