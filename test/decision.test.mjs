import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../worker/index.ts";
import { REVIEW_DIMENSIONS } from "../worker/review-v2.ts";
import {
  callGeminiDecisions, buildDecisionPayload, parseDecisionResponse,
  DecisionError, DECISION_MODEL, DECISION_ENDPOINT, DECISION_RUBRICS,
} from "../worker/decision.ts";

const token="private-preview-test-secret-123456789";
const task={
  title:"Add dark mode",
  description:"Users want dark mode on web and mobile. Follow the design from Figma and ship it in the next sprint.",
  type:"Feature",domain:"Software",criteria:"",context:"",scope:"",
  references:"",
};
const sampleResponse=()=>({
  answers:Object.fromEntries(REVIEW_DIMENSIONS.map(dim=>[
    dim,{choice:dim==="scope"||dim==="references"?"not_ok":"ok",
      confidence:dim==="scope"||dim==="references"?0.87:0.9,
      probabilities:dim==="scope"||dim==="references"?
        {ok:0.08,not_ok:0.87,not_applicable:0.05}:
        {ok:0.9,not_ok:0.08,not_applicable:0.02}}
  ]))
});

test("buildDecisionPayload sends all eleven independent choice questions in one input",()=>{
  const payload=buildDecisionPayload(task);
  assert.equal(payload.model,DECISION_MODEL);
  assert.equal(typeof payload.input,"string");
  assert.match(payload.input,/Figma/);
  assert.deepEqual(Object.keys(payload.questions),[...REVIEW_DIMENSIONS]);
  assert.equal(Object.keys(payload.questions).length,11);
  assert.deepEqual(Object.values(payload.questions).map(q=>q.instructions.split('\n')[0]),["Are any requirements contradictory?","Can the assignee start the work?","Is it clear what is included and excluded?","Is this a single, cohesive unit of work?","Is it clear how the requested change should behave?","Is it clear how to determine whether the work is done?","Is the intended result clear?","Are all required references identifiable?","Are there unresolved dependencies?","Is the task unambiguous?","Is there an explicit feasibility problem?"]);
  for(const q of Object.values(payload.questions)){
    assert.equal(q.type,"choice");
    assert.match(q.instructions,/Match the criteria, not yes\/no polarity/);
    assert.deepEqual(Object.keys(q.criteria),["ok","not_ok","not_applicable"]);
  }
  assert.match(payload.questions.contradictions.criteria.not_ok,/conflict/);
  assert.match(payload.questions.dependencies.criteria.not_ok,/unresolved/);
  assert.match(payload.questions.feasibility.criteria.not_ok,/obstacle/);
  assert.match(payload.questions.behavior.criteria.not_ok,/observable behaviors/);
});

// These are offline prompt-contract assertions, not a claim that Gemini obeys the criteria.
test("Gemini criteria distinguish independent gate defects without changing shared explanation/audit rubrics",()=>{
  const {questions}=buildDecisionPayload(task);
  for(const dimension of REVIEW_DIMENSIONS){
    const {instructions,criteria}=questions[dimension];
    assert.match(instructions,/not the overall quality of the task/);
    assert.match(instructions,/independently meets each gate's NOT OK criterion/);
    assert.ok(criteria.ok.startsWith(DECISION_RUBRICS[dimension].clear+" "));
    assert.ok(criteria.not_ok.startsWith(DECISION_RUBRICS[dimension].gap+" "));
    assert.equal(criteria.not_applicable,DECISION_RUBRICS[dimension].not_applicable);
  }
  assert.match(questions.actionability.criteria.ok,/first step.*verification, preparation or approval request/);
  assert.match(questions.actionability.criteria.not_ok,/Distinguish starting the work from completing/);
  assert.match(questions.granularity.criteria.ok,/one work unit even when vague, contradictory, blocked or infeasible/);
  assert.match(questions.completion.criteria.not_ok,/definition of done that permits skipping mandatory work is insufficient/);
  assert.match(questions.outcome.criteria.ok,/identifiable even when the plan is incomplete, contradictory or impossible/);
  assert.match(questions.clarity.criteria.not_ok,/wording itself supports materially different reasonable interpretations/);
  assert.match(questions.feasibility.criteria.ok,/absent budget, resources or technical details alone do not establish impossibility/);
  assert.match(questions.references.criteria.not_ok,/uncertain access alone is not an identification defect/);
  assert.match(questions.dependencies.criteria.ok,/need not already be completed/);
  assert.equal(DECISION_RUBRICS.actionability.clear,"A meaningful first step is possible.");
  assert.equal(DECISION_RUBRICS.completion.gap,"Different materially incomplete outcomes could be accepted as done. A deadline alone is not an acceptance condition.");
});

test("Gemini rubrics remain domain independent and never include fixture expectations",()=>{
  const sales={title:"Review renewal requests",description:"Confirm the account list, then send the agreed notice.",type:"Request",domain:"Sales",criteria:"",context:""};
  const payload=buildDecisionPayload(sales);
  assert.deepEqual(payload.questions,buildDecisionPayload(task).questions);
  assert.deepEqual(JSON.parse(payload.input).task,sales);
  assert.ok(!payload.input.includes('"expected"'));
  assert.ok(!JSON.stringify(payload.questions).includes(sales.title));
});

test("Gemini API request uses server secret header and one POST, not eleven calls",async()=>{
  const calls=[];
  const output=await callGeminiDecisions(task,"server-private-api-key",async(url,init)=>{
    calls.push({url,init});
    return new Response(JSON.stringify(sampleResponse()),{status:200});
  });
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,DECISION_ENDPOINT);
  assert.equal(calls[0].init.method,"POST");
  assert.equal(calls[0].init.headers["x-goog-api-key"],"server-private-api-key");
  assert.equal(calls[0].init.headers.Authorization,undefined);
  assert.equal(JSON.parse(calls[0].init.body).model,"gemini-decision-1");
  assert.equal(Object.keys(JSON.parse(calls[0].init.body).questions).length,11);
  assert.equal(output.checked,11);
  assert.equal(output.gates.length,11);
  assert.equal(output.gates.find(g=>g.dimension==="scope").assessment,"gap");
  assert.equal(output.gates.find(g=>g.dimension==="references").confidence,.87);
  assert.equal(output.gates.find(g=>g.dimension==="clarity").probabilities.clear,.9);
});

test("Decision API rejects incomplete or malformed answers rather than inventing scores",()=>{
  const missing=sampleResponse();
  delete missing.answers.scope;
  assert.throws(()=>parseDecisionResponse(missing),e=>e instanceof DecisionError&&e.code==="invalid_response");
  const malformed=sampleResponse();
  malformed.answers.scope.probabilities={ok:.2,not_ok:.4,not_applicable:.1};
  assert.throws(()=>parseDecisionResponse(malformed),e=>e instanceof DecisionError&&e.code==="invalid_response");
  const outside=sampleResponse();
  outside.answers.references.confidence=1.8;
  assert.throws(()=>parseDecisionResponse(outside),e=>e instanceof DecisionError&&e.code==="invalid_response");
  const invented=sampleResponse();
  invented.answers.fake=invented.answers.scope;
  assert.throws(()=>parseDecisionResponse(invented),e=>e instanceof DecisionError&&e.code==="invalid_response");
});

test("upstream HTTP failures and oversized responses use safe stable error codes",async()=>{
  await assert.rejects(
    callGeminiDecisions(task,"api-private",async()=>new Response("key=should-never-leak",{status:429})),
    e=>e instanceof DecisionError&&e.code==="provider_http"&&e.providerStatus===429&&
      !e.message.includes("should-never-leak")
  );
  await assert.rejects(
    callGeminiDecisions(task,"api-private",async()=>new Response("x".repeat(128 * 1024 + 1),{status:200})),
    e=>e instanceof DecisionError&&e.code==="response_too_large"
  );
  await assert.rejects(
    callGeminiDecisions(task,"api-private",async()=>{throw new Error("API KEY EXPOSED")}),
    e=>e instanceof DecisionError&&e.code==="network"&&!e.message.includes("API KEY")
  );
  await assert.rejects(callGeminiDecisions(task,undefined),
    e=>e instanceof DecisionError&&e.code==="config");
});

function request(body=task,extraHeaders={}){
  return new Request("https://issuelint.example/api/analyze-v2",{
    method:"POST",
    headers:{"Content-Type":"application/json",
      Authorization:"Bearer "+token,"X-Request-ID":"decision-test-001",...extraHeaders},
    body:typeof body==="string"?body:JSON.stringify(body),
  });
}
function env(overrides={}){
  return {
    AI:{async run(){throw Error("V2 should not invoke GPT-OSS")}},
    ASSETS:{async fetch(){return new Response("asset")}},
    ANALYZE_ENABLED:"true",PREVIEW_TOKEN:token,
    GEMINI_API_KEY:"fake-key-for-test",...overrides,
  };
}
test("Worker health reports Gemini key presence but never discloses value",async()=>{
  for(const [key,configured] of [[undefined,false],["fake-key-for-test",true]]) {
    const res=await worker.fetch(new Request("https://issuelint.example/api/health"),env({GEMINI_API_KEY:key}));
    const b=await res.json();
    assert.equal(b.decisionConfigured,configured);
    assert.ok(!JSON.stringify(b).includes("fake-key-for-test"));
  }
});

test("V2 fails closed on missing preview code, missing Gemini key and malformed input",async()=>{
  const noAuth=await worker.fetch(request(task,{Authorization:""}),env());
  assert.equal(noAuth.status,401);
  assert.equal((await noAuth.json()).error,"PREVIEW_AUTH_REQUIRED");
  const noKey=await worker.fetch(request(),env({GEMINI_API_KEY:undefined}));
  assert.equal(noKey.status,503);
  assert.equal((await noKey.json()).error,"DECISION_NOT_CONFIGURED");
  const off=await worker.fetch(request(),env({ANALYZE_ENABLED:"false"}));
  assert.equal(off.status,503);
  assert.equal((await off.json()).error,"AI_DISABLED");
  const invalid=await worker.fetch(request({...task,description:""}),env());
  assert.equal(invalid.status,422);
  assert.equal((await invalid.json()).error,"INVALID_TASK");
  const wrongContent=await worker.fetch(request(task,{"Content-Type":"text/plain"}),env());
  assert.equal(wrongContent.status,415);
});

test("V2 logs eleven decisions safely and returns only validated scorecard",async()=>{
  const priorFetch=globalThis.fetch;
  const priorInfo=console.info;
  const priorWarn=console.warn;
  const events=[];
  let sent;
  globalThis.fetch=async(_url,init)=>{
    sent=init;
    return new Response(JSON.stringify(sampleResponse()),{status:200});
  };
  console.info=(...a)=>events.push(a);
  console.warn=(...a)=>events.push(a);
  try {
    const res=await worker.fetch(request(),env());
    assert.equal(res.status,200);
    assert.equal(res.headers.get("X-Request-ID"),"decision-test-001");
    const b=await res.json();
    assert.equal(b.mode,"decision");
    assert.equal(b.analyzed,true);
    assert.equal(b.decision.checked,11);
    assert.equal(b.decision.gates.length,11);
    assert.equal(Object.keys(JSON.parse(sent.body).questions).length,11);
    const flat=JSON.stringify(events);
    assert.match(flat,/issuelint.decision_started/);
    assert.match(flat,/issuelint.decision_gate/);
    assert.match(flat,/issuelint.decision_result/);
    assert.doesNotMatch(flat,/fake-key-for-test|private-preview-test-secret|Figma|Users want/);
    assert.equal(events.filter(x=>x[0]==="issuelint.decision_gate").length,11);
  }finally {globalThis.fetch=priorFetch;console.info=priorInfo;console.warn=priorWarn;}
});
