import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareReviewTask, reviewInputValid, reviewTextLength } from '../src/review-task.ts';
import { analyticsConfigured, readAnalyticsConsent, saveAnalyticsConsent, CONSENT_STORAGE_KEY, trackAnalyticsEvent } from '../src/analytics.ts';

const task = { title:'', description:'Add dark mode to web and mobile.\nFollow the approved Figma file.', type:'General', domain:'Other', criteria:'', context:'' };

test('paste-only tasks derive a truthful API title without requiring a separate field', () => {
  const prepared = prepareReviewTask(task);
  assert.equal(prepared.title, 'Add dark mode to web and mobile.');
  assert.equal(prepared.description, task.description);
  assert.ok(reviewInputValid(task));
});

test('an explicit title is preserved instead of being regenerated', () => {
  assert.equal(prepareReviewTask({ ...task, title:'Implement themes' }).title, 'Implement themes');
});

test('first non-empty source line is used and constrained to 120 characters', () => {
  const s = '  \n\n' + 'x'.repeat(250) + '\nMore details';
  assert.equal(prepareReviewTask({ ...task, description:s }).title, 'x'.repeat(120));
});

test('empty, oversized and over-budget text is rejected', () => {
  assert.equal(reviewInputValid({ ...task, description:'   ' }), false);
  assert.equal(reviewInputValid({ ...task, description:'a'.repeat(6501) }), false);
  assert.equal(reviewInputValid({ ...task, description:'a'.repeat(6500), criteria:'b'.repeat(1200), context:'c'.repeat(200) }), false);
  assert.equal(reviewInputValid(task), true);
  assert.equal(reviewTextLength(task), prepareReviewTask(task).title.length + task.description.length);
});

test('no analytics IDs means tracking stays disabled without explicit opt-in', () => {
  assert.equal(analyticsConfigured, false);
  assert.doesNotThrow(() => trackAnalyticsEvent('review_started'));
});

test('consent remains unset by default and accepts only defined choices', () => {
  const store = new Map();
  const fake = {
    getItem(key) { return store.get(key) ?? null; },
    setItem(key, value) { store.set(key, value); },
  };
  assert.equal(readAnalyticsConsent(fake), 'unset');
  saveAnalyticsConsent('declined', fake);
  assert.equal(readAnalyticsConsent(fake), 'declined');
  saveAnalyticsConsent('accepted', fake);
  assert.equal(readAnalyticsConsent(fake), 'accepted');
  assert.equal(store.get(CONSENT_STORAGE_KEY), 'accepted');
  fake.setItem(CONSENT_STORAGE_KEY, 'incorrect');
  assert.equal(readAnalyticsConsent(fake), 'unset');
});

test('disabled browser storage fails closed', () => {
  const broken = { getItem(){ throw Error('disabled'); }, setItem(){ throw Error('disabled'); } };
  assert.equal(readAnalyticsConsent(broken), 'unset');
  assert.doesNotThrow(() => saveAnalyticsConsent('declined', broken));
});


test('2.3 structured fields are optional but counted and validated', () => {
  const rich={...task, scope:'Mobile settings', outcome:'Dark theme usable', references:'https://example.com/figma'};
  assert.equal(reviewInputValid(rich),true);
  assert.equal(reviewTextLength(rich),reviewTextLength(task)+rich.scope.length+rich.outcome.length+rich.references.length);
  assert.equal(reviewInputValid({...task,scope:'x'.repeat(1001)}),false);
  assert.equal(reviewInputValid({...task,outcome:'x'.repeat(1001)}),false);
  assert.equal(reviewInputValid({...task,references:'x'.repeat(1001)}),false);
});

test('four control cases reproduce description-only task input',async()=>{
  const {readFile}=await import('node:fs/promises');
  const fixture=JSON.parse(await readFile(new URL('./fixtures/task-review-paste-only-v1.json',import.meta.url),'utf8'));
  assert.equal(fixture.cases.length,4);
  for(const {task,oracle} of fixture.cases) {
    assert.equal(task.title,'');
    assert.equal(task.type,'General');
    assert.equal(task.domain,'Other');
    for(const k of ['criteria','context','scope','outcome','references'])assert.equal(task[k],'');
    assert.ok(reviewInputValid(task));
    assert.ok(prepareReviewTask(task).title);
    for(const issue of oracle.must_detect)assert.ok(issue.source_quotes.every(q=>task.description.includes(q)));
  }
});

test('visible optional title overrides first pasted line; description alone remains valid',()=>{
  const withTitle={...task,title:'Fix dark mode user experience'};
  assert.equal(prepareReviewTask(withTitle).title,'Fix dark mode user experience');
  assert.ok(reviewInputValid(withTitle));
  assert.equal(reviewTextLength(withTitle)-reviewTextLength(task),withTitle.title.length-prepareReviewTask(task).title.length);
  assert.equal(prepareReviewTask(task).title,'Add dark mode to web and mobile.');
  assert.ok(reviewInputValid(task));
});

import { DOMAINS, TASK_TYPES, taskTypesForArea, taskTypeForArea } from '../src/task-taxonomy.ts';
import { parseTask, ValidationError, TASK_TYPES as WORKER_TYPES } from '../worker/schema.ts';
import { TASK_TYPES as MCP_TYPES, DOMAINS as MCP_DOMAINS, lintTaskShape, taskFromInput } from '../mcp/src/task.ts';
import { buildIssueLintTask } from '../extension/src/lib/issuelint.ts';

test('area filters task types while shared types remain available',()=>{
  const expected={
    Software:['Bug','Feature','Technical Debt','Testing'],
    Marketing:['Campaign','Content Creation','Social Media','SEO'],
    Sales:['Outreach','Lead Qualification','Follow-up','Proposal'],
    Operations:['Procurement','Maintenance','Process','Audit'],
    Other:['Administration']
  };
  const common=['General','Request','Improvement','Research','Planning','Documentation'];
  for(const area of DOMAINS){
    assert.deepEqual(taskTypesForArea(area),[...common,...expected[area]]);
    assert.equal(new Set(taskTypesForArea(area)).size,taskTypesForArea(area).length);
    assert.ok(taskTypesForArea(area).every(t=>TASK_TYPES.includes(t)));
    assert.equal(taskTypeForArea(area,'Research'),'Research');
    assert.equal(taskTypeForArea(area,expected[area][0]),expected[area][0]);
    if(area!=='Software') assert.equal(taskTypeForArea(area,'Bug'),'General');
  }
  assert.equal(taskTypeForArea('Sales','Campaign'),'General');
  assert.equal(taskTypeForArea('Marketing','Content Creation'),'Content Creation');
  assert.deepEqual(new Set(DOMAINS.flatMap(taskTypesForArea)),new Set(TASK_TYPES));
});
test('new types reach Worker and MCP without changing legacy or Clipper defaults',()=>{
  assert.deepEqual(WORKER_TYPES,TASK_TYPES);
  assert.deepEqual(MCP_TYPES,TASK_TYPES);
  assert.deepEqual(MCP_DOMAINS,DOMAINS);
  const base={title:'Prepare campaign',description:'Draft three posts.',criteria:'',context:''};
  for(const area of DOMAINS) for(const type of taskTypesForArea(area)){
    const input={...base,type,domain:area};
    assert.equal(parseTask(input).type,type);
    assert.equal(lintTaskShape.type.parse(type),type);
    assert.equal(parseTask(taskFromInput(input)).domain,area);
    assert.equal(prepareReviewTask(input).type,type);
  }
  assert.equal(parseTask({...base,type:'Bug',domain:'Marketing'}).type,'Bug');
  assert.throws(()=>parseTask({...base,type:'Unknown type',domain:'Marketing'}),ValidationError);
  const clip=buildIssueLintTask('Prepare campaign','Draft three posts.');
  assert.equal(clip.ok,true);
  assert.equal(parseTask(clip.value).type,'General');
  assert.equal(parseTask(clip.value).domain,'Other');
});

test('homepage legal acknowledgment is unchecked, required and gates all review entry points',async()=>{
  const {readFile}=await import('node:fs/promises');
  const source=await readFile(new URL('../src/index.tsx',import.meta.url),'utf8');
  assert.match(source,/\[legalAccepted, setLegalAccepted\] = createSignal\(false\)/);
  assert.match(source,/<input id="legal-accepted"[^>]*type="checkbox" required checked=\{legalAccepted\(\)\}/);
  assert.match(source,/const inputValid = \(\) => legalAccepted\(\) && reviewInputValid\(task\(\)\)/);
  assert.match(source,/async function showScan[^\n]*\n\s*if\(!legalAccepted\(\)\|\|loading\(\)/);
  assert.match(source,/async function runAI\(\) \{\n\s*if \(!legalAccepted\(\) \|\| loading\(\)/);
  assert.match(source,/href="\/legal\/#terms"/);
  assert.match(source,/href="\/legal\/#privacy"/);
  assert.match(source,/onClick=\{\(\) => void runDecision\(\)\}>◇ Detailed Analysis/);
  assert.doesNotMatch(source,/onClick=\{\(\) => void runDecision\(\)\}>◇ Analyze v2/);
  assert.match(source,/Optional analytics consent is separate/);
});
test('legal disclosure is a public static page with distinct terms and privacy sections',async()=>{
  const {readFile}=await import('node:fs/promises');
  const page=await readFile(new URL('../public/legal/index.html',import.meta.url),'utf8');
  const sitemap=await readFile(new URL('../public/sitemap.xml',import.meta.url),'utf8');
  for(const id of ['terms','privacy','providers','rights','contact'])assert.ok(page.includes('id="'+id+'"'));
  for(const name of ['Cloudflare','Google Gemini','SayGM','Microsoft Clarity','WhatsApp'])assert.ok(page.includes(name));
  assert.ok(page.includes('yorulmazyln@gmail.com'));
  assert.ok(sitemap.includes('https://issuelint.com/legal/'));
});
