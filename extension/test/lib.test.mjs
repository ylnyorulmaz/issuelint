import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanupMarkdown, truncateMarkdown } from "../src/lib/markdown.ts";
import { checkApiUrl } from "../src/lib/api-url.ts";
import { normalizeScorecard, groupByDimension, normalizeStatus, ScorecardError } from "../src/lib/scorecard.ts";
import { MOCK_RESPONSE } from "../src/lib/mock.ts";

test("cleanupMarkdown removes empty links, empty bullets and extra blank lines", () => {
  const md = "# Title  \n\n\n\n[](https://x.test)\n-   \n- item\n![ ](a.png)\n[keep](  )\r\nend ";
  assert.equal(cleanupMarkdown(md), "# Title\n\n- item\n\nkeep\nend");
});

test("truncateMarkdown cuts on a line boundary and flags truncation", () => {
  const line = "x".repeat(99) + "\n";
  const { text, truncated } = truncateMarkdown(line.repeat(20), 1050);
  assert.equal(truncated, true);
  assert.equal(text.length, 999);
  assert.deepEqual(truncateMarkdown("short", 10), { text: "short", truncated: false });
});

test("checkApiUrl accepts https and localhost http only", () => {
  const ok = checkApiUrl(" https://api.example.com:8443/v1/clip ");
  assert.equal(ok.ok, true);
  assert.equal(ok.ok && ok.originPattern, "https://api.example.com/*");
  assert.equal(checkApiUrl("http://localhost:8787/api").ok, true);
  assert.equal(checkApiUrl("http://api.example.com").ok, false);
  assert.equal(checkApiUrl("https://user:pw@api.example.com").ok, false);
  assert.equal(checkApiUrl("ftp://api.example.com").ok, false);
  assert.equal(checkApiUrl("not a url").ok, false);
  assert.equal(checkApiUrl("").ok, false);
});

test("mock response normalizes to a full 11-dimension scorecard", () => {
  const card = normalizeScorecard(structuredClone(MOCK_RESPONSE));
  assert.equal(card.status, "needs_clarification");
  assert.deepEqual(card.counts, { gaps: 3, clear: 7, notApplicable: 1, needsReview: 0 });
  assert.equal(card.dimensions.length, 11);
  assert.equal(card.findings.length, 3);
  for (const f of card.findings) {
    assert.ok(f.issue && f.question && f.evidence.length > 0);
  }
  assert.deepEqual(groupByDimension(card.findings).map(([d]) => d), ["contradictions", "completion", "references"]);
});

test("counts are derived from checks when the backend omits them", () => {
  const card = normalizeScorecard({
    status: "Ready",
    checks: [
      { dimension: "scope", assessment: "clear" },
      { dimension: "outcome", assessment: "not_applicable" },
      { dimension: "clarity", assessment: "gap", title: "Ambiguous term", evidence: "the thing", question: "Which thing?" },
      { dimension: "bogus" },
    ],
  });
  assert.equal(card.status, "ready");
  assert.deepEqual(card.counts, { gaps: 1, clear: 1, notApplicable: 1, needsReview: 0 });
  assert.deepEqual(card.findings[0].evidence, ["the thing"]);
});

test("findings-only and wrapped responses are accepted", () => {
  const card = normalizeScorecard({
    analysis: {
      status: "blocked",
      summary: "Two blockers.",
      findings: [
        { dimension: "dependencies", severity: "Critical", title: "Waiting on API", detail: "d", evidence: ["a"], question: "q?" },
        { issue: "No owner", clarification_question: "Who owns it?" },
      ],
    },
  });
  assert.equal(card.status, "blocked");
  assert.equal(card.counts.gaps, 2);
  assert.equal(card.findings[0].severity, "critical");
  assert.equal(card.findings[1].dimension, "general");
  assert.equal(card.findings[1].question, "Who owns it?");
});

test("unrecognized responses are rejected", () => {
  assert.throws(() => normalizeScorecard(null), ScorecardError);
  assert.throws(() => normalizeScorecard([1, 2]), ScorecardError);
  assert.throws(() => normalizeScorecard({ ok: true }), ScorecardError);
  assert.equal(normalizeStatus("needs clarification"), "needs_clarification");
  assert.equal(normalizeStatus(42), "unknown");
});

test("cleanupMarkdown tightens list markers but leaves code fences alone", () => {
  const md = "-   one\n    -   nested\n1.  first\n-   [x]  done\n```\n-   literal\n```";
  assert.equal(cleanupMarkdown(md), "- one\n    - nested\n1. first\n- [x] done\n```\n-   literal\n```");
});

test("Quick Scan keeps all four statuses; 70% is not review", async () => {
  const { MOCK_QUICK_SCAN } = await import("../src/lib/mock.ts");
  const card = normalizeScorecard(structuredClone(MOCK_QUICK_SCAN));
  assert.equal(card.kind, "quick_scan");
  assert.equal(card.status, "unknown");
  assert.deepEqual(card.findings, []);
  assert.deepEqual(card.counts, { gaps: 2, clear: 7, notApplicable: 1, needsReview: 1 });
  assert.equal(card.dimensions.length, 11);
  const refs = card.dimensions.find(d => d.dimension === "references");
  assert.equal(refs.decision, "NOT OK");
  assert.equal(refs.mark, "review");
  assert.equal(refs.confidence, 0.6);
  assert.equal(card.dimensions.find(d => d.dimension === "dependencies").mark, "pass");
  for (const mutate of [
    r => r.scan.gates.pop(),
    r => { r.scan.gates[1] = r.scan.gates[0]; },
    r => { delete r.scan.gates[0].confidence; },
    r => { r.scan.gates[0].confidence = 1.1; },
    r => { r.scan.gates[0].assessment = "maybe"; },
  ]) {
    const raw = structuredClone(MOCK_QUICK_SCAN);
    mutate(raw);
    assert.throws(() => normalizeScorecard(raw), ScorecardError);
  }
});

test("Detailed Analyze preserves screening, source warnings and missing explanations", async () => {
  const { MOCK_QUICK_SCAN, MOCK_DECISION } = await import("../src/lib/mock.ts");
  const card = normalizeScorecard(structuredClone(MOCK_DECISION));
  assert.equal(card.kind, "detailed");
  const scan = normalizeScorecard(MOCK_QUICK_SCAN);
  assert.deepEqual(card.dimensions, scan.dimensions);
  assert.deepEqual(card.counts, scan.counts);
  assert.equal(card.explanation.status, "partial");
  assert.deepEqual(card.explanation.selected, ["contradictions", "completion", "references"]);
  assert.deepEqual(card.explanation.unavailable, ["references"]);
  assert.equal(card.findings.length, 2);
  const completion = card.findings.find(f => f.dimension === "completion");
  assert.match(completion.detail, /Source evidence not verified/);
  assert.deepEqual(completion.evidence, []);
  assert.equal(completion.priority, "none");
  assert.match(completion.fix, /Acceptance criteria/);
});

test("Detailed Analyze supports low-confidence OK/N/A and does not escalate them", async () => {
  const { MOCK_QUICK_SCAN } = await import("../src/lib/mock.ts");
  const screening = structuredClone(MOCK_QUICK_SCAN);
  screening.scan.gates = screening.scan.gates.map(g => ({ ...g, assessment: "clear", confidence: 0.95 }));
  screening.scan.gates[0].confidence = 0.69;
  screening.scan.gates[10] = { ...screening.scan.gates[10], assessment: "not_applicable", confidence: 0.69 };
  const note = { evidence: "", question: "", fix: "", priority: "high" };
  const response = { explanations: { contradictions: "No established conflict.", feasibility: "Insufficient source context." },
    details: { contradictions: note, feasibility: note } };
  const card = normalizeScorecard({ mode: "detailed", screening, explanation: response });
  assert.deepEqual(card.counts, { gaps: 0, clear: 9, notApplicable: 0, needsReview: 2 });
  assert.equal(card.dimensions[0].decision, "OK");
  assert.equal(card.dimensions[10].decision, "N/A");
  assert.equal(card.explanation.status, "complete");
  assert.ok(card.findings.every(f => f.priority === "none" && f.question === "" && f.fix === ""));
});

test("Explanation failure or malformed extra keys cannot erase or change fixed Gemini gates", async () => {
  const { MOCK_QUICK_SCAN, MOCK_DECISION } = await import("../src/lib/mock.ts");
  for (const response of [null, {}, { ...MOCK_DECISION.explanation, explanations: { scope: "unrequested" } }]) {
    const card = normalizeScorecard({ mode: "detailed", screening: MOCK_QUICK_SCAN, explanation: response });
    assert.equal(card.explanation.status, "unavailable");
    assert.deepEqual(card.explanation.unavailable, ["contradictions", "completion", "references"]);
    assert.deepEqual(card.dimensions, normalizeScorecard(MOCK_QUICK_SCAN).dimensions);
  }
});
