#!/usr/bin/env node
// Offline evaluation runner; never changes production decisions or prompts.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { sensitivityCases } from '../eval/decision-sensitivity.mjs';
import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';
import { assertGates, scoreDecision, summarizeDecisions, scoreExplanation, latency,
  compareDecisions, compareFixtureErrors, releaseChecks } from './decision-quality-metrics.mjs';

const opts=process.argv.slice(2);
const option=(key,fallback)=>{const i=opts.indexOf(key);return i<0?fallback:opts[i+1];};
const mode=option('--mode','gemini');
const suite=option('--suite','all');
const repeat=Number(option('--repeat','3'));
const root=resolve(option('--engine-root','.'));
const out=option('--out','');
const beforePath=option('--baseline','');
const only=option('--case','');
const label=option('--label','candidate');
const enforce=opts.includes('--enforce');
if (!['gemini','explanation','both'].includes(mode)||!['all','development','regression'].includes(suite)||
    !Number.isInteger(repeat)||repeat<1||repeat>3) throw Error('Invalid mode, suite or repeat');
const readJson=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
const gold=await readJson('../eval/golden.json');
const reviewedGold=await readJson('../eval/decision-golden-labels.json');
if (Object.keys(reviewedGold.cases).length!==gold.cases.length || gold.cases.some(c=>!reviewedGold.cases[c.id]?.expected)) throw Error('Incomplete reviewed golden labels');
const regression=await readJson('../eval/decision-regression.json');
const development=[
  ...sensitivityCases,
  ...gold.cases.map(c=>({id:'gold-'+c.id,task:c.task,expected:reviewedGold.cases[c.id].expected})),
];
const fixtures=(suite==='development'?development:suite==='regression'?regression.cases:[...development,...regression.cases])
  .filter(c=>!only||c.id===only);
if(!fixtures.length && mode!=='explanation') throw Error('No matching fixture');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const engine=async path=>import(pathToFileURL(resolve(root,path)).href);
const report={version:2,label,mode,suite,repeat,fixtureHash:hash(fixtures),decisionRuns:[],explanationRuns:[],errors:[]};
const geminiKey=process.env.GEMINI_API_KEY;
const cfToken=process.env.CLOUDFLARE_API_TOKEN;
const account=process.env.CLOUDFLARE_ACCOUNT_ID;
if ((mode==='gemini'||mode==='both')&&!geminiKey) throw Error('Missing GEMINI_API_KEY');
if ((mode==='explanation'||mode==='both')&&(!cfToken||!account)) throw Error('Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID');
function failure(stage,id,run,error) {
  // Do not print raw upstream response or credentials.
  const code=typeof error?.code==='string'&&/^[a-z_]{1,40}$/.test(error.code)?error.code:'failed';
  report.errors.push({stage,id,run,code});
  console.error(stage+' '+id+' run '+run+': '+code);
}
if(mode==='gemini'||mode==='both'){
  const {callGeminiDecisions,buildDecisionPayload}=await engine('worker/decision.ts');
  report.decisionPromptHash=hash(fixtures.map(c=>buildDecisionPayload(c.task)));
  for(const c of fixtures) for(let run=1;run<=repeat;run++){
    try{
      const started=Date.now();
      const result=await callGeminiDecisions(c.task,geminiKey,
        (url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(45000)}));
      const gates=assertGates(result.gates).map(({dimension,assessment,confidence,probabilities})=>({dimension,assessment,confidence,probabilities}));
      if(gates.some(g=>!Number.isFinite(g.confidence)))throw Error('missing confidence');
      report.decisionRuns.push({id:c.id,run,gates,scored:scoreDecision(c,gates),latencyMs:Date.now()-started});
    }catch(error){failure('gemini',c.id,run,error);}
  }
  report.decisionSummary=summarizeDecisions(report.decisionRuns);
  report.releaseChecks=releaseChecks(report.decisionSummary);
  report.expectedDecisionRuns=fixtures.length*repeat;
}
if(mode==='explanation'||mode==='both'){
  const {explainDecisions}=await engine('worker/decision-explanation.ts');
  const controls=await readJson('../eval/explanation-controls.json');
  const selected=controls.cases.filter(c=>!only||c.id===only);
  if(!selected.length)throw Error('No matching explanation fixture');
  report.explanationFixtureHash=hash(selected);
  report.expectedExplanationRuns=selected.length*repeat;
  for(const c of selected) for(let run=1;run<=repeat;run++){
    // Fixed fixture assessments isolate GPT-OSS quality from Gemini mistakes.
    const gates=assertGates(REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:c.assessments[dimension],confidence:c.confidences?.[dimension]??.95})));
    try{
      let requestHash, usage=null, modelCalls=0;
      const ai={async run(model,body){
        modelCalls++;
        requestHash=hash({model,body});
        const res=await fetch('https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(account)+'/ai/run/'+model,{
          method:'POST',headers:{authorization:'Bearer '+cfToken,'content-type':'application/json'},
          body:JSON.stringify(body),signal:AbortSignal.timeout(180000)});
        if(!res.ok)throw Error('provider HTTP failure');
        const data=await res.json();
        if(data.success===false||!data.result)throw Error('provider failure');
        const u=data.result.usage;
        if(u)usage={promptTokens:u.prompt_tokens??null,completionTokens:u.completion_tokens??null,neurons:u.neurons??null};
        return data.result;
      }};
      const started=Date.now();
      const output=await explainDecisions(c.task,gates,ai,undefined,undefined,120_000,gates.map(g=>g.confidence));
      const score=scoreExplanation(c.task,gates,output,modelCalls);
      report.explanationRuns.push({id:c.id,run,gates,modelCalls,requestHash:requestHash??null,latencyMs:Date.now()-started,usage,score,output});
    }catch(error){failure('explanation',c.id,run,error);}
  }
  const rows=report.explanationRuns;
  report.explanationSummary={valid:rows.filter(r=>r.score.valid).length,returned:rows.length,
    expected:report.expectedExplanationRuns,latency:latency(rows.map(r=>r.latencyMs)),
    fabricatedEvidence:rows.reduce((n,r)=>n+r.score.errors.filter(e=>e.endsWith('fabricated evidence')).length,0),
    missingFixes:rows.reduce((n,r)=>n+(r.score.qualityWarnings??[]).filter(e=>e.endsWith('missing fix')).length,0),
    missingQuestions:rows.reduce((n,r)=>n+(r.score.qualityWarnings??[]).filter(e=>e.endsWith('missing question')).length,0),
    unprioritizedGaps:rows.reduce((n,r)=>n+(r.score.qualityWarnings??[]).filter(e=>e.endsWith('priority none')).length,0),
    clippedEvidence:rows.reduce((n,r)=>n+r.score.errors.filter(e=>e.endsWith('clipped evidence')).length,0),
    selectedGates:rows.reduce((n,r)=>n+r.score.selected,0),
    reviewGates:rows.reduce((n,r)=>n+r.score.review,0),
    modelCalls:rows.reduce((n,r)=>n+r.modelCalls,0),
    noCallCases:rows.filter(r=>r.modelCalls===0).length,
    humanQuality:null};
  report.explanationReviewHash=hash(rows.map(({id,run,output})=>({id,run,output})));

}
if(beforePath){
  const baseline=JSON.parse(await readFile(beforePath,'utf8'));
  if(report.decisionSummary){
    if(baseline.version!==report.version||baseline.fixtureHash!==report.fixtureHash||baseline.repeat!==repeat||
       baseline.decisionRuns.length!==report.expectedDecisionRuns||
       report.decisionRuns.length!==report.expectedDecisionRuns)
      throw Error('Baseline and candidate must have identical complete decision samples');
    report.comparison=compareDecisions(baseline.decisionSummary,report.decisionSummary);
    report.comparison.fixtureRegressions=compareFixtureErrors(baseline.decisionRuns,report.decisionRuns);
  }
  if(report.explanationSummary){
    if(baseline.version!==report.version||baseline.explanationFixtureHash!==report.explanationFixtureHash||baseline.repeat!==repeat||
       baseline.expectedExplanationRuns!==report.expectedExplanationRuns)throw Error('Explanation samples differ');
    report.explanationComparison={baseline:baseline.explanationSummary,candidate:report.explanationSummary};
  }
}
const summary={label,fixtureCount:fixtures.length,decisionSummary:report.decisionSummary,
  explanationSummary:report.explanationSummary,releaseChecks:report.releaseChecks,comparison:report.comparison,
  explanationComparison:report.explanationComparison,errors:report.errors};
console.log(JSON.stringify(summary,null,2));
if(out)await writeFile(out,JSON.stringify(report,null,2)+'\n',{mode:0o600});
if(report.errors.length||report.explanationRuns.some(r=>!r.score.valid))process.exitCode=1;
if(enforce&&(!beforePath||
    (report.releaseChecks&&Object.values(report.releaseChecks).some(x=>!x.passed))||
    (report.comparison&&(report.comparison.perGateRegressions.length||report.comparison.fixtureRegressions.length))||
    (report.explanationSummary&&report.explanationSummary.valid!==report.expectedExplanationRuns)))process.exitCode=1;
