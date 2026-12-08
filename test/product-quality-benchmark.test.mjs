import test from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';
import { loadProductionFixtures } from '../scripts/production-benchmark-fixtures.mjs';
import { displayStatus, scoreDisplay, summarizeProduct, productMarkdown } from '../scripts/product-quality-metrics.mjs';
const gates=(marks={},conf={})=>REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:marks[dimension]??'ok',confidence:conf[dimension]??.95}));

test('116 unchanged tasks; all original labeled gates retained and genuine review-only controls annotated',async()=>{
 const {fixtures,display,expectedDisplayChecks}=await loadProductionFixtures();
 assert.equal(fixtures.length,116);
 assert.equal(fixtures.reduce((n,c)=>n+Object.keys(c.expected).length,0),355);
 assert.equal(expectedDisplayChecks,360);
 const values=Object.values(display.cases).flatMap(c=>Object.values(c.expectedDisplay));
 assert.equal(values.filter(v=>v==='needs_review').length,5);
 assert.equal(values.filter(v=>v==='not_ok').length,54);
 assert.equal(values.filter(v=>Array.isArray(v)&&v.includes('needs_review')).length,32);
 assert.deepEqual(display.cases['regression-26-apollo-outreach'].expectedDisplay.completion,['not_ok','needs_review']);
 assert.equal(display.cases['regression-13-gap'].expectedDisplay.contradictions,'not_ok');
 assert.equal(display.cases['full-software-clean-02'].expectedDisplay.references,'not_applicable');
 assert.ok(fixtures.every(c=>!('expectedDisplay' in c.task)));
});
test('display semantics mirror production exactly at confidence boundary for all three model labels',()=>{
 for(const assessment of ['ok','not_ok','not_applicable']){
  assert.equal(displayStatus({assessment,confidence:.699999}),'needs_review');
  assert.equal(displayStatus({assessment,confidence:.70}),assessment);
  assert.equal(displayStatus({assessment,confidence:1}),assessment);
  assert.throws(()=>displayStatus({assessment}));
  assert.throws(()=>displayStatus({assessment,confidence:NaN}));
  assert.throws(()=>displayStatus({assessment,confidence:1.1}));
 }
});
test('four-state strict and alternative expectations; do not turn all yellow flags into passes',()=>{
 const expectation={scope:['not_ok','needs_review'],completion:'not_ok',references:'needs_review',actionability:'ok',dependencies:'not_applicable',behavior:'not_ok',outcome:'ok',clarity:'needs_review'};
 const marks=gates({dependencies:'ok',behavior:'ok',clarity:'not_ok',outcome:'not_ok'},
   {scope:.681,completion:.69,references:.6,actionability:.69,behavior:.9});
 const rows=scoreDisplay(expectation,marks);
 const by=Object.fromEntries(rows.map(r=>[r.dimension,r]));
 assert.equal(rows.length,8);
 assert.equal(by.scope.passed,true);
 assert.equal(by.references.passed,true);
 assert.equal(by.completion.reason,'wrong_alert_type');
 assert.equal(by.actionability.reason,'unnecessary_alert');
 assert.equal(by.dependencies.reason,'wrong_status');
 assert.equal(by.behavior.reason,'missed_issue');
 assert.equal(by.outcome.reason,'unnecessary_alert');
 assert.equal(by.clarity.reason,'wrong_alert_type');
 const result=summarizeProduct([{id:'case',gates:marks,latencyMs:250}],{cases:{case:{expectedDisplay:expectation}}},8);
 assert.equal(result.effectiveness,.25);
 assert.equal(result.missedIssues,1);
 assert.equal(result.unnecessaryAlerts,2);
 assert.equal(result.wrongAlertType,2);
 assert.equal(result.wrongStatus,1);
 assert.equal(result.failed,6);
 assert.equal(result.caseCount,1);
 assert.equal(result.casesPassed,0);
 assert.equal(Object.values(result.displayCounts).reduce((a,b)=>a+b,0),11);
 assert.match(productMarkdown({status:'complete',fixtureCount:1,decisionRuns:[{}],productSummary:result}),/Effectiveness: \*\*25\.00%/);
});
test('empty and partial evaluation never pretends missing results passed',()=>{
 const p=summarizeProduct([],{cases:{}},360);
 assert.equal(p.effectiveness,null);
 assert.equal(p.checks,0);
 assert.equal(p.expectedChecks,360);
 assert.equal(p.caseCount,0);
 assert.throws(()=>summarizeProduct([{id:'unknown',gates:gates()}],{cases:{}},1));
 const x={id:'a',gates:gates()};
 assert.throws(()=>summarizeProduct([x,x],{cases:{a:{expectedDisplay:{scope:'ok'}}}},1),/Duplicate/);
});
