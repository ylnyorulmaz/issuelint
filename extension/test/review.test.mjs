import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { reviewIssueLint } from "../src/lib/review.ts";
import { MOCK_QUICK_SCAN, MOCK_DECISION } from "../src/lib/mock.ts";
import { normalizeScorecard, ScorecardError } from "../src/lib/scorecard.ts";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const url = "https://issuelint.com/api/quick-scan";
const body = { title: "Sample", description: "Edited Markdown", type: "General", domain: "Other" };
function options(detailed, controller = new AbortController()) {
  return { url, body, apiKey: "preview-test-secret-code-123", signal: controller.signal, detailed };
}
test("Quick and detailed use one scan each; detailed forwards exactly the original task and gates", async () => {
  const calls = [];
  globalThis.fetch = async (u, init) => {
    calls.push({ u, init });
    return Response.json(u === url ? MOCK_QUICK_SCAN : MOCK_DECISION.explanation);
  };
  const q = normalizeScorecard(await reviewIssueLint(options(false)));
  assert.equal(calls.length, 1);
  assert.equal(q.kind, "quick_scan");
  let stages = 0;
  const d = normalizeScorecard(await reviewIssueLint({ ...options(true), onExplaining: () => stages++ }));
  assert.equal(stages, 1);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(c => c.u), [url, url, "https://issuelint.com/api/explain-scan"]);
  for (const { init } of calls) {
    assert.deepEqual(JSON.parse(init.body), body);
    assert.equal(init.headers.Authorization, "Bearer preview-test-secret-code-123");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
  }
  assert.equal(calls[2].init.headers["X-Scan-Assessments"], MOCK_QUICK_SCAN.scan.gates.map(g => g.assessment).join(","));
  assert.equal(calls[2].init.headers["X-Scan-Confidence"], MOCK_QUICK_SCAN.scan.gates.map(g => g.confidence).join(","));
  assert.deepEqual(d.dimensions, q.dimensions);
  assert.equal(d.explanation.status, "partial");
});
test("No explanation call for a clean high-confidence scan, including exactly 70%", async () => {
  const clean = structuredClone(MOCK_QUICK_SCAN);
  clean.scan.gates = clean.scan.gates.map(g => ({ ...g, assessment: "clear", confidence: 0.7 }));
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json(clean); };
  const card = normalizeScorecard(await reviewIssueLint(options(true)));
  assert.equal(calls, 1);
  assert.equal(card.counts.clear, 11);
  assert.equal(card.explanation.status, "not_needed");
});
test("Failed explanation preserves screening with no retry; malformed scan stops the flow", async () => {
  let calls = 0;
  globalThis.fetch = async () => ++calls === 1 ? Response.json(MOCK_QUICK_SCAN) : new Response("{}", { status: 502 });
  const card = normalizeScorecard(await reviewIssueLint(options(true)));
  assert.equal(calls, 2);
  assert.equal(card.explanation.status, "unavailable");
  assert.deepEqual(card.dimensions, normalizeScorecard(MOCK_QUICK_SCAN).dimensions);
  calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ mode: "quick_scan" }); };
  await assert.rejects(reviewIssueLint(options(true)), ScorecardError);
  assert.equal(calls, 1);
});
test("Cancellation during explanations does not publish a completed result or retry", async () => {
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return Response.json(MOCK_QUICK_SCAN);
    controller.abort();
    throw new DOMException("cancelled", "AbortError");
  };
  await assert.rejects(reviewIssueLint(options(true, controller)));
  assert.equal(calls, 2);
});
