// Boots the built MCP server over stdio (dist/index.js) and drives it with the official MCP client,
// against a local mock of the IssueLint Worker. No real API key or network is used.
// Run: npm run smoke-test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const SERVER = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const KEY_OK = "test-key-ok-000000000000000";
const KEY_401 = "test-key-401-00000000000000";
const KEY_403 = "test-key-403-00000000000000";
const KEY_429 = "test-key-429-00000000000000";
const KEY_SLOW = "test-key-slow-0000000000000";
const KEY_RATE502 = "test-key-rate502-0000000000";

const gate = (dimension, assessment, confidence = .9) => ({dimension, assessment, confidence});
const SCAN = {mode:"quick_scan",analyzed:true,scan:{model:"gemini-decision-1",checked:11,durationMs:900,gates:[
  gate("contradictions","gap"),gate("actionability","clear"),gate("scope","clear",.69),
  gate("granularity","clear",.70),gate("behavior","gap",.60),gate("completion","gap"),
  gate("outcome","clear"),gate("references","clear",.51),gate("dependencies","not_applicable",.65),
  gate("clarity","clear"),gate("feasibility","not_applicable"),
]}};
const CLEAN = {...SCAN,scan:{...SCAN.scan,gates:SCAN.scan.gates.map(g=>({...g,assessment:"clear",confidence:.95}))}};
const EXPLANATIONS = {explanations:{
  contradictions:"Currency scope conflicts.",scope:"Scope may need confirmation.",
  behavior:"The expected behavior needs review.",completion:"No verifiable done state.",dependencies:"No explicit dependency is established.",
},details:{
  contradictions:{evidence:"Only USD prices are affected",question:"Should EUR change too?",fix:"",priority:"none"},
  scope:{evidence:"",question:"",fix:"",priority:"none"},
  behavior:{evidence:"Totals are off by one cent.",question:"Which rounding rule?",fix:"Use [confirmed rounding rule].",priority:"normal"},
  completion:{evidence:"Totals are off by one cent.",question:"",fix:"",priority:"none"},
  dependencies:{evidence:"",question:"",fix:"",priority:"none"},
},unavailable:["references"]};
const KEY_CLEAN="test-key-clean-000000000000";
const KEY_BAD_SCAN="test-key-badscan-0000000000";
const KEY_BAD_EXPLAIN="test-key-badexplain-00000000";
const KEY_FAILED_EXPLAIN="test-key-failedexplain-000000";
let mock;
let baseUrl;
const requests = [];

before(async () => {
  mock = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const auth = req.headers.authorization ?? "";
      requests.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
      const send = (status, obj) => {
        res.writeHead(status, { "Content-Type": "application/json", "X-Request-ID": req.headers["x-request-id"] ?? "" });
        res.end(JSON.stringify(obj));
      };
      if (!["/api/quick-scan","/api/explain-scan"].includes(req.url) || req.method !== "POST") return send(404, { error: "NOT_FOUND", message: "Unknown API endpoint." });
      if (auth === `Bearer ${KEY_401}`) return send(401, { error: "PREVIEW_AUTH_REQUIRED", message: "A valid preview token is required." });
      if (auth === `Bearer ${KEY_403}`) return send(403, {});
      if (auth === `Bearer ${KEY_429}`) return send(429, { error: "RATE_LIMITED", message: "Too many requests." });
      if (auth === `Bearer ${KEY_RATE502}`) return send(502, { error: "DECISION_RATE_LIMIT", message: "Gemini Decision 1 rate limit reached. Try again later." });
      if (auth === `Bearer ${KEY_SLOW}`) return setTimeout(() => send(200, SCAN), 2_000);
      if (auth === `Bearer ${KEY_BAD_SCAN}`) return send(200,{...SCAN,scan:{...SCAN.scan,gates:SCAN.scan.gates.slice(0,10)}});
      if (auth === `Bearer ${KEY_CLEAN}`) return send(200,CLEAN);
      if ([KEY_OK,KEY_BAD_EXPLAIN,KEY_FAILED_EXPLAIN].some(k=>auth===`Bearer ${k}`)){
        if(req.url==="/api/quick-scan")return send(200,SCAN);
        if(auth===`Bearer ${KEY_FAILED_EXPLAIN}`)return send(502,{error:"EXPLANATION_FAILED"});
        if(auth===`Bearer ${KEY_BAD_EXPLAIN}`)return send(200,{...EXPLANATIONS,details:{...EXPLANATIONS.details,scope:{...EXPLANATIONS.details.scope,fix:123}}});
        return send(200,EXPLANATIONS);
      }
      return send(401, { error: "PREVIEW_AUTH_REQUIRED", message: "A valid preview token is required." });
    });
  });
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  baseUrl = `http://localhost:${mock.address().port}`;
});
after(() => new Promise((r) => mock.close(r)));

async function connect(env) {
  const stderr = [];
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { PATH: process.env.PATH ?? "", ISSUELINT_API_URL: baseUrl, ...env },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d) => stderr.push(String(d)));
  const client = new Client({ name: "smoke-test", version: "0.0.0" });
  await client.connect(transport);
  return { client, stderr, close: () => client.close() };
}

const TASK = {
  title: "PAY-123 Fix rounding on the checkout summary",
  description: "Totals are off by one cent. Only USD prices are affected. Verify EUR totals before release.",
};
const text = (r) => r.content.map((c) => c.text).join("\n");

test("boots over stdio and lists tools and the prompt", async () => {
  const { client, close } = await connect({ ISSUELINT_API_KEY: KEY_OK });
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ["lint_markdown", "lint_task"]);
    const lintTask = tools.find((t) => t.name === "lint_task");
    assert.deepEqual(lintTask.inputSchema.required?.sort(), ["description", "title"]);
    assert.deepEqual(lintTask.inputSchema.properties.type.enum, [
      "General", "Bug", "Feature", "Improvement", "Request", "Research", "Planning", "Documentation",
      "Technical Debt", "Testing", "Campaign", "Content Creation", "Social Media", "SEO",
      "Outreach", "Lead Qualification", "Follow-up", "Proposal", "Procurement", "Maintenance",
      "Process", "Audit", "Administration",
    ]);
    assert.equal(lintTask.inputSchema.properties.title.maxLength, 180);
    assert.equal(lintTask.inputSchema.properties.description.maxLength, 6500);
    assert.equal(lintTask.annotations.readOnlyHint, true);
    const md = tools.find((t) => t.name === "lint_markdown");
    assert.deepEqual(md.inputSchema.required, ["markdown"]);

    const { prompts } = await client.listPrompts();
    assert.deepEqual(prompts.map((p) => p.name), ["preflight_check"]);
    const prompt = await client.getPrompt({ name: "preflight_check", arguments: { request: "Add dark mode" } });
    assert.match(prompt.messages[0].content.text, /lint_task.*lint_markdown/s);
    assert.match(prompt.messages[0].content.text, /NEEDS REVIEW is uncertainty/);
    assert.match(prompt.messages[0].content.text, /Add dark mode$/);
  } finally {
    await close();
  }
});

test("detailed mode screens once and explains only fixed selected decisions",async()=>{
  requests.length=0;
  const {client,stderr,close}=await connect({ISSUELINT_API_KEY:KEY_OK});
  try{
    const r=await client.callTool({name:"lint_task",arguments:{...TASK,type:"Bug",criteria:"  ",context:"Checkout v2"}});
    assert.equal(r.isError,undefined);
    assert.deepEqual(requests.map(x=>x.url),["/api/quick-scan","/api/explain-scan"]);
    for(const req of requests){
      assert.equal(req.headers.authorization,`Bearer ${KEY_OK}`);
      assert.match(req.headers["x-request-id"],/^[a-zA-Z0-9_-]{8,64}$/);
      assert.deepEqual(req.body,{...TASK,type:"Bug",domain:"Software",context:"Checkout v2"});
    }
    assert.equal(requests[1].headers["x-scan-assessments"],SCAN.scan.gates.map(g=>g.assessment).join(","));
    assert.equal(requests[1].headers["x-scan-confidence"],SCAN.scan.gates.map(g=>g.confidence).join(","));
    const out=text(r),s=r.structuredContent;
    assert.match(out,/2 NOT OK/);
    assert.match(out,/Scope: NEEDS REVIEW.*69.0%.*original Gemini decision: OK/);
    assert.match(out,/Behavior: NEEDS REVIEW.*60.0%.*original Gemini decision: NOT OK/);
    assert.match(out,/Granularity: OK.*70.0%/);
    assert.match(out,/Dependencies: NEEDS REVIEW.*original Gemini decision: N\/A/);
    assert.match(out,/Clarify: Should EUR change too/);
    assert.match(out,/Explanation unavailable; Gemini decision retained/);
    assert.deepEqual(s.counts,{ok:4,notOk:2,notApplicable:1,needsReview:4});
    assert.equal(s.explanation.status,"partial");
    assert.deepEqual(s.explanation.unavailable,["references"]);
    assert.equal(s.gates[0].explanation.priority,"none");
    assert.equal(s.gates[5].explanation.fix,"");
    assert.equal(s.gates[0].decision,"NOT OK");
    assert.equal(s.gates[2].decision,"OK");
    assert.equal(s.gates[4].decision,"NOT OK");
    assert.equal(s.requestId,requests[0].headers["x-request-id"]);
    assert.equal(s.explanationRequestId,requests[1].headers["x-request-id"]);
    assert.doesNotMatch(stderr.join(""),new RegExp(KEY_OK));
    assert.doesNotMatch(stderr.join(""),/off by one cent|Currency scope/);
  }finally{await close();}
});
test("quick mode sends exactly one request; clean detailed mode also skips explanations",async()=>{
  for(const [key,mode,expected] of [[KEY_OK,"quick","not_requested"],[KEY_CLEAN,"detailed","not_needed"]]){
    requests.length=0;
    const {client,close}=await connect({ISSUELINT_API_KEY:key});
    try{
      const r=await client.callTool({name:"lint_task",arguments:{...TASK,mode}});
      assert.equal(r.isError,undefined);
      assert.deepEqual(requests.map(x=>x.url),["/api/quick-scan"]);
      assert.ok(!("mode" in requests[0].body));
      assert.equal(r.structuredContent.explanation.status,expected);
      assert.equal(r.structuredContent.gates.length,11);
    }finally{await close();}
  }
});
test("partial or total explanation failure cannot erase Gemini screening",async()=>{
  for(const [key,status] of [[KEY_BAD_EXPLAIN,"partial"],[KEY_FAILED_EXPLAIN,"unavailable"]]){
    requests.length=0;
    const {client,close}=await connect({ISSUELINT_API_KEY:key});
    try{
      const r=await client.callTool({name:"lint_task",arguments:TASK});
      assert.equal(r.isError,undefined);
      assert.equal(r.structuredContent.explanation.status,status);
      assert.equal(r.structuredContent.gates.length,11);
      assert.equal(r.structuredContent.gates[0].decision,"NOT OK");
      assert.match(text(r),/Gemini screening completed/);
      assert.equal(requests.length,2);
      if(status==="partial")assert.ok(r.structuredContent.gates[0].explanation);
    }finally{await close();}
  }
});
test("invalid screening fails closed and never calls explanation",async()=>{
  requests.length=0;
  const {client,close}=await connect({ISSUELINT_API_KEY:KEY_BAD_SCAN});
  try{
    const r=await client.callTool({name:"lint_task",arguments:TASK});
    assert.equal(r.isError,true);
    assert.match(text(r),/has NOT been checked/);
    assert.equal(requests.length,1);
  }finally{await close();}
});
test("lint_markdown maps like the Clipper extension and keeps source_url out of the request", async () => {
  requests.length = 0;
  const { client, close } = await connect({ ISSUELINT_API_KEY: KEY_OK });
  try {
    const markdown = "## Fix rounding on checkout\n\nTotals are off by one cent.";
    const r = await client.callTool({ name: "lint_markdown", arguments: { markdown, mode:"quick", source_url: "https://github.com/o/r/issues/1" } });
    assert.equal(r.isError, undefined);
    assert.deepEqual(requests[0].body, { title: "Fix rounding on checkout", description: markdown, type: "General", domain: "Software" });
    assert.match(text(r), /\*\*Source:\*\* https:\/\/github.com\/o\/r\/issues\/1/);
    assert.equal(r.structuredContent.sourceUrl, "https://github.com/o/r/issues/1");
  } finally {
    await close();
  }
});

test("missing API key returns an actionable tool error and sends nothing", async () => {
  requests.length = 0;
  const { client, close } = await connect({});
  try {
    const r = await client.callTool({ name: "lint_task", arguments: TASK });
    assert.equal(r.isError, true);
    assert.match(text(r), /ISSUELINT_API_KEY is not set/);
    assert.match(text(r), /has NOT been checked/);
    assert.equal(requests.length, 0);
  } finally {
    await close();
  }
});

test("HTTP 401 / 403 / 429 / rate-limit 502 map to clear errors", async () => {
  const cases = [
    [KEY_401, /rejected the API key \(HTTP 401 PREVIEW_AUTH_REQUIRED\)/],
    [KEY_403, /refused the request \(HTTP 403\)/],
    [KEY_429, /rate limited \(HTTP 429\).*do not retry in a loop/],
    [KEY_RATE502, /rate limited \(HTTP 502\)/],
  ];
  for (const [key, pattern] of cases) {
    const { client, stderr, close } = await connect({ ISSUELINT_API_KEY: key });
    try {
      const r = await client.callTool({ name: "lint_task", arguments: TASK });
      assert.equal(r.isError, true, String(pattern));
      assert.match(text(r), pattern);
      assert.match(text(r), /\(request [a-zA-Z0-9_-]{8,64}\)/);
      assert.doesNotMatch(stderr.join(""), new RegExp(key));
    } finally {
      await close();
    }
  }
});

test("timeout is reported and configurable via ISSUELINT_TIMEOUT_MS", async () => {
  const { client, close } = await connect({ ISSUELINT_API_KEY: KEY_SLOW, ISSUELINT_TIMEOUT_MS: "300" });
  try {
    const started = Date.now();
    const r = await client.callTool({ name: "lint_task", arguments: TASK });
    assert.equal(r.isError, true);
    assert.match(text(r), /did not respond within 0s|did not respond within/);
    assert.match(text(r), /ISSUELINT_TIMEOUT_MS/);
    assert.ok(Date.now() - started < 1_900, "aborted before the slow mock answered");
  } finally {
    await close();
  }
});

test("input limits: schema bounds and the 8,000-char total are enforced before any request", async () => {
  requests.length = 0;
  const { client, close } = await connect({ ISSUELINT_API_KEY: KEY_OK });
  try {
    const tooLongTitle = await client.callTool({ name: "lint_task", arguments: { ...TASK, title: "x".repeat(181) } });
    assert.equal(tooLongTitle.isError, true);
    const badType = await client.callTool({ name: "lint_task", arguments: { ...TASK, type: "Epic" } });
    assert.equal(badType.isError, true);
    const total = await client.callTool({ name: "lint_task", arguments: {
      title: "t", description: "d".repeat(6_500), criteria: "c".repeat(1_200), context: "x".repeat(400),
    } });
    assert.equal(total.isError, true);
    assert.match(text(total), /accepts at most 8,000/);
    const longMd = await client.callTool({ name: "lint_markdown", arguments: { markdown: "m".repeat(6_501) } });
    assert.equal(longMd.isError, true);
    assert.equal(requests.length, 0);
  } finally {
    await close();
  }
});

test("invalid ISSUELINT_API_URL is reported as a tool error, not a crash", async () => {
  const { client, close } = await connect({ ISSUELINT_API_KEY: KEY_OK, ISSUELINT_API_URL: "http://example.com" });
  try {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 2);
    const r = await client.callTool({ name: "lint_task", arguments: TASK });
    assert.equal(r.isError, true);
    assert.match(text(r), /ISSUELINT_API_URL must be an https:\/\/ URL/);
  } finally {
    await close();
  }
});
