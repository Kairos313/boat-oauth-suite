import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createRewindApp } from "./app.ts";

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
const { app, db } = createRewindApp();

if (isProd) {
  // serveStatic resolves `root` against the working directory, so derive it from this file instead.
  const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist");
  const root = path.relative(process.cwd(), distDir) || ".";
  if (!fs.existsSync(path.join(distDir, "index.html"))) {
    console.warn(`[rewind] ${distDir}/index.html not found — run "pnpm --filter @suite/rewind build" first.`);
  }

  // Unknown API/auth paths stay JSON 404s instead of falling through to the SPA shell.
  app.all("/api/*", (c) => c.json({ ok: false, code: "not_found", message: "Unknown API route" }, 404));
  app.all("/auth/*", (c) => c.json({ ok: false, code: "not_found", message: "Unknown auth route" }, 404));
  app.use("*", serveStatic({ root }));
  app.get("*", serveStatic({ root, path: "index.html" }));
}

const port = Number(process.env.PORT ?? (isProd ? 3002 : 3102));
const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`[rewind] ${isProd ? "app" : "api"} listening on http://localhost:${info.port}`);
});

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[rewind] ${signal} received, shutting down`);
  // Open SSE streams would hold close() forever; give them a moment, then exit anyway.
  const force = setTimeout(() => process.exit(0), 3000);
  force.unref();
  server.close(() => {
    try {
      db.close();
    } catch {
      // already closed
    }
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
