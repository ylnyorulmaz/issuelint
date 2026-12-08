import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { loadProductionFixtures } from './production-benchmark-fixtures.mjs';
import { summarizeProduct, productMarkdown } from './product-quality-metrics.mjs';
import { assertGates, scoreDecision, summarizeDecisions, toProviderGate } from './decision-quality-metrics.mjs';
const endpoint='https://issuelint.com/api/quick-scan';
const {fixtures,fixtureHash,display,displayLabelHash,expectedDisplayChecks}=await loadProductionFixtures();
const token=process.env.ISSUELINT_PREVIEW_TOKEN?.trim();
const report={endpoint,fixtureCount:fixtures.length,fixtureHash,displayLabelHash,evaluationSource:'live production Quick Scan',repeat:1,expectedCalls:116,attempted:0,decisionRuns:[],errors:[],status:'not_started'};
const out='production-quick-scan-results.json';
const save=async()=>writeFile(out,JSON.stringify(report,null,2)+'\n',{mode:0o600});
if(!token){report.status='blocked_missing_preview_token';await save();console.error('BLOCKED: repository preview credential is unavailable. No API calls made.');process.exit(1);}
if(/\s/.test(token)||token.length<24||token.length>256){report.status='blocked_invalid_token_shape';await save();console.error('BLOCKED: invalid preview credential shape. No API calls made.');process.exit(1);}
const taskKeys=['title','description','type','domain','criteria','context','scope','outcome','references'];
let stop=false;
for(const c of fixtures){
  const started=Date.now(),requestId=randomUUID();
  report.attempted++;
  try{
    const task=Object.fromEntries(taskKeys.filter(k=>typeof c.task[k]==='string').map(k=>[k,c.task[k]]));
    const res=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','X-Request-ID':requestId},body:JSON.stringify(task),redirect:'error',signal:AbortSignal.timeout(60000)});
    if(!res.ok){
      const data=await res.json().catch(()=>({}));
      const code=typeof data.error==='string'&&/^[A-Z0-9_]{1,60}$/.test(data.error)?data.error:'HTTP_'+res.status;
      report.errors.push({id:c.id,status:res.status,code,requestId});
      if([401,403,429,503].includes(res.status)||code==='DECISION_RATE_LIMIT')stop=true;
    }else{
      const data=await res.json();
      if(data.mode!=='quick_scan'||data.analyzed!==true||data.scan?.model!=='gemini-decision-1'||data.scan?.checked!==11)throw Error('invalid_scan');
      const gates=assertGates(data.scan.gates.map(g=>toProviderGate({dimension:g.dimension,assessment:g.assessment,confidence:g.confidence})));
      if(gates.some(g=>!Number.isFinite(g.confidence)))throw Error('missing_confidence');
      report.decisionRuns.push({id:c.id,run:1,gates,scored:scoreDecision(c,gates),latencyMs:Date.now()-started,requestId});
    }
  }catch(e){report.errors.push({id:c.id,code:['invalid_scan','missing_confidence'].includes(e?.message)?e.message:'request_or_contract_failure',requestId});}
  await save();
  console.log(JSON.stringify({fixture:c.id,attempted:report.attempted,success:report.decisionRuns.length,failed:report.errors.length}));
  if(stop||(!report.decisionRuns.length&&report.attempted>=3))break;
}
report.status=report.decisionRuns.length===fixtures.length?'complete':'incomplete';
report.decisionSummary=summarizeDecisions(report.decisionRuns);
report.unattempted=fixtures.length-report.attempted;
report.productSummary=summarizeProduct(report.decisionRuns,display,expectedDisplayChecks);
await save();
await writeFile('production-quick-scan-report.md',productMarkdown(report));
const {cases,failures,...headline}=report.productSummary;
console.log('PRODUCTION_BENCHMARK_SUMMARY '+JSON.stringify({status:report.status,attempted:report.attempted,successful:report.decisionRuns.length,unattempted:report.unattempted,errors:report.errors,productSummary:headline,failures}));
if(report.status!=='complete')process.exitCode=1;
