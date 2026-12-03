// Regenerates the README screenshots in docs/screenshots/ from made-up data (dev/screenshot-sample.json).
// Needs Google Chrome and Node 22+, with the dev server running:  python3 -m http.server 8765
// Usage: node dev/screenshots.mjs
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.env.BASE || "http://localhost:8765/";
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = fileURLToPath(new URL("../docs/screenshots/", import.meta.url));
const PORT = 9333;
// Pretend it's mid-month so the sample month has some history to show.
const FAKE_NOW = "2026-12-14T15:30:00";

const shots = [
  { name: "phone-add", w: 390, h: 844, mobile: true, scheme: "light",
    steps: [["focus", "#amt"], ["type", "18.40"], ["focus", "#desc"], ["type", "groc"]] },
  { name: "phone-stats-dark", w: 390, h: 844, mobile: true, scheme: "dark", steps: [["click", "#mini"]] },
  { name: "desktop", w: 1280, h: 820, mobile: false, scheme: "light", steps: [] },
  { name: "desktop-dark", w: 1280, h: 820, mobile: false, scheme: "dark", steps: [] },
];

const profile = mkdtempSync(join(tmpdir(), "pocketbook-shots-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--hide-scrollbars", "--no-first-run", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("Chrome didn't start");
}

const ws = new WebSocket(await target());
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0; const waiting = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { const { ok, fail } = waiting.get(m.id); waiting.delete(m.id); m.error ? fail(new Error(m.error.message)) : ok(m.result); }
});
const send = (method, params = {}) => new Promise((ok, fail) => { const n = ++id; waiting.set(n, { ok, fail }); ws.send(JSON.stringify({ id: n, method, params })); });
const run = (js) => send("Runtime.evaluate", { expression: js, awaitPromise: true });

await send("Page.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const R = Date, off = new R(${JSON.stringify(FAKE_NOW)}).getTime() - R.now();
  class D extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + off); } static now() { return R.now() + off; } }
  window.Date = D;
  try { localStorage.setItem("spending-last-backup", String(D.now())); } catch (e) {}  // no backup reminder in shots
})();` });

mkdirSync(OUT, { recursive: true });
for (const s of shots) {
  await send("Emulation.setDeviceMetricsOverride", { width: s.w, height: s.h, deviceScaleFactor: 2, mobile: s.mobile });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: s.scheme }] });
  await run("localStorage.clear()").catch(() => {});
  await send("Page.navigate", { url: BASE + "?fixture=dev/screenshot-sample.json" });
  await sleep(1500);
  for (const [act, arg] of s.steps) {
    if (act === "focus") await run(`document.querySelector(${JSON.stringify(arg)}).focus()`);
    if (act === "click") await run(`document.querySelector(${JSON.stringify(arg)}).click()`);
    if (act === "type") await send("Input.insertText", { text: arg });
    await sleep(250);
  }
  await sleep(400);
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(OUT, s.name + ".png"), Buffer.from(data, "base64"));
  console.log("saved", s.name + ".png");
}
ws.close(); chrome.kill();
await sleep(300);
rmSync(profile, { recursive: true, force: true });
