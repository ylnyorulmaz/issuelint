// Real unpacked MV3 extension, local mock API only. The test copy alone has a pre-granted localhost origin.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdtemp, cp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOCK_QUICK_SCAN, MOCK_DECISION } from "../src/lib/mock.ts";

const { chromium } = createRequire(import.meta.url)("playwright");
let temp, context, server, panel, base;
const calls = [];
let failExplanation = false;
const errors = [];
const token = "test-preview-code-not-a-real-secret";
before(async () => {
  temp = await mkdtemp(join(tmpdir(), "clipper-panel-"));
  const extension = join(temp, "extension");
  await cp(new URL("../dist/", import.meta.url), extension, { recursive: true });
  const manifestPath = join(extension, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  assert.equal(manifest.version, "0.2.1");
  assert.equal(manifest.host_permissions, undefined);
  manifest.host_permissions = ["http://127.0.0.1/*"];
  await writeFile(manifestPath, JSON.stringify(manifest));
  server = createServer(async (req, res) => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
    if (req.method !== "POST") { res.writeHead(404, cors); res.end("{}"); return; }
    let data = "";
    for await (const chunk of req) data += chunk;
    calls.push({ path: req.url, headers: req.headers, body: JSON.parse(data) });
    const scan = req.url === "/api/quick-scan";
    const explain = req.url === "/api/explain-scan";
    res.writeHead(scan || (explain && !failExplanation) ? 200 : 502, cors);
    res.end(JSON.stringify(scan ? MOCK_QUICK_SCAN : explain && !failExplanation
      ? MOCK_DECISION.explanation : { error: "TEST_UNAVAILABLE", message: "Test failure" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + server.address().port;
  context = await chromium.launchPersistentContext(join(temp, "profile"), {
    channel: "chromium", headless: true, viewport: { width: 340, height: 800 },
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension],
  });
  const sw = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const id = new URL(sw.url()).host;
  panel = await context.newPage();
  panel.on("pageerror", err => errors.push(err.message));
  await panel.goto("chrome-extension://" + id + "/sidepanel.html");
});
after(async () => {
  await context?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  if (temp) await rm(temp, { recursive: true, force: true });
});
async function configure(mode, mockMode = false) {
  await panel.evaluate(async ({ mode, mockMode, base, token }) => {
    await chrome.storage.sync.set({ MODE: mode, SERVER_URL: base, MOCK_MODE: mockMode });
    await chrome.storage.local.set({ API_KEY: token });
  }, { mode, mockMode, base, token });
  await panel.reload();
  await panel.waitForFunction(() => document.getElementById("backend-badge-text").textContent.length > 0 &&
    !document.getElementById("reextract").disabled);
  await panel.locator("#markdown").fill("Edited task description for browser test.");
  await panel.locator(mode === "analyze_v2" ? "#analyze-detailed" : "#analyze").click();
  await panel.locator("#results .gates").waitFor({ state: "visible" });
}
test("unpacked Clipper: Quick Scan renders four statuses, one request, strict size limit", async () => {
  calls.length = 0;
  await configure("quick_scan");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/quick-scan");
  assert.equal(calls[0].headers.authorization, "Bearer " + token);
  assert.equal(calls[0].body.description, "Edited task description for browser test.");
  assert.equal(await panel.locator("#results .gate").count(), 11);
  assert.equal(await panel.locator("#results .stat").count(), 4);
  assert.equal(await panel.locator("#results .gate-review").count(), 1);
  assert.match(await panel.locator("#results .gate-review").innerText(), /NEEDS REVIEW/);
  await panel.locator("#markdown").fill("x".repeat(6501));
  assert.equal(await panel.locator("#analyze").isDisabled(), true);
  assert.equal(await panel.locator("#analyze-detailed").isDisabled(), true);
});
test("Detailed Analyze keeps fixed gates, warning, Clarify and Suggested Fix", async () => {
  calls.length = 0;
  await configure("analyze_v2");
  assert.deepEqual(calls.map(c => c.path), ["/api/quick-scan", "/api/explain-scan"]);
  assert.deepEqual(calls[1].body, calls[0].body);
  assert.equal(calls[1].headers["x-scan-assessments"], MOCK_QUICK_SCAN.scan.gates.map(g => g.assessment).join(","));
  assert.equal(calls[1].headers["x-scan-confidence"], MOCK_QUICK_SCAN.scan.gates.map(g => g.confidence).join(","));
  assert.equal(await panel.locator("#results .gate").count(), 11);
  assert.equal(await panel.locator("#results .gate-review").count(), 1);
  assert.equal(await panel.locator("#results .gate-issue").count(), 2);
  const completion = panel.locator("#results .gate").filter({ has: panel.locator(".gate-label", { hasText: /^Completion$/ }) });
  await completion.locator("summary").click();
  assert.match(await completion.innerText(), /Source evidence not verified/);
  assert.match(await completion.innerText(), /Clarify/i);
  assert.match(await completion.innerText(), /Suggested Fix/i);
  assert.equal(await completion.locator("blockquote").count(), 0);
  assert.match(await panel.locator("#results .explanation-note").innerText(), /Gemini decisions retained/);
});
test("explanation API failure leaves the same 11 original gates without retry", async () => {
  calls.length = 0;
  failExplanation = true;
  try {
    await configure("analyze_v2");
    assert.equal(calls.length, 2);
    assert.equal(await panel.locator("#results .gate").count(), 11);
    assert.equal(await panel.locator("#results .gate-issue").count(), 2);
    assert.equal(await panel.locator("#results .gate-review").count(), 1);
    assert.match(await panel.locator("#results .explanation-note").innerText(), /Gemini decisions retained/);
  } finally { failExplanation = false; }
});
test("legacy mock flag is ignored, both live actions appear, no sample controls", async () => {
  calls.length = 0;
  await configure("analyze_v2", true);
  assert.deepEqual(calls.map(c => c.path), ["/api/quick-scan", "/api/explain-scan"]);
  assert.equal(await panel.locator("#mock-mode, #mock-badge, #results .pill-mock").count(), 0);
  assert.equal(await panel.locator("#analyze").isVisible(), true);
  assert.equal(await panel.locator("#analyze-detailed").isVisible(), true);
  calls.length = 0;
  await panel.locator("#analyze").click();
  await panel.locator("#results .gates").waitFor({ state: "visible" });
  assert.deepEqual(calls.map(c => c.path), ["/api/quick-scan"]);
  assert.deepEqual(errors, []);
});
test("theme and settings are distinct, theme persists across reload", async () => {
  const html = panel.locator("html");
  const theme = panel.locator("#theme-toggle");
  const settings = panel.locator("#settings");
  assert.equal(await settings.isVisible(), false);
  await theme.click();
  assert.equal(await html.getAttribute("data-theme"), "light");
  assert.equal(await settings.isVisible(), false);
  await panel.reload();
  await panel.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await panel.locator("#settings-toggle").click();
  assert.equal(await settings.isVisible(), true);
  assert.equal(await html.getAttribute("data-theme"), "light");
  await panel.locator("#settings-toggle").click();
  await theme.click();
  assert.equal(await html.getAttribute("data-theme"), "dark");
  assert.deepEqual(errors, []);
});
