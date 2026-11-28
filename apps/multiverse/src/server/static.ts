import fs from "node:fs";
import path from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

/**
 * Serves the built frontend from `distDir`, with every unknown page route
 * falling back to index.html so the single-page app can handle it.
 * Unknown /api and /auth paths stay JSON 404s instead of returning the page.
 */
export function attachStaticFrontend(app: Hono, distDir: string): void {
  // serveStatic resolves its root against the working directory.
  const root = path.relative(process.cwd(), distDir) || ".";
  const indexPath = path.join(distDir, "index.html");

  app.all("/api/*", (c) => c.json({ ok: false, code: "not_found", message: "Unknown API route" }, 404));
  app.all("/auth/*", (c) => c.json({ ok: false, code: "not_found", message: "Unknown auth route" }, 404));

  app.use("/*", serveStatic({ root }));
  app.get("*", (c) => {
    if (!fs.existsSync(indexPath)) {
      return c.text("Frontend build not found. Run `pnpm --filter @suite/multiverse build` first.", 503);
    }
    c.header("Cache-Control", "no-cache");
    return c.html(fs.readFileSync(indexPath, "utf8"));
  });
}
