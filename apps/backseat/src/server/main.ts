import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createBackseatApp } from "./app.ts";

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
const port = Number(process.env.PORT ?? (isProd ? 3001 : 3101));

const ctx = createBackseatApp();

if (isProd) {
  const distDir = path.resolve(__dirname, "../../dist");
  if (fs.existsSync(distDir)) {
    ctx.app.use("/*", serveStatic({ root: distDir }));
    ctx.app.get("*", (c) => {
      const indexHtml = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
      return c.html(indexHtml);
    });
  }
}

const server = serve({ fetch: ctx.app.fetch, port }, (info) => {
  console.log(`[Backseat] Listening on http://localhost:${info.port} (mode=${isProd ? "production" : "dev"})`);
});

const shutdown = () => {
  server.close();
  ctx.close();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
