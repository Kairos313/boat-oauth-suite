// Render beat stills for visual QA:  node scripts/stills.mjs <CompId> <frame,frame,...> [scale]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [id, framesArg, scaleArg] = process.argv.slice(2);
const frames = framesArg.split(",").map(Number);
const scale = Number(scaleArg ?? 0.6);
const browserExecutable =
  process.env.CHROME ??
  "/home/user/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell";
const serveUrl = path.join(root, "build");
const browser = await openBrowser("chrome", { browserExecutable });
const composition = await selectComposition({ serveUrl, id, puppeteerInstance: browser, browserExecutable });
for (const frame of frames) {
  const output = path.join(root, "out", "stills", `${id}-${String(frame).padStart(4, "0")}.jpeg`);
  await renderStill({
    composition,
    serveUrl,
    output,
    frame,
    scale,
    imageFormat: "jpeg",
    jpegQuality: 88,
    puppeteerInstance: browser,
    browserExecutable,
  });
  console.log(output);
}
await browser.close({ silent: true });
