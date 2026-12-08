import test from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/index.ts";
import { REVIEW_DIMENSIONS } from "../worker/review-v2.ts";
import { DECISION_ENDPOINT } from "../worker/decision.ts";

const token="private-preview-test-secret-123456789";
const task={title:"Add dark mode",description:"Add dark mode to the application.",type:"Feature",domain:"Software"};
const base={ASSETS:{async fetch(){assert.fail("MCP must not fall through to static assets");}},
  ANALYZE_ENABLED:"true",PREVIEW_TOKEN:token,GEMINI_API_KEY:"fake-gemini-key"};
const headers={Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json, text/event-stream","MCP-Protocol-Version":"2025-03-26"};
const rpc=(method,params={},id=1)=>({jsonrpc:"2.0",id,method,params});
const send=(body,env={},extra={},path="/mcp")=>worker.fetch(new Request("https://issuelint.example"+path,{
  method:"POST",headers:{...headers,...extra},body:typeof body==="string"?body:JSON.stringify(body)
}),{...base,...env});
async function result(response){
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-type"),/application\/json/);
  assert.equal(response.headers.get("cache-control"),"no-store");
  const out=await response.json();
  assert.equal(out.jsonrpc,"2.0");
  assert.equal(out.error,undefined,JSON.stringify(out.error));
  return out.result;
}
function answers(clean=false){
  return {answers:Object.fromEntries(REVIEW_DIMENSIONS.map(d=>{
    const gap=!clean&&d==="behavior";
    const uncertain=!clean&&d==="references";
    return [d,{choice:gap?"not_ok":"ok",confidence:gap?.91:uncertain?.65:.9,
      probabilities:gap?{ok:.06,not_ok:.91,not_applicable:.03}:uncertain?{ok:.65,not_ok:.25,not_applicable:.1}:{ok:.9,not_ok:.08,not_applicable:.02}}];
  }))};
}
test("remote MCP authenticates every request and does not expose secrets or accept query credentials",async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async()=>assert.fail("unauthorized requests cannot call models");
  try{
    for(const [extra,status] of [[{Authorization:""},401],[{Authorization:"Bearer wrong"},401],[{Origin:"https://evil.example"},403]]){
      const res=await send(rpc("tools/list"),{},extra);
      assert.equal(res.status,status);
      assert.ok(!(await res.text()).includes(token));
    }
    assert.equal((await send(rpc("tools/list"),{PREVIEW_TOKEN:undefined})).status,503);
    assert.equal((await send(rpc("tools/list"),{},{Authorization:""},"/mcp?token="+token)).status,401);
    assert.equal((await send("x".repeat(65_537))).status,413);
    assert.equal((await send([rpc("tools/list"),rpc("tools/list")])).status,400);
    assert.equal((await send("{")).status,400);
  }finally{globalThis.fetch=original;}
});
test("stateless MCP initializes, lists both tools and prompt, and accepts initialized notification",async()=>{
  const init=await result(await send(rpc("initialize",{protocolVersion:"2025-03-26",capabilities:{},clientInfo:{name:"test",version:"1"}})));
  assert.equal(init.serverInfo.name,"issuelint-mcp");
  assert.ok(init.capabilities.tools);
  const notice=await send({jsonrpc:"2.0",method:"notifications/initialized"});
  assert.equal(notice.status,202);
  const listed=await result(await send(rpc("tools/list")));
  assert.deepEqual(listed.tools.map(t=>t.name).sort(),["lint_markdown","lint_task"]);
  assert.deepEqual(listed.tools.find(t=>t.name==="lint_task").inputSchema.properties.mode.enum,["quick","detailed"]);
  const prompts=await result(await send(rpc("prompts/list")));
  assert.equal(prompts.prompts[0].name,"preflight_check");
  const get=await result(await send(rpc("prompts/get",{name:"preflight_check"})));
  assert.match(get.messages[0].content.text,/NEEDS REVIEW is uncertainty/);
  assert.equal((await worker.fetch(new Request("https://issuelint.example/mcp",{headers}),base)).status,405);
});
test("remote quick and detailed use one Gemini call each, preserve decisions and partial explanations",async()=>{
  const original=globalThis.fetch;let geminiCalls=0,explanationCalls=0,clean=false;
  globalThis.fetch=async(url,init)=>{
    assert.equal(url,DECISION_ENDPOINT);
    assert.equal(init.headers["x-goog-api-key"],base.GEMINI_API_KEY);
    const input=JSON.parse(JSON.parse(init.body).input);
    assert.equal(input.task.title,task.title);
    assert.equal(input.task.source_url,undefined);
    assert.equal(input.task.mode,undefined);
    geminiCalls++;
    return Response.json(answers(clean));
  };
  const env={AI:{async run(_model,request){
    explanationCalls++;
    const data=JSON.parse(request.messages[1].content);
    assert.equal(data.screening.length,11);
    assert.deepEqual(data.issues.map(g=>g.dimension),["behavior","references"]);
    assert.equal(data.screening.find(g=>g.dimension==="behavior").assessment,"NOT OK");
    assert.equal(data.screening.find(g=>g.dimension==="references").status,"NEEDS REVIEW");
    return {response:{behavior:{reason:"Activation rule is missing.",evidence:"Add dark mode",question:"",fix:"",priority:"none",grounding:"supported"}}};
  }}};
  try{
    const quick=await result(await send(rpc("tools/call",{name:"lint_task",arguments:{...task,mode:"quick"}}),env));
    assert.equal(quick.structuredContent.checked,11);
    assert.equal(quick.structuredContent.explanation.status,"not_requested");
    assert.equal(geminiCalls,1);assert.equal(explanationCalls,0);
    const detail=await result(await send(rpc("tools/call",{name:"lint_markdown",arguments:{markdown:task.description,page_title:task.title,source_url:"https://example.com/ticket"}}),env));
    const s=detail.structuredContent;
    assert.equal(s.explanation.status,"partial");
    assert.deepEqual(s.explanation.unavailable,["references"]);
    assert.equal(s.gates.find(g=>g.dimension==="behavior").decision,"NOT OK");
    assert.equal(s.gates.find(g=>g.dimension==="behavior").explanation.fix,"");
    assert.equal(s.gates.find(g=>g.dimension==="references").status,"NEEDS REVIEW");
    assert.equal(s.gates.find(g=>g.dimension==="references").decision,"OK");
    assert.equal(s.sourceUrl,"https://example.com/ticket");
    assert.equal(geminiCalls,2);assert.equal(explanationCalls,1);
    clean=true;
    const good=await result(await send(rpc("tools/call",{name:"lint_task",arguments:task}),env));
    assert.equal(good.structuredContent.explanation.status,"not_needed");
    assert.equal(geminiCalls,3);assert.equal(explanationCalls,1);
    clean=false;
    const noAI=await result(await send(rpc("tools/call",{name:"lint_task",arguments:task}),{AI:{async run(){throw Error("test unavailable");}}}));
    assert.equal(noAI.structuredContent.checked,11);
    assert.equal(noAI.structuredContent.explanation.status,"unavailable");
    assert.equal(geminiCalls,4);
    const disabled=await result(await send(rpc("tools/call",{name:"lint_task",arguments:task}),{ANALYZE_ENABLED:"false"}));
    assert.equal(disabled.isError,true);
    assert.match(disabled.content[0].text,/has NOT been checked/);
    assert.equal(geminiCalls,4);
  }finally{globalThis.fetch=original;}
});

test("remote MCP retains unverified explanations without promoting their priority or changing Gemini decisions",async()=>{
  const original=globalThis.fetch;let geminiCalls=0,explanationCalls=0;
  globalThis.fetch=async(url)=>{
    assert.equal(url,DECISION_ENDPOINT);
    geminiCalls++;
    return Response.json(answers());
  };
  const env={AI:{async run(){
    explanationCalls++;
    return {response:{
      behavior:{reason:"Activation rule needs clarification.",evidence:"invented source quote",question:"How should activation work?",fix:"Activation: [confirmed rule].",priority:"high",grounding:"supported"},
      references:{reason:"The task does not establish an external reference requirement.",evidence:"",question:"",fix:"",priority:"none",grounding:"limited"}
    }};
  }}};
  try{
    const detail=await result(await send(rpc("tools/call",{name:"lint_task",arguments:task}),env));
    const s=detail.structuredContent;
    assert.equal(s.checked,11);
    assert.equal(s.explanation.status,"complete");
    assert.deepEqual(s.explanation.unavailable,[]);
    const behavior=s.gates.find(g=>g.dimension==="behavior");
    assert.equal(behavior.decision,"NOT OK");
    assert.equal(behavior.status,"NOT OK");
    assert.match(behavior.explanation.reason,/^⚠ \[Source evidence not verified\]/);
    assert.equal(behavior.explanation.evidence,"");
    assert.equal(behavior.explanation.priority,"none");
    const references=s.gates.find(g=>g.dimension==="references");
    assert.equal(references.decision,"OK");
    assert.equal(references.status,"NEEDS REVIEW");
    assert.equal(references.explanation.priority,"none");
    const markdown=detail.content[0].text;
    assert.match(markdown,/Source evidence not verified/);
    assert.match(markdown,/do not present them as confirmed defects/);
    assert.doesNotMatch(markdown,/invented source quote/);
    assert.equal(geminiCalls,1);assert.equal(explanationCalls,1);
  }finally{globalThis.fetch=original;}
});
