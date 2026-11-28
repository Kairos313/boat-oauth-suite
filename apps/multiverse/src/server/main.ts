import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createMultiverseApp } from "./app.ts";
import { attachStaticFrontend } from "./static.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
for (const envPath of [path.resolve(__dirname, "../../.env"), path.resolve(__dirname, "../../../../.env")]) {
  if (fs.existsSync(envPath)) {
    try {
      process.loadEnvFile?.(envPath);
    } catch {
      // Ignore unreadable env file
    }
  }
}

const isProd = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT ?? (isProd ? 3003 : 3103));

const ctx = createMultiverseApp();

if (isProd) {
  const distDir = path.resolve(__dirname, "../../dist");
  attachStaticFrontend(ctx.app, distDir);
}

const server = serve({ fetch: ctx.app.fetch, port }, (info) => {
  console.log(
    `[multiverse] ${isProd ? "app" : "api"} listening on http://localhost:${info.port}` +
      (ctx.config.clientId ? "" : " (live OAuth client not configured; simulator sign-in only)")
  );
});

// Forks left behind by an earlier process bill the account until their TTL
// ends, so stop the expired ones as soon as we are up.
ctx
  .reapOrphans()
  .then((report) => {
    if (report.checkedSlots === 0) return;
    console.log(
      `[multiverse] orphan reaper: ${report.reapedIds.length} stopped, ${report.failedIds.length} failed, ` +
        `${report.skippedRunIds.length} run(s) skipped (connection not active)`
    );
  })
  .catch((err: unknown) => {
    console.error("[multiverse] orphan reaper failed:", err instanceof Error ? err.message : err);
  });

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[multiverse] ${signal} received, shutting down`);
  // Open event streams never end by themselves, so do not wait on them for long.
  const force = setTimeout(() => process.exit(0), 3000);
  force.unref();
  server.close(() => {
    try {
      ctx.db.close();
    } catch {
      // already closed
    }
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
