#!/usr/bin/env node
/**
 * Registers Backseat, Rewind, and Multiverse as "Sign in with Boat" OAuth apps
 * using the `boat app create` CLI and writes their client IDs & secrets into `.env`.
 *
 * Prerequisite: run `boat login` with a user session (API keys cannot manage OAuth apps).
 *
 * Usage:
 *   node scripts/register-boat-apps.mjs
 *   node scripts/register-boat-apps.mjs \
 *     --backseat-url https://backseat-live.fly.dev \
 *     --rewind-url https://rewind-live.fly.dev \
 *     --multiverse-url https://multiverse-live.fly.dev
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENV_PATH = path.join(ROOT, ".env");
const ENV_EXAMPLE_PATH = path.join(ROOT, ".env.example");

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--") && argv[i + 1]) {
      out[arg.slice(2)] = argv[++i].replace(/\/$/, "");
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

const APPS = [
  {
    name: "Backseat",
    envPrefix: "BACKSEAT",
    localRedirect: "http://localhost:3001/auth/boat/callback",
    prodOrigin: args["backseat-url"] ?? null,
  },
  {
    name: "Rewind",
    envPrefix: "REWIND",
    localRedirect: "http://localhost:3002/auth/boat/callback",
    prodOrigin: args["rewind-url"] ?? null,
  },
  {
    name: "Multiverse",
    envPrefix: "MULTIVERSE",
    localRedirect: "http://localhost:3003/auth/boat/callback",
    prodOrigin: args["multiverse-url"] ?? null,
  },
];

function upsertEnv(content, key, value) {
  const line = `${key}=${value}`;
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    return content.replace(regex, line);
  }
  return `${content.trimEnd()}\n${line}\n`;
}

function readOrInitEnv() {
  if (fs.existsSync(ENV_PATH)) {
    return fs.readFileSync(ENV_PATH, "utf8");
  }
  const base = fs.existsSync(ENV_EXAMPLE_PATH) ? fs.readFileSync(ENV_EXAMPLE_PATH, "utf8") : "";
  return upsertEnv(base, "BOAT_TOKEN_ENC_KEY", crypto.randomBytes(32).toString("hex"));
}

// Check CLI auth first
try {
  execFileSync("boat", ["app", "list", "--json"], { stdio: ["ignore", "pipe", "pipe"] });
} catch (err) {
  const stderr = err?.stderr?.toString?.() ?? String(err);
  console.error("Cannot access `boat app` with current Boat CLI credentials.");
  console.error(stderr.trim());
  console.error("\nRun `boat login` with your personal Boat account first, then re-run:");
  console.error("  node scripts/register-boat-apps.mjs");
  process.exit(1);
}

let envContent = readOrInitEnv();
if (!/^BOAT_TOKEN_ENC_KEY=[0-9a-fA-F]{64}$/m.test(envContent)) {
  envContent = upsertEnv(envContent, "BOAT_TOKEN_ENC_KEY", crypto.randomBytes(32).toString("hex"));
}

for (const app of APPS) {
  const cliArgs = ["app", "create", app.name, "--redirect-uri", app.localRedirect];
  if (app.prodOrigin) {
    cliArgs.push("--redirect-uri", `${app.prodOrigin}/auth/boat/callback`, "--website", app.prodOrigin);
  }
  cliArgs.push("--json");

  console.log(`Registering ${app.name} via \`boat ${cliArgs.join(" ")}\`...`);
  const raw = execFileSync("boat", cliArgs, { encoding: "utf8" }).trim();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Handle JSONL or extra log lines before the JSON object
    const lastJsonLine = raw.split("\n").reverse().find((l) => l.trim().startsWith("{"));
    if (!lastJsonLine) {
      throw new Error(`Unexpected boat CLI output for ${app.name}:\n${raw}`);
    }
    parsed = JSON.parse(lastJsonLine);
  }

  const clientId = parsed.client_id ?? parsed.clientId ?? parsed.id;
  const clientSecret = parsed.client_secret ?? parsed.clientSecret ?? "";
  if (!clientId) {
    throw new Error(`Missing client_id in boat CLI response for ${app.name}: ${raw}`);
  }

  envContent = upsertEnv(envContent, `${app.envPrefix}_BOAT_CLIENT_ID`, clientId);
  if (clientSecret) {
    envContent = upsertEnv(envContent, `${app.envPrefix}_BOAT_CLIENT_SECRET`, clientSecret);
  }
  envContent = upsertEnv(envContent, `${app.envPrefix}_REDIRECT_URI`, app.localRedirect);
  console.log(`✓ ${app.name} registered (client_id=${clientId})`);
}

fs.writeFileSync(ENV_PATH, envContent, { mode: 0o600 });
console.log(`\nUpdated ${ENV_PATH} (mode 0600). Restart your servers to use live "Sign in with Boat"!`);
