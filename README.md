# Boat OAuth Suite — Backseat, Rewind & Multiverse

Three standalone **"Sign in with Boat"** (OAuth 2 + PKCE) web apps built in a single pnpm monorepo for YC F26 Demo Day:

| App | Pitch | Web / API Ports | Spending Scopes? | OAuth App Name |
| --- | --- | --- | --- | --- |
| **Backseat** ([`apps/backseat`](./apps/backseat)) | *Twitch Plays Coding Agent* — host grants 1 sandbox, spectators watch scrubbed live events & vote on mid-turn `POST /steer` commands | `3001` / `3101` | **None ($0 extra)** | `Backseat` |
| **Rewind** ([`apps/rewind`](./apps/rewind)) | *Time-Travel Undo & Branching* — two-tier snapshot timeline (auto scrub points vs forkable saved checkpoints), visual file/line diffs, fork & switch harness | `3002` / `3102` | Optional (`sandbox.create`, `sandbox.fork`, `snapshot.write` — read-only diff works with $0 spend!) | `Rewind` |
| **Multiverse** ([`apps/multiverse`](./apps/multiverse)) | *1 Prompt → 2–6 Parallel Harnesses* — race Claude Code, Codex, Kimi, Mistral, OpenCode, and Pi side-by-side, crown 1 winner & reap all losers | `3003` / `3103` | Optional (`sandbox.fork` — degrades to Zero-Spend parallel conversations on 1 sandbox!) | `Multiverse` |

> **Boat OAuth Naming Rule:** None of the OAuth app names contain the word `"boat"`.

---

## Screenshots

### 1. Backseat — *Twitch Plays Coding Agent* (`$0` extra spending scopes)
Host Studio with crowd steer queue, kill switch, and `$0 Spend Mode` badge alongside the scrubbed public Spectator View:

| Host Studio | Public Spectator View |
| --- | --- |
| ![Backseat Host Studio](docs/screenshots/backseat-host.png) | ![Backseat Spectator View](docs/screenshots/backseat-spectator.png) |

### 2. Rewind — *Time-Travel Undo & Branching*
Two-tier timeline (Auto scrub points vs. Forkable saved checkpoints), visual line diffs, and Cost-Guarded **Fork & Switch Harness**:

| Timeline & Visual Diff | Fork & Switch Harness (Cost Guard) |
| --- | --- |
| ![Rewind Timeline and Diff](docs/screenshots/rewind-diff.png) | ![Rewind Fork Modal](docs/screenshots/rewind-fork.png) |

### 3. Multiverse — *1 Prompt → 2–6 Parallel Harnesses*
Race Claude Code, Codex, Kimi Code, Mistral Vibe, OpenCode, and Pi side-by-side on isolated forks (or `$0` parallel conversations), then crown a winner & reap all losers:

| Live Side-by-Side Lanes | Run History & Concurrency Tracker |
| --- | --- |
| ![Multiverse Side-by-Side Lanes](docs/screenshots/multiverse-lanes.png) | ![Multiverse Arena Overview](docs/screenshots/multiverse-overview.png) |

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

First authenticate the Boat CLI with a personal user session (`boat login` — API keys cannot manage OAuth apps), then run the helper script to register all three apps and populate `.env` automatically:

```bash
boat login
node scripts/register-boat-apps.mjs
# Or include production callback URLs at the same time:
node scripts/register-boat-apps.mjs \
  --backseat-url https://backseat-live.fly.dev \
  --rewind-url https://rewind-live.fly.dev \
  --multiverse-url https://multiverse-live.fly.dev
```

Or register them manually with the Boat CLI (no `"boat"` in any app name; scopes are requested dynamically per-authorize URL):

```bash
boat app create "Backseat"   --redirect-uri "http://localhost:3001/auth/boat/callback"
boat app create "Rewind"     --redirect-uri "http://localhost:3002/auth/boat/callback"
boat app create "Multiverse" --redirect-uri "http://localhost:3003/auth/boat/callback"
```

Copy the resulting client IDs and secrets into `.env` (see `.env.example`; each server loads `.env` automatically on startup), then click **"Sign in with Boat"** in each app!

---

## Verification & Deployment

```bash
# Typecheck, test, build, and run live production smoke tests (including static JS assets) for all 3 apps
pnpm typecheck
pnpm test
pnpm build
node scripts/smoke-all.mjs

# Production requires a 64-hex BOAT_TOKEN_ENC_KEY in .env:
#   echo "BOAT_TOKEN_ENC_KEY=$(openssl rand -hex 32)" >> .env

# Run single-port production servers locally (ports 3001, 3002, 3003)
pnpm --filter @suite/backseat start
pnpm --filter @suite/rewind start
pnpm --filter @suite/multiverse start

# Or run all 3 production servers via Docker Compose (persistent SQLite volumes)
docker compose up --build

# Or deploy individually to Fly.io (configs in deploy/fly.*.toml) or Render (deploy/render.yaml)
fly deploy -c deploy/fly.backseat.toml
fly deploy -c deploy/fly.rewind.toml
fly deploy -c deploy/fly.multiverse.toml
```

