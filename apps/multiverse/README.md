# Multiverse

One prompt, sent to 2–6 Boat coding agent harnesses at once (`claude-code`, `codex`, `kimi`, `mistral`, `opencode`, `pi`). Watch them race side by side, crown a winner, and delete the losing sandboxes.

## Run it

```bash
pnpm --filter @suite/multiverse dev     # web on :3003, API on :3103
pnpm --filter @suite/multiverse build   # frontend to dist/
pnpm --filter @suite/multiverse start   # production: API and dist/ on PORT (default 3003)
pnpm --filter @suite/multiverse test
```

With no client ID set, sign-in uses the built-in OAuth simulator, where you can untick scopes to try the reduced modes.

| Variable | Default | Purpose |
| --- | --- | --- |
| `MULTIVERSE_BOAT_CLIENT_ID` / `MULTIVERSE_BOAT_CLIENT_SECRET` | unset | Live OAuth client |
| `MULTIVERSE_REDIRECT_URI` | `http://localhost:3003/auth/boat/callback` | OAuth redirect |
| `MULTIVERSE_DB_PATH` | `.data/multiverse.sqlite` | SQLite file (`mv_run`, `mv_slot`) |
| `MULTIVERSE_MAX_CONCURRENT_SANDBOXES` | unset | Optional ceiling on running sandboxes, applied on top of the account's own limit |
| `PORT` | `3103` dev, `3003` production | Listen port |

## Two modes

- **Isolated Forks** (`mode: "fork"`) needs `sandbox.fork` and `confirmCost: true`. It checks account limits, forks one `small` sandbox per harness (30 minute TTL, 150 ms apart, idempotency key `mv-<runId>-slot-<idx>`), waits for the forks, then prompts them together.
- **Zero-Spend** (`mode: "conversations"`) needs only `agent.prompt`. Every harness runs as a new conversation on the one base sandbox, so they share its files. No sandbox is created.

## Cleanup rules

- Only sandboxes this app forked are ever deleted. The base sandbox is refused in the one function that deletes, whatever the database says.
- A fork's id is stored before anything else can fail. Forks also carry `app=multiverse` and `mv-run=<runId>` labels, and **Reap All** sweeps by that label to catch a fork that was created but never recorded.
- On startup, forks past their TTL that were neither crowned nor deleted are removed, if the connection is still active.
- A delete that returns 404 is counted as already cleaned up.

## API

All under `/api/multiverse`, all scoped to the signed-in connection.

| Route | What it does |
| --- | --- |
| `GET /config` | Harness list, slot limits, fork size, TTL and price |
| `GET /runs`, `GET /runs/:runId` | Runs with slot status, elapsed time, event count, winner and reaped flags |
| `POST /runs` | Launch. `wait: false` returns 202 and launches in the background |
| `GET /runs/:runId/stream` | One SSE stream for the whole run: `run_snapshot`, `slot_event`, `slot_status`, `run_updated` |
| `GET /runs/:runId/slots/:slotId/desktop` | Desktop URL with `overlay=0`, fetched on request only (`desktop`) |
| `GET /runs/:runId/slots/:slotId/tree` | Latest snapshot tree and what changed since the run started (`snapshot.read`) |
| `POST /runs/:runId/slots/:slotId/interrupt` | Stop one harness |
| `POST /runs/:runId/crown` | `{ winnerSlotId, reapLosers? }`. Returns `reapedIds`, `failedIds`, `winnerSandboxId` |
| `POST /runs/:runId/reap-all` | Delete every fork in the run, winner included |

## Known limits

- A slot is marked done when its prompt event reports a final status or its newest response has stopped streaming. If a harness sends a finished message and keeps working, the slot goes back to running when the next event arrives.
- The file comparison is by path and size, so an edit that keeps a file's size is not shown.
- There are no browser end-to-end tests in this package. The Vitest suite covers the API against the simulator and renders the components on the server.
