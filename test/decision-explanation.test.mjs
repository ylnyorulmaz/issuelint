import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.ts';
import { explainDecisions, UNVERIFIED_EVIDENCE_PREFIX } from '../worker/decision-explanation.ts';
import { buildDecisionPayload } from '../worker/decision.ts';
import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';

const gates = REVIEW_DIMENSIONS.map(d => ['behavior','references'].includes(d) ? 'gap' : 'clear');
const issueKeys = ['behavior','references'];
const notes = Object.fromEntries(issueKeys.map(d => [d, 'Test explanation for ' + d]));
function send(env, body = { exampleId: 'software' }, choices = gates, confidence = Array(11).fill(.91)) {
  return worker.fetch(new Request('https://example.org/api/explain-scan', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Scan-Assessments': choices.join(','), 'X-Scan-Confidence': confidence.join(',') },
    body: JSON.stringify(body),
  }), { ANALYZE_ENABLED: 'true', PREVIEW_TOKEN: 'private-test-secret-at-least-24-characters', ...env });
}
test('explanation uses the canonical preset and fixed assessments without Gemini', async () => {
  let calls = 0;
  const AI = { async run(_model, request) {
    calls++;
    const input = JSON.parse(request.messages[1].content);
    assert.equal(input.task.title, 'Add dark mode');
    assert.deepEqual(input.screening.map(g => g.assessment), gates.map(g=>g==='gap'?'NOT OK':'OK'));
    assert.ok(input.screening.every(g=>g.confidence===.91));
    assert.equal(input.issueCount,2);
    assert.deepEqual(input.issues.map(g=>g.dimension),issueKeys);
    assert.ok(input.issues.every(g => g.question && g.criterion));
    const criteria=buildDecisionPayload(input.task).questions;
    for(const gate of input.issues) assert.equal(gate.criterion,criteria[gate.dimension].criteria.not_ok);
    assert.deepEqual(request.response_format.json_schema.required,issueKeys);
    assert.match(request.messages[0].content, /Gemini alone chooses/);
    assert.match(request.messages[0].content, /Write concise reason, question and fix in the task's language; JSON keys stay English/);
    assert.match(request.messages[0].content, /target of change/);
    assert.match(request.messages[0].content, /clarify it first/);
    assert.match(request.messages[0].content, /Do not repeat existing requirements or invent details, even as examples/);
    assert.match(request.messages[0].content, /No translation, paraphrase or invented quote/);
    assert.match(request.messages[0].content, /Give 1–2 sentences for every gate/);
    assert.match(request.messages[0].content, /Ask one concrete question whenever a material decision or uncertainty remains unresolved/);
    assert.match(request.messages[0].content, /Empty only if no useful question exists/);
    assert.match(request.messages[0].content, /never rationalize it/);
    assert.match(request.messages[0].content, /Return every listed gate with all six fields/);
    assert.equal(request.reasoning_effort, 'low');
    assert.equal(request.max_tokens, 4500);
    return {response: Object.fromEntries(input.issues.map(g => [g.dimension, {
      reason: notes[g.dimension], evidence: g.dimension === 'scope' ? 'invented quotation' : 'Add dark mode',
      question: 'How should the theme activate?', fix: 'Activation: [choose system preference or manual selection].', priority: 'normal', grounding: 'supported'
    }]))};
  }};
  const res = await send({AI});
  assert.equal(res.status, 200);
  const result = await res.json();
  assert.deepEqual(result.explanations, notes);
  assert.equal(result.details.scope, undefined);
  assert.equal(result.details.behavior.evidence, 'Add dark mode');
  assert.equal(result.details.behavior.fix, 'Activation: [choose system preference or manual selection].');
  assert.equal(calls, 1);
});
test('invalid assessments and modified public presets cannot trigger an explanation', async () => {
  const AI = { async run() { assert.fail('unexpected model call'); } };
  assert.equal((await send({AI}, { exampleId:'software', title:'other' })).status, 401);
  assert.equal((await send({AI}, undefined, ['clear'])).status, 422);
  assert.equal((await send({AI}, undefined, gates.map(() => 'invalid'))).status, 422);
  assert.equal((await send({AI:{run:async () => ({response:{}})}})).status, 502);
});

const makeRows = (override = {}) => Object.fromEntries(issueKeys.map(d => [d, {
  reason: 'A specific explanation of the submitted task.',
  evidence: 'Add dark mode', question: 'How should the theme activate?',
  fix: 'Activation: [select the activation rule].', priority: 'normal', grounding: 'supported',
  ...(d === 'behavior' ? override : {}),
}]));
test('invalid gap output is quarantined and valid gates are retained', async () => {
  for (const override of [
    { reason: '' }, { reason: '   ' }, { question: 123 }, { fix: null },
    { priority: 'unknown' }, { grounding: 'unknown' },
    { assessment: 'clear' },
  ]) {
    const response = await send({ AI: {run: async () => ({response:makeRows(override)})} });
    assert.equal(response.status, 200, JSON.stringify(override));
    const data = await response.json();
    assert.deepEqual(data.unavailable, ['behavior']);
    assert.equal(data.explanations.behavior, undefined);
    assert.equal(data.details.behavior, undefined);
    assert.ok(data.explanations.references);
  }
});
test('limited grounding is transparent and cannot change Gemini or create a high-priority issue', async () => {
  const response = await send({ AI: {run: async () => ({response:makeRows({
    reason: 'Source support is limited: the text does not establish the missing activation choice.',
    evidence: '', grounding: 'limited', priority: 'high',
    question: 'Is the activation rule already defined elsewhere?',
    fix: 'If needed, add activation: [confirmed rule].',
  })})} });
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.match(data.explanations.behavior, /^⚠ Source support.*limited/);
  assert.equal(data.details.behavior.priority, 'normal');
  assert.equal(data.details.behavior.evidence, '');
  assert.equal(data.details.behavior.fix, 'If needed, add activation: [confirmed rule].');
  assert.equal(data.details.scope, undefined);
  assert.deepEqual(Object.keys(data).sort(), ['details','explanations']);
});

test('complete JSON after whitespace length stop is validated, incomplete JSON is rejected', async () => {
  const payload = makeRows({ evidence: '“Add dark mode”' });
  const reply = content => ({ choices: [{ finish_reason:'length', message:{content} }] });
  const good = await send({ AI: {run: async () => reply(JSON.stringify(payload) + '\n  \n')} });
  assert.equal(good.status, 200);
  assert.equal((await good.json()).details.behavior.evidence, 'Add dark mode');
  const bad = await send({ AI: {run: async () => reply(JSON.stringify(payload).slice(0,-1))} });
  assert.equal(bad.status, 502);
});

test('word boundaries are enforced in multilingual source fields and later complete occurrences are accepted', async () => {
  const task = {title:'Süreç iyileştirme', description:'Önceki sürüm değişiklikleri sonrasında işleyiş bozulabiliyor. Kontrol kapsamı belirlenmedi. Ön kontrol yapılır.',
    type:'Request',domain:'Other',criteria:'',context:''};
  const fixed = REVIEW_DIMENSIONS.map(dimension => ({dimension,assessment:['scope','behavior'].includes(dimension)?'gap':'clear'}));
  const rows = evidence => Object.fromEntries(['scope','behavior'].map(d=>[d,{
    reason: 'İşin sınırları açıkça belirtilmemiş.',
    evidence: d==='scope'?evidence:'Kontrol kapsamı belirlenmedi.',
    question: 'Hangi kontroller kapsama alınmalı?',
    fix: 'Kapsam: [kontrol edilecek iş akışları].',
    priority: 'normal',grounding: 'supported',
  }]));
  const run = evidence => explainDecisions(task,fixed,{run:async()=>({response:rows(evidence)})});
  for (const quote of ['işleyiş bozu','zulabiliyor','“işleyiş bozu”']) {
    const result = await run(quote);
    assert.equal(result.unavailable, undefined);
    assert.equal(result.details.scope.evidence, '');
    assert.equal(result.details.scope.priority, 'none');
    assert.ok(result.explanations.scope.startsWith(UNVERIFIED_EVIDENCE_PREFIX));
    assert.ok(result.explanations.behavior);
  }
  assert.equal((await run('işleyiş bozulabiliyor')).details.scope.evidence,'işleyiş bozulabiliyor');
  assert.equal((await run('kontrol')).details.scope.evidence,'kontrol');
  const limited = rows('');
  limited.scope.grounding='limited';
  limited.scope.reason='Kaynak metin bu kararı doğrulamak için yeterli değil.';
  const result=await explainDecisions(task,fixed,{run:async()=>({response:limited})});
  assert.equal(result.explanations.scope,'⚠ Kaynak metin bu kararı doğrulamak için yeterli değil.');
  assert.equal(result.details.scope.fix,'Kapsam: [kontrol edilecek iş akışları].');
});

test('provider error and all invalid rows still fail closed', async () => {
  const provider = await send({AI:{run:async()=>{throw Error('provider failure');}}});
  assert.equal(provider.status, 502);
  const empty = await send({AI:{run:async()=>({response:{}})}});
  assert.equal(empty.status, 502);
});

test('explanation deadline is bounded and incomplete model JSON is classified as truncation', async()=>{
  const task={title:'Task',description:'Implement requested change.',type:'Request',domain:'Other',criteria:'',context:''};
  const fixed=REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:dimension==='behavior'?'gap':'clear'}));
  await assert.rejects(()=>explainDecisions(task,fixed,{run:()=>new Promise(()=>{})},undefined,undefined,5),e=>e.code==='timeout');
  await assert.rejects(()=>explainDecisions(task,fixed,{run:async()=>({choices:[{finish_reason:'length',message:{content:'{"partial":'}}]})}),e=>e.code==='truncated');
});

test('all OK / N/A returns an empty explanation result without an AI binding',async()=>{
  const res=await send({},undefined,REVIEW_DIMENSIONS.map((_,i)=>i===0?'not_applicable':'clear'));
  assert.equal(res.status,200);
  assert.deepEqual(await res.json(),{explanations:{},details:{}});
});

test('only red and low-confidence gates are explained; original OK/N/A need no forced fix',async()=>{
  const assessments=REVIEW_DIMENSIONS.map(d=>d==='references'||d==='completion'?'gap':d==='dependencies'?'not_applicable':'clear');
  const confidence=REVIEW_DIMENSIONS.map(d=>d==='completion'?.6:d==='scope'?.51:d==='dependencies'?.69:d==='outcome'?.7:.9);
  const selected=REVIEW_DIMENSIONS.filter(d=>['scope','completion','references','dependencies'].includes(d));
  let calls=0;
  const AI={async run(_model,request){
    calls++;
    const input=JSON.parse(request.messages[1].content);
    assert.deepEqual(input.issues.map(g=>g.dimension),selected);
    assert.deepEqual(request.response_format.json_schema.required,selected);
    assert.equal(input.issues.find(g=>g.dimension==='scope').assessment,'OK');
    assert.equal(input.issues.find(g=>g.dimension==='scope').status,'NEEDS REVIEW');
    assert.equal(input.issues.find(g=>g.dimension==='completion').assessment,'NOT OK');
    assert.equal(input.issues.find(g=>g.dimension==='completion').status,'NEEDS REVIEW');
    assert.equal(input.issues.find(g=>g.dimension==='dependencies').assessment,'N/A');
    assert.equal(input.issues.find(g=>g.dimension==='references').status,'NOT OK');
    assert.match(request.messages[0].content,/not a confirmed defect/);
    return {response:Object.fromEntries(input.issues.map(g=>[g.dimension,{
      reason:'The supplied text warrants consideration of this dimension.',
      evidence:'Add dark mode',question:g.assessment==='NOT OK'?'What is the required condition?':'',
      fix:g.assessment==='NOT OK'?'Requirement: [confirmed condition].':'',
      priority:g.assessment==='NOT OK'?'normal':'none',grounding:'supported'
    }]))};
  }};
  const res=await send({AI},undefined,assessments,confidence);
  assert.equal(res.status,200);
  const result=await res.json();
  assert.deepEqual(Object.keys(result.explanations),selected);
  assert.equal(result.details.scope.fix,'');
  assert.equal(result.details.dependencies.priority,'none');
  assert.equal(result.details.completion.priority,'normal');
  assert.equal(calls,1);
});
test('low-confidence OK alone triggers explanation even with no raw gaps',async()=>{
  const assessments=REVIEW_DIMENSIONS.map(()=> 'clear');
  const confidence=REVIEW_DIMENSIONS.map((_,i)=>i===0?.51:.9);
  const res=await send({AI:{run:async()=>({response:{contradictions:{
    reason:'No explicit conflict is established by the text.',evidence:'',question:'',fix:'',priority:'none',grounding:'supported'
  }}})}},undefined,assessments,confidence);
  assert.equal(res.status,200);
  assert.deepEqual(Object.keys((await res.json()).explanations),['contradictions']);
});

test('optional action content never discards a grounded NOT OK explanation', async()=>{
  for(const override of [
    {question:'',fix:'',priority:'none'},
    {question:'Which?',fix:'[Link]',priority:'normal'},
    {question:'Can you clarify?',fix:'Add acceptance criteria',priority:'none'},
    {reason:'Missing',question:'Kim?',fix:'Ekle'},
  ]){
    const response=await send({AI:{run:async()=>({response:makeRows(override)})}});
    assert.equal(response.status,200);
    const result=await response.json();
    assert.equal(result.unavailable,undefined);
    assert.equal(result.explanations.behavior,override.reason??'A specific explanation of the submitted task.');
    assert.equal(result.details.behavior.question,override.question);
    assert.equal(result.details.behavior.fix,override.fix);
    assert.equal(result.details.behavior.priority,override.priority??'normal');
    assert.ok(result.explanations.references);
  }
});
test('low-confidence OK and N/A explanations are retained even with short or generic optional text',async()=>{
  const choices=REVIEW_DIMENSIONS.map(d=>d==='references'?'not_applicable':'clear');
  const confidence=REVIEW_DIMENSIONS.map(d=>issueKeys.includes(d)?.51:.91);
  const rows=makeRows({question:'Why?',fix:'Add more details.',priority:'none'});
  rows.references.question='';rows.references.fix='';rows.references.priority='none';
  const res=await send({AI:{run:async()=>({response:rows})}},undefined,choices,confidence);
  assert.equal(res.status,200);
  const data=await res.json();
  assert.equal(data.unavailable,undefined);
  assert.equal(data.details.behavior.question,'Why?');
  assert.equal(data.details.references.priority,'none');
  assert.ok(data.explanations.references);
});

test('evidence-only failure preserves nonempty reasons without exposing unsupported quotes',async()=>{
  for(const evidence of ['invented quotation','Software','','Add dark mo','dd dark mode','ADD DARK MODE']){
    const response=await send({AI:{run:async()=>({response:makeRows({evidence,priority:'high'})})}});
    assert.equal(response.status,200);
    const data=await response.json();
    assert.equal(data.unavailable,undefined);
    assert.equal(data.explanations.behavior,UNVERIFIED_EVIDENCE_PREFIX+'A specific explanation of the submitted task.');
    assert.equal(data.details.behavior.evidence,'');
    assert.equal(data.details.behavior.priority,'none');
    assert.equal(data.details.references.evidence,'Add dark mode');
    assert.equal(data.explanations.references,'A specific explanation of the submitted task.');
  }
});

test('short Turkish task: nine selected gates retain nine reasons despite seven evidence failures',async()=>{
  const task={title:'marsa gidilecek',description:'marsa gidilecek',type:'Request',domain:'Other',criteria:'',context:''};
  const gaps=['actionability','scope','behavior','completion','outcome'];
  const review=['granularity','dependencies','clarity','feasibility'];
  const fixed=REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:gaps.includes(dimension)?'gap':['contradictions','references','dependencies'].includes(dimension)?'not_applicable':'clear'}));
  const confidences=REVIEW_DIMENSIONS.map(d=>review.includes(d)?.55:.91);
  const invalid=['actionability','scope','behavior','completion','outcome','granularity','clarity'];
  const diagnostics=[];
  const original=JSON.stringify(fixed);
  let calls=0;
  const result=await explainDecisions(task,fixed,{run:async(_model,request)=>{
    calls++;
    const input=JSON.parse(request.messages[1].content);
    assert.equal(input.issueCount,9);
    return {response:Object.fromEntries(input.issues.map(g=>[g.dimension,{
      reason:'Kaynak metin bu boyutu ayrıntılı değerlendirmek için yeterli değil.',
      evidence:invalid.includes(g.dimension)?'Mars’a gidilecek':'marsa gidilecek',
      question:'',fix:'',priority:'none',grounding:'supported'
    }]))};
  }},undefined,event=>diagnostics.push(event),120000,confidences);
  assert.equal(calls,1);
  assert.equal(JSON.stringify(fixed),original);
  assert.equal(Object.keys(result.explanations).length,9);
  assert.equal(result.unavailable,undefined);
  assert.equal(diagnostics.length,7);
  assert.ok(diagnostics.every(d=>d.code==='non_literal_evidence'));
  for(const d of invalid){
    assert.equal(result.details[d].evidence,'');
    assert.ok(result.explanations[d].startsWith(UNVERIFIED_EVIDENCE_PREFIX));
  }
  assert.equal(result.details.dependencies.evidence,'marsa gidilecek');
  assert.equal(result.details.feasibility.evidence,'marsa gidilecek');
});

test('structural invalidity remains quarantined, while a missing quote is separately diagnosed',async()=>{
  const task={title:'Add dark mode',description:'Add dark mode',type:'Feature',domain:'Software',criteria:'',context:''};
  const fixed=REVIEW_DIMENSIONS.map(dimension=>({dimension,assessment:issueKeys.includes(dimension)?'gap':'clear'}));
  const diagnostics=[];
  const rows=makeRows({evidence:''});
  rows.references.reason='';
  const result=await explainDecisions(task,fixed,{run:async()=>({response:rows})},undefined,event=>diagnostics.push(event));
  assert.deepEqual(result.unavailable,['references']);
  assert.ok(result.explanations.behavior.startsWith(UNVERIFIED_EVIDENCE_PREFIX));
  assert.deepEqual(diagnostics,[{dimension:'behavior',code:'missing_evidence'},{dimension:'references',code:'empty_reason'}]);
});
