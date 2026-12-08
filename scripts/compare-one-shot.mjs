import {readFile,writeFile} from 'node:fs/promises';
import {compareDecisions,compareFixtureErrors} from './decision-quality-metrics.mjs';
const dir=process.argv[2]??'p03-results';
const read=async name=>{try{return JSON.parse(await readFile(dir+'/'+name+'.json','utf8'));}catch{return null;}};
const result={version:1,repeat:1,baselineCommit:'9e900f3f22b53ef97a21a36cfb4667cb0646ab1e',candidateCommit:'2ff59d4d4457221a050501ac912f562b8a030d08',decisionFixtures:116,explanationFixtures:10,decision:null,explanation:null,limitations:['One sample per fixture; repeat consistency is unmeasured.','Reference labels are candidate annotations, not independent ground truth.','Semantic explanation quality requires human review.']};
const a=await read('gemini-baseline'),b=await read('gemini-candidate');
if(a&&b){
  const complete=a.fixtureHash===b.fixtureHash&&a.repeat===1&&b.repeat===1&&a.expectedDecisionRuns===116&&b.expectedDecisionRuns===116&&a.decisionRuns.length===116&&b.decisionRuns.length===116;
  result.decision={complete,before:{returned:a.decisionRuns.length,expected:a.expectedDecisionRuns,summary:a.decisionSummary,errors:a.errors},after:{returned:b.decisionRuns.length,expected:b.expectedDecisionRuns,summary:b.decisionSummary,errors:b.errors},comparison:complete?{...compareDecisions(a.decisionSummary,b.decisionSummary),fixtureRegressions:compareFixtureErrors(a.decisionRuns,b.decisionRuns)}:null};
}
const x=await read('explanation-baseline'),y=await read('explanation-candidate');
function explain(r){
  const rows=r.explanationRuns;
  const selected=rows.reduce((n,v)=>n+v.score.selected,0);
  const reasons=rows.reduce((n,v)=>n+v.score.issues.length,0);
  const unverified=rows.reduce((n,v)=>n+v.score.issues.filter(i=>i.reason.startsWith('⚠ [Source evidence not verified] ')).length,0);
  return {returned:rows.length,expected:r.expectedExplanationRuns,summary:r.explanationSummary,selectedOnReturnedRuns:selected,returnedReasons:reasons,sourceUnverifiedReasons:unverified,reasonCoverageOnReturnedRuns:selected?reasons/selected:null,errors:r.errors};
}
if(x&&y)result.explanation={complete:x.explanationFixtureHash===y.explanationFixtureHash&&x.expectedExplanationRuns===10&&y.expectedExplanationRuns===10&&x.explanationRuns.length===10&&y.explanationRuns.length===10,before:explain(x),after:explain(y)};
result.executionStatus=await read('execution-status');
await writeFile(dir+'/comparison.json',JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({decision:result.decision?{complete:result.decision.complete,beforeRuns:result.decision.before.returned,afterRuns:result.decision.after.returned,changes:result.decision.comparison?.changes??null}:null,explanation:result.explanation?{complete:result.explanation.complete,before:result.explanation.before,after:result.explanation.after}:null,executionStatus:result.executionStatus},null,2));
