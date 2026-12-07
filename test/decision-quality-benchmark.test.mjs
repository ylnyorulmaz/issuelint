import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';
import { sensitivityCases } from '../eval/decision-sensitivity.mjs';
import { assertGates, scoreDecision, summarizeDecisions, scoreExplanation, humanQualityScore,
  compareDecisions, compareFixtureErrors, releaseChecks, summarizeConfidence, toProviderGate, toInternalGate } from '../scripts/decision-quality-metrics.mjs';

const gates = (marks={},confidence={}) => REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:marks[dimension]??'ok',confidence:confidence[dimension]??.95}));
test('116 curated fixture IDs; every gate has positive and negative regression controls',async()=>{
  const load=async name=>JSON.parse(await readFile(new URL('../eval/'+name,import.meta.url),'utf8'));
  const regression=(await load('decision-regression.json')).cases;
  const golden=(await load('golden.json')).cases;
  assert.equal(sensitivityCases.length+regression.length+golden.length,116);
  const reviewed=(await load('decision-golden-labels.json')).cases;
  assert.equal(Object.keys(reviewed).length,golden.length);
  for(const c of golden){
    assert.ok(reviewed[c.id]?.note);
    assert.ok(Object.keys(reviewed[c.id].expected).length>0);
    assert.ok(Object.keys(reviewed[c.id].expected).every(d=>REVIEW_DIMENSIONS.includes(d)));
    scoreDecision({expected:reviewed[c.id].expected},gates());
  }
  const apollo=regression.find(c=>c.id==='regression-26-apollo-outreach');
  assert.equal(apollo.task.title,'Execute 80-lead Apollo cold email sequence for IssueLint Private Preview');
  assert.match(apollo.task.description,/All 80 leads enrolled, Email 1 delivered with <2% bounce rate/);
  assert.match(apollo.task.description,/https:\/\/www\.loom\.com\/share\/485e0b8343d04bcd8b6a7ef4f56f764d/);
  assert.equal(apollo.expected.scope,'ok');
  assert.equal(apollo.expected.outcome,'ok');
  assert.equal(apollo.expected.completion,'not_ok');
  assert.equal(apollo.expected.dependencies,undefined);
  const full=regression.filter(c=>c.id.startsWith('full-'));
  assert.equal(full.length,15);
  for(const domain of ['Software','Marketing','Sales','Operations','Other']){
    const rows=full.filter(c=>c.task.domain===domain);
    assert.equal(rows.filter(c=>c.review.category==='clean').length,2,domain);
    assert.equal(rows.filter(c=>c.review.category==='faulty').length,1,domain);
  }
  for(const c of full){
    assert.deepEqual(Object.keys(c.expected).sort(),[...REVIEW_DIMENSIONS].sort());
    assert.ok(Object.values(c.expected).every(v=>['ok','not_ok','not_applicable'].includes(v)));
    assert.equal(Object.values(c.expected).includes('not_ok'),c.review.category==='faulty');
    assert.equal(scoreDecision(c,gates()).length,11);
  }
  assert.equal(full.filter(c=>Object.values(c.expected).every(v=>v==='ok')).length,5);
  const ids=[...sensitivityCases.map(c=>c.id),...regression.map(c=>c.id),...golden.map(c=>'gold-'+c.id)];
  assert.equal(new Set(ids).size,116);
  for(const d of REVIEW_DIMENSIONS){
    assert.ok(regression.some(c=>c.expected[d]==='not_ok'),d);
    assert.ok(regression.some(c=>c.expected[d]==='ok'),d);
  }
  for(const c of [...sensitivityCases,...regression]){
    assert.ok(!('expected' in c.task));
    assert.ok(Object.keys(c.expected).every(k=>REVIEW_DIMENSIONS.includes(k)));
  }
  for(const c of (await load('explanation-controls.json')).cases)
    assertGates(REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:c.assessments[dimension]})));
});
test('partial labels do not turn unknown gates into negatives; N/A is distinct in exact accuracy',()=>{
  const scored=scoreDecision({expected:{scope:'not_ok',behavior:'ok',references:'not_applicable',completion:['ok','not_applicable']}},
    gates({scope:'not_ok',behavior:'not_ok',references:'ok',completion:'not_applicable',outcome:'not_ok'}));
  const s=summarizeDecisions([{id:'a',gates:gates(),scored,latencyMs:100}]);
  assert.equal(s.n,4);assert.equal(s.tp,1);assert.equal(s.fp,1);assert.equal(s.fn,0);assert.equal(s.tn,2);
  assert.equal(s.precision,.5);assert.equal(s.recall,1);assert.equal(s.f1,2/3);assert.equal(s.labelAccuracy,.5);
  assert.equal(s.consistency,null);
});
test('repeat agreement includes all eleven marks and all run pairs',()=>{
  const runs=[gates(),gates({scope:'not_ok'}),gates({scope:'not_ok'})].map(g=>({id:'a',gates:g,scored:[],latencyMs:1}));
  assert.ok(Math.abs(summarizeDecisions(runs).consistency-31/33)<1e-10);
  assert.equal(releaseChecks(summarizeDecisions(runs)).precision.passed,false);
});
test('baseline comparison surfaces per-gate new false negatives',()=>{
  const c={expected:{scope:'not_ok'}};
  const summary=g=>summarizeDecisions([{id:'a',gates:g,scored:scoreDecision(c,g),latencyMs:1}]);
  assert.deepEqual(compareDecisions(summary(gates({scope:'not_ok'})),summary(gates())).perGateRegressions,
    [{dimension:'scope',additionalFN:1,additionalFP:0}]);
});
test('explanation validation rejects fabricated evidence, extraneous rows and changed marks; omissions are quality warnings',()=>{
  const task={title:'Change label',description:'Rename Save to Apply.',type:'Request',domain:'Software'};
  const marks=gates({scope:'not_ok'});
  const output={explanations:{scope:'Specific reason'},details:{}};
  output.details.scope={evidence:'Rename Save to Apply.',question:'Which screen?',fix:'Screen: [name]',priority:'normal'};
  assert.equal(scoreExplanation(task,marks,output).valid,true);
  output.details.scope.evidence='Software';
  output.details.scope.fix='';
  output.details.behavior={evidence:'',question:'Which behavior?',fix:'',priority:'none'};
  output.details.scope.assessment='ok';
  const score=scoreExplanation(task,marks,output);
  assert.equal(score.valid,false);
  assert.ok(score.errors.includes('scope:fabricated evidence'));
  assert.ok(score.qualityWarnings.includes('scope:missing fix'));
  assert.ok(score.errors.includes('scope:unexpected fields'));
  assert.ok(score.errors.includes('behavior:unexpected explanation'));
});
test('semantic ratings are weighted and missing scores never count as a pass',()=>{
  const ratings={explanation:5,evidence:5,question:4,fix:4,priority:5,conciseness:5};
  assert.equal(humanQualityScore(ratings),92);
  assert.throws(()=>humanQualityScore({...ratings,fix:null}));
});

test('a fixed ticket cannot hide a newly broken ticket in aggregate metrics',()=>{
  const row=(id,actual)=>({id,scored:[{dimension:'scope',expected:'not_ok',actual}]});
  assert.deepEqual(compareFixtureErrors([row('a','ok'),row('b','not_ok')],
    [row('a','not_ok'),row('b','ok')]),[{id:'b',dimension:'scope',expected:'not_ok',beforeErrors:0,afterErrors:1,runs:1}]);
});

test('confidence diagnostics do not credit uncertainty as a correct raw decision',()=>{
  const rows=[{expected:'not_ok',actual:'ok',confidence:.51},{expected:'ok',actual:'ok',confidence:.7},{expected:'not_ok',actual:'not_ok',confidence:.9},{expected:'not_applicable',actual:'ok',confidence:.8},{expected:['ok','not_applicable'],actual:'ok',confidence:.6}];
  const s=summarizeConfidence(rows);
  assert.equal(s.reviewCount,2);assert.equal(s.errors,2);assert.equal(s.errorsCaught,1);
  assert.equal(s.errorCaptureRate,.5);assert.equal(s.missedGapCaptureRate,1);
  assert.equal(s.firmAccuracy,2/3);assert.equal(s.exactCalibration.n,4);
  assert.equal(summarizeConfidence([]).errorCaptureRate,null);
});
test('sparse explanations: all selected gates allow optional actions; raw gaps record omissions',()=>{
  const task={title:'Change label',description:'Rename Save to Apply.'};
  const marks=gates({references:'not_applicable',behavior:'not_ok'},{scope:.51,references:.69,behavior:.60,completion:.70});
  const output={explanations:{scope:'Scope may need confirmation.',references:'No artifact is required.',behavior:'Confirm behavior.'},details:{
    scope:{evidence:'',question:'',fix:'',priority:'none'},
    references:{evidence:'',question:'',fix:'',priority:'none'},
    behavior:{evidence:'Rename Save to Apply.',question:'Which behavior?',fix:'Behavior: [rule].',priority:'normal'}}};
  assert.equal(scoreExplanation(task,marks,output,1).valid,true);
  assert.equal(scoreExplanation(task,marks,output,0).valid,false);
  output.details.behavior.fix='';
  output.details.behavior.question='';
  output.details.behavior.priority='none';
  const incomplete=scoreExplanation(task,marks,output,1);
  assert.equal(incomplete.valid,true);
  assert.deepEqual(incomplete.qualityWarnings,['behavior:missing question','behavior:missing fix','behavior:priority none']);
  output.details.behavior.evidence='Rename Sa';
  assert.ok(scoreExplanation(task,marks,output,1).errors.includes('behavior:clipped evidence'));
  assert.equal(scoreExplanation(task,gates(),{explanations:{},details:{}},0).valid,true);
  assert.equal(scoreExplanation(task,gates(),{explanations:{},details:{}},1).valid,false);
  assert.equal(scoreExplanation(task,marks,{explanations:{},details:{},unavailable:['scope']},1).valid,false);
});

test('production boundary converts only known internal and provider labels',()=>{
  assert.deepEqual(toProviderGate({dimension:'scope',assessment:'gap',confidence:.6,probabilities:{clear:.3,gap:.6,not_applicable:.1}}),
    {dimension:'scope',assessment:'not_ok',confidence:.6,probabilities:{ok:.3,not_ok:.6,not_applicable:.1}});
  assert.deepEqual(toInternalGate({dimension:'scope',assessment:'not_ok',confidence:.6}),{dimension:'scope',assessment:'gap'});
  assert.throws(()=>toProviderGate({dimension:'scope',assessment:'not_ok'}));
  assert.throws(()=>toInternalGate({dimension:'scope',assessment:'gap'}));
  assert.throws(()=>scoreDecision({expected:{scope:'gap'}},gates()));
});
test('fully annotated clean controls distinguish exact 11/11, false issues and yellow reviews',()=>{
  const fixture={expected:Object.fromEntries(REVIEW_DIMENSIONS.map(d=>[d,d==='references'?'not_applicable':'ok']))};
  const sample=[gates({references:'not_applicable'}),gates({references:'ok'}),gates({references:'not_applicable',scope:'not_ok'}),gates({references:'not_applicable'},{scope:.60})];
  const runs=sample.map((g,i)=>({id:'clean',run:i+1,gates:g,scored:scoreDecision(fixture,g),latencyMs:1}));
  const result=summarizeDecisions(runs).fullTickets.clean;
  assert.equal(result.runs,4);
  assert.equal(result.allCorrect,2);
  assert.equal(result.noFalseIssues,3);
  assert.equal(result.noReviewOrIssue,2);
  assert.equal(result.exactTicketAccuracy,.5);
});
