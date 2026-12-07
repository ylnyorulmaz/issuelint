import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';
import { sensitivityCases } from '../eval/decision-sensitivity.mjs';
import { assertGates, scoreDecision, summarizeDecisions, scoreExplanation, humanQualityScore,
  compareDecisions, compareFixtureErrors, releaseChecks } from '../scripts/decision-quality-metrics.mjs';

const gates = (marks={}) => REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:marks[dimension]??'clear'}));
test('100 curated fixture IDs; every gate has positive and negative regression controls',async()=>{
  const load=async name=>JSON.parse(await readFile(new URL('../eval/'+name,import.meta.url),'utf8'));
  const regression=(await load('decision-regression.json')).cases;
  const golden=(await load('golden.json')).cases;
  assert.equal(sensitivityCases.length+regression.length+golden.length,100);
  const ids=[...sensitivityCases.map(c=>c.id),...regression.map(c=>c.id),...golden.map(c=>'gold-'+c.id)];
  assert.equal(new Set(ids).size,100);
  for(const d of REVIEW_DIMENSIONS){
    assert.ok(regression.some(c=>c.expected[d]==='gap'),d);
    assert.ok(regression.some(c=>c.expected[d]==='clear'),d);
  }
  for(const c of [...sensitivityCases,...regression]){
    assert.ok(!('expected' in c.task));
    assert.ok(Object.keys(c.expected).every(k=>REVIEW_DIMENSIONS.includes(k)));
  }
  for(const c of (await load('explanation-controls.json')).cases)
    assertGates(REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:c.assessments[dimension]})));
});
test('partial labels do not turn unknown gates into negatives; N/A is distinct in exact accuracy',()=>{
  const scored=scoreDecision({expected:{scope:'gap',behavior:'clear',references:'not_applicable',completion:'non_gap'}},
    gates({scope:'gap',behavior:'gap',references:'clear',completion:'not_applicable',outcome:'gap'}));
  const s=summarizeDecisions([{id:'a',gates:gates(),scored,latencyMs:100}]);
  assert.equal(s.n,4);assert.equal(s.tp,1);assert.equal(s.fp,1);assert.equal(s.fn,0);assert.equal(s.tn,2);
  assert.equal(s.precision,.5);assert.equal(s.recall,1);assert.equal(s.f1,2/3);assert.equal(s.labelAccuracy,.5);
  assert.equal(s.consistency,null);
});
test('repeat agreement includes all eleven marks and all run pairs',()=>{
  const runs=[gates(),gates({scope:'gap'}),gates({scope:'gap'})].map(g=>({id:'a',gates:g,scored:[],latencyMs:1}));
  assert.ok(Math.abs(summarizeDecisions(runs).consistency-31/33)<1e-10);
  assert.equal(releaseChecks(summarizeDecisions(runs)).precision.passed,false);
});
test('baseline comparison surfaces per-gate new false negatives',()=>{
  const c={expected:{scope:'gap'}};
  const summary=g=>summarizeDecisions([{id:'a',gates:g,scored:scoreDecision(c,g),latencyMs:1}]);
  assert.deepEqual(compareDecisions(summary(gates({scope:'gap'})),summary(gates())).perGateRegressions,
    [{dimension:'scope',additionalFN:1,additionalFP:0}]);
});
test('explanation validation rejects fabricated evidence, missing fixes, non-gap actions and changed marks',()=>{
  const task={title:'Change label',description:'Rename Save to Apply.',type:'Request',domain:'Software'};
  const marks=gates({scope:'gap'});
  const output={explanations:Object.fromEntries(REVIEW_DIMENSIONS.map(d=>[d,'Specific reason'])),
    details:Object.fromEntries(REVIEW_DIMENSIONS.map(d=>[d,{evidence:'',question:'',fix:'',priority:'none'}]))};
  output.details.scope={evidence:'Rename Save to Apply.',question:'Which screen?',fix:'Screen: [name]',priority:'normal'};
  assert.equal(scoreExplanation(task,marks,output).valid,true);
  output.details.scope.evidence='Software';
  output.details.scope.fix='';
  output.details.behavior.question='Which behavior?';
  output.details.scope.assessment='clear';
  const score=scoreExplanation(task,marks,output);
  assert.equal(score.valid,false);
  assert.ok(score.errors.includes('scope:fabricated evidence'));
  assert.ok(score.errors.includes('scope:missing fix'));
  assert.ok(score.errors.includes('scope:unexpected fields'));
  assert.ok(score.errors.includes('behavior:non-gap action'));
});
test('semantic ratings are weighted and missing scores never count as a pass',()=>{
  const ratings={explanation:5,evidence:5,question:4,fix:4,priority:5,conciseness:5};
  assert.equal(humanQualityScore(ratings),92);
  assert.throws(()=>humanQualityScore({...ratings,fix:null}));
});

test('a fixed ticket cannot hide a newly broken ticket in aggregate metrics',()=>{
  const row=(id,actual)=>({id,scored:[{dimension:'scope',expected:'gap',actual}]});
  assert.deepEqual(compareFixtureErrors([row('a','clear'),row('b','gap')],
    [row('a','gap'),row('b','clear')]),[{id:'b',dimension:'scope',expected:'gap',beforeErrors:0,afterErrors:1,runs:1}]);
});
