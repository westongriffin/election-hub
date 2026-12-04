#!/usr/bin/env node
// Opens every canonical address (scripts/canonical-routes.mjs) in headless Chrome against a built, served site and fails
// when a page has no h1, an h1 that says "not found", an uncaught error, or never finishes loading.
//
//   npm run build && (cd dist && python3 -m http.server 4173) &
//   node scripts/smoke-routes.mjs --url http://localhost:4173/ [--chrome "/path/to/Chrome"] [--timeout 30000] [--only race]
//
// Uses the Chrome DevTools protocol directly (Node's built-in WebSocket); no browser library is needed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { CANONICAL } from "./canonical-routes.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : d;
};
const BASE = opt("url", "");
if (!/^https?:\/\//.test(BASE)) {
  console.error("usage: node scripts/smoke-routes.mjs --url http://localhost:4173/");
  process.exit(2);
}
const CHROME = opt("chrome", process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome");
const TIMEOUT = Number(opt("timeout", "30000"));
const ONLY = opt("only", "");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-chrome-"));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });
let cleaned = false;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  try {
    chrome.kill();
  } catch {
    /* gone */
  }
  // Chrome may still be writing its profile while it exits: removing it is best effort.
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* left in the temp folder */
  }
};
process.on("exit", cleanup);

async function devtoolsPort() {
  const f = path.join(dir, "DevToolsActivePort");
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(f)) {
      const [port] = fs.readFileSync(f, "utf8").split("\n");
      if (port) return port;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("Chrome did not start");
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(msg.error.message));
      else ok(msg.result);
    } else for (const l of listeners) l(msg);
  });
  const ready = new Promise((ok, fail) => {
    ws.addEventListener("open", ok);
    ws.addEventListener("error", fail);
  });
  return {
    ready,
    send: (method, params = {}, sessionId) =>
      new Promise((ok, fail) => {
        const n = ++id;
        pending.set(n, { ok, fail });
        ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
      }),
    on: (fn) => listeners.push(fn),
    close: () => ws.close(),
  };
}

const port = await devtoolsPort();
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const cdp = connect(version.webSocketDebuggerUrl);
await cdp.ready;

const routes = CANONICAL.filter((h) => !ONLY || h.includes(ONLY));
const problems = [];
const STATE = `(() => {
  const h1 = document.querySelector("h1");
  const busy = document.querySelector('[aria-busy="true"], .cm-card-loading');
  const text = document.body ? document.body.innerText : "";
  return { h1: h1 ? h1.textContent.trim() : null, busy: !!busy, loading: /\\bLoading\\b/.test(text.slice(0, 4000)) };
})()`;

for (const h of routes) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const errors = [];
  cdp.on((m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? m.params.exceptionDetails?.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args?.map((a) => a.value ?? a.description).join(" "));
  });
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Page.enable", {}, sessionId);
  const t0 = Date.now();
  await cdp.send("Page.navigate", { url: new URL(h, BASE).href }, sessionId);
  let st = null;
  while (Date.now() - t0 < TIMEOUT) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      st = (await cdp.send("Runtime.evaluate", { expression: STATE, returnByValue: true }, sessionId)).result.value;
    } catch {
      continue;
    }
    if (st?.h1 && !st.busy && !st.loading) break;
  }
  const ms = Date.now() - t0;
  const bad = [];
  if (!st?.h1) bad.push("no h1");
  else if (/not found/i.test(st.h1)) bad.push(`h1 "${st.h1}"`);
  if (st?.busy || st?.loading) bad.push(`still loading after ${TIMEOUT / 1000} s`);
  if (errors.length) bad.push(`errors: ${errors.slice(0, 3).join(" | ")}`);
  console.log(`${bad.length ? "FAIL" : "ok  "}  ${h}  (${ms} ms)  ${st?.h1 ?? ""}${bad.length ? `\n      ${bad.join("; ")}` : ""}`);
  if (bad.length) problems.push(h);
  await cdp.send("Target.closeTarget", { targetId });
}
cdp.close();
console.log(`\n${routes.length - problems.length} of ${routes.length} canonical addresses open a real page`);
cleanup();
process.exit(problems.length ? 1 : 0);
