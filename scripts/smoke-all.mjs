import crypto from "node:crypto";
import { spawn } from "node:child_process";

const SMOKE_ENC_KEY = crypto.randomBytes(32).toString("hex");

const APPS = [
  { name: "Backseat", filter: "@suite/backseat", port: 3201, dbEnv: "BACKSEAT_DB_PATH", spaPath: "/room/demo" },
  { name: "Rewind", filter: "@suite/rewind", port: 3202, dbEnv: "REWIND_DB_PATH", spaPath: "/" },
  { name: "Multiverse", filter: "@suite/multiverse", port: 3203, dbEnv: "MULTIVERSE_DB_PATH", spaPath: "/" },
];

async function waitForHealth(url, timeoutMs = 10_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function smokeOne(app) {
  const child = spawn("pnpm", ["--filter", app.filter, "exec", "tsx", "src/server/main.ts"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(app.port),
      [app.dbEnv]: ":memory:",
      BOAT_ALLOW_DEMO: "1",
      BOAT_TOKEN_ENC_KEY: SMOKE_ENC_KEY,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr += d.toString();
  });

  try {
    const base = `http://localhost:${app.port}`;
    const health = await waitForHealth(`${base}/api/health`);
    if (!health?.ok) throw new Error(`${app.name} /api/health returned ${JSON.stringify(health)}`);

    const sessionRes = await fetch(`${base}/api/session`);
    if (!sessionRes.ok) throw new Error(`${app.name} /api/session HTTP ${sessionRes.status}`);
    const session = await sessionRes.json();
    if (session.appName !== app.name) {
      throw new Error(`${app.name} session appName mismatch: ${session.appName}`);
    }

    const htmlRes = await fetch(`${base}${app.spaPath}`);
    if (!htmlRes.ok) throw new Error(`${app.name} ${app.spaPath} HTTP ${htmlRes.status}`);
    const html = await htmlRes.text();
    if (!html.includes("<div id=\"root\">")) {
      throw new Error(`${app.name} ${app.spaPath} did not return SPA index.html`);
    }

    const assetMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
    if (!assetMatch) {
      throw new Error(`${app.name} index.html missing built /assets/*.js script tag`);
    }
    const assetRes = await fetch(`${base}${assetMatch[1]}`);
    const assetType = assetRes.headers.get("content-type") ?? "";
    if (!assetRes.ok || !assetType.includes("javascript")) {
      throw new Error(
        `${app.name} asset ${assetMatch[1]} failed: HTTP ${assetRes.status} (${assetType})`
      );
    }

    console.log(`✓ ${app.name} live smoke test passed on :${app.port} (scopes=${session.requestedScopes.length}, asset=${assetMatch[1]})`);
  } catch (err) {
    console.error(`✗ ${app.name} failed:`, err, stderr ? `\nSTDERR:\n${stderr}` : "");
    throw err;
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 200));
  }
}

for (const app of APPS) {
  await smokeOne(app);
}
console.log("All 3 production servers passed live smoke checks!");
