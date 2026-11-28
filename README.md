# Boat OAuth Suite — Backseat, Rewind & Multiverse

Three standalone **"Sign in with Boat"** (OAuth 2 + PKCE) web apps built in a single pnpm monorepo for YC F26 Demo Day:

| App | Pitch | Web / API Ports | Spending Scopes? | OAuth App Name |
| --- | --- | --- | --- | --- |
| **Backseat** ([`apps/backseat`](./apps/backseat)) | *Twitch Plays Coding Agent* — host grants 1 sandbox, spectators watch scrubbed live events & vote on mid-turn `POST /steer` commands | `3001` / `3101` | **None ($0 extra)** | `Backseat` |
| **Rewind** ([`apps/rewind`](./apps/rewind)) | *Time-Travel Undo & Branching* — two-tier snapshot timeline (auto scrub points vs forkable saved checkpoints), visual file/line diffs, fork & switch harness | `3002` / `3102` | Optional (`sandbox.create`, `sandbox.fork`, `snapshot.write` — read-only diff works with $0 spend!) | `Rewind` |
| **Multiverse** ([`apps/multiverse`](./apps/multiverse)) | *1 Prompt → 2–6 Parallel Harnesses* — race Claude Code, Codex, Kimi, Mistral, OpenCode, and Pi side-by-side, crown 1 winner & reap all losers | `3003` / `3103` | Optional (`sandbox.fork` — degrades to Zero-Spend parallel conversations on 1 sandbox!) | `Multiverse` |

> **Boat OAuth Naming Rule:** None of the OAuth app names contain the word `"boat"`.

---

## Architecture

- **`packages/boat-core`** — Shared TypeScript core (`Node 24` built-in `node:sqlite` + Hono):
  - Full OAuth 2 + PKCE (`S256`), strict `iss` verification, single-use atomic state consumption, per-app HttpOnly cookies (`backseat_sid`, `rewind_sid`, `multiverse_sid`), Origin CSRF enforcement.
  - AES-256-GCM at-rest token encryption + `Secret<T>` wrappers with automatic log/error redaction.
  - Single-flight refresh token rotation with SQLite `BEGIN IMMEDIATE` durable intent, 20s lease, 55s retry window, and automatic `needs_reauth` transitions on `invalid_grant`.
  - Typed Boat API v1 client (`X-Boat-Org`, `Idempotency-Key`, `X-Ascii-Confirm-Delete`, `ETag`/`If-None-Match`, upstream `application/x-ndjson` stream parsing).
  - `SandboxEventHub`: 1 upstream NDJSON/ETag connection per `(connectionId, sandboxId)` fanned out to N browser SSE subscribers with `Last-Event-ID` replay.
  - Transport-level **Interactive OAuth Simulator** (`BOAT_ALLOW_DEMO=1`) implementing real PKCE, scope/org unticking on a mock consent screen, refresh rotation, simulated agent turns, snapshots, forks, and canary secret leak testing.
- **`packages/ui`** — Shared React 19 + Tailwind v4 components (`SignInWithBoatCard`, `AppHeader`, `ScopeBadgeBar`, `OrgSwitcher`, `CostGuardBanner`, `EventTimeline`, `DesktopStreamFrame` with `overlay=0` & 8.5m token auto-refresh).

---

## Quick Start (Local Dev & Interactive OAuth Simulator)

Requires **Node.js 24+** and **pnpm 10+**.

```bash
pnpm install
cp .env.example .env
```

Run all three apps simultaneously (web + API):

```bash
# Terminal 1 — Backseat (http://localhost:3001)
pnpm dev:backseat

# Terminal 2 — Rewind (http://localhost:3002)
pnpm dev:rewind

# Terminal 3 — Multiverse (http://localhost:3003)
pnpm dev:multiverse
```

Click **"Try Interactive OAuth Simulator"** on any app to test the full OAuth 2 + PKCE consent screen—including unticking scopes to verify graceful `$0 Spend` degradation!

---

## Connecting Real "Sign in with Boat" OAuth Apps

Register each app with the Boat CLI (no `"boat"` in the app name, `http://localhost` redirect URIs):

```bash
# 1. Backseat (zero spending scopes)
boat app create \
  --name "Backseat" \
  --redirect-uri "http://localhost:3001/auth/boat/callback" \
  --scopes "account.read,sandbox.read,agent.prompt,desktop,host"

# 2. Rewind
boat app create \
  --name "Rewind" \
  --redirect-uri "http://localhost:3002/auth/boat/callback" \
  --scopes "account.read,sandbox.read,sandbox.create,sandbox.fork,sandbox.delete-own,agent.prompt,snapshot.read,snapshot.write"

# 3. Multiverse
boat app create \
  --name "Multiverse" \
  --redirect-uri "http://localhost:3003/auth/boat/callback" \
  --scopes "account.read,sandbox.read,sandbox.fork,sandbox.stop,sandbox.delete-own,agent.prompt,desktop,snapshot.read"
```

Copy the resulting client IDs (and optional client secrets) into `.env` (see `.env.example`; each server loads `.env` automatically on startup), then click **"Sign in with Boat"** in each app!

---

## Verification & Production Build

```bash
# Typecheck, test, build, and run live production smoke tests for all 3 apps
pnpm typecheck
pnpm test
pnpm build
node scripts/smoke-all.mjs

# Run production single-port servers (requires a 64-hex BOAT_TOKEN_ENC_KEY in .env or env)
PORT=3001 pnpm --filter @suite/backseat start
PORT=3002 pnpm --filter @suite/rewind start
PORT=3003 pnpm --filter @suite/multiverse start
```
