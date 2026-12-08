import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';
import { gateDisplayStatus, REVIEW_CONFIDENCE_THRESHOLD } from '../src/gate-status.ts';
import { assertGates, toInternalGate, latency } from './decision-quality-metrics.mjs';
import { DISPLAY_STATUSES } from './production-benchmark-fixtures.mjs';
const visible = {pass:'ok',issue:'not_ok',review:'needs_review',na:'not_applicable'};
const alert = s => s==='not_ok'||s==='needs_review';
const accepts = (expected,actual) => Array.isArray(expected)?expected.includes(actual):expected===actual;
const count = rows => Object.fromEntries(DISPLAY_STATUSES.map(s=>[s,rows.filter(x=>x===s).length]));
const rate = (n,d) => d?n/d:null;
export function displayStatus(gate) {
  if(!Number.isFinite(gate.confidence)||gate.confidence<0||gate.confidence>1)throw Error('Missing or invalid confidence');
  return visible[gateDisplayStatus(toInternalGate(gate).assessment,gate.confidence)];
}
export function scoreDisplay(expectedDisplay,gates) {
  assertGates(gates);
  return gates.flatMap(g=>{
    const expected=expectedDisplay[g.dimension];
    const actual=displayStatus(g);
    if(expected===undefined)return [];
    const allowed=Array.isArray(expected)?expected:[expected];
    if(!allowed.length||allowed.some(s=>!DISPLAY_STATUSES.includes(s)))throw Error('Invalid display expectation');
    const passed=accepts(expected,actual);
    const reason=passed?'pass':allowed.every(alert)&&!alert(actual)?'missed_issue':
      allowed.every(s=>!alert(s))&&alert(actual)?'unnecessary_alert':
      alert(actual)&&allowed.every(alert)?'wrong_alert_type':'wrong_status';
    return [{dimension:g.dimension,expected,actual,passed,reason,rawAssessment:g.assessment,confidence:g.confidence}];
  });
}
function summarizeRows(rows) {
  const passed=rows.filter(r=>r.passed).length;
  const missed=rows.filter(r=>r.reason==='missed_issue');
  const extra=rows.filter(r=>r.reason==='unnecessary_alert');
  return {checks:rows.length,passed,failed:rows.length-passed,effectiveness:rate(passed,rows.length),
    missedIssues:missed.length,unnecessaryAlerts:extra.length,
    wrongAlertType:rows.filter(r=>r.reason==='wrong_alert_type').length,
    wrongStatus:rows.filter(r=>r.reason==='wrong_status').length};
}
export function summarizeProduct(runs,displayLabels,expectedChecks) {
  const known=new Set();
  const cases=runs.map(r=>{
    if(known.has(r.id))throw Error('Duplicate case result: '+r.id);
    known.add(r.id);
    const expected=displayLabels.cases[r.id]?.expectedDisplay;
    if(!expected)throw Error('Unknown case result: '+r.id);
    const checks=scoreDisplay(expected,r.gates);
    return {id:r.id,passed:checks.every(x=>x.passed),checks};
  });
  const rows=cases.flatMap(c=>c.checks);
  const failures=cases.flatMap(c=>c.checks.filter(r=>!r.passed).map(r=>({id:c.id,...r})));
  const displayCounts=count(runs.flatMap(r=>r.gates.map(displayStatus)));
  const expectedCounts=Object.entries(rows.reduce((a,r)=>{const key=Array.isArray(r.expected)?r.expected.join('|'):r.expected;a[key]=(a[key]||0)+1;return a;},{}));
  return {...summarizeRows(rows),threshold:REVIEW_CONFIDENCE_THRESHOLD,expectedChecks,
    caseCount:cases.length,casesPassed:cases.filter(c=>c.passed).length,casesFailed:cases.filter(c=>!c.passed).length,
    displayCounts,expectedCounts:Object.fromEntries(expectedCounts),
    byGate:Object.fromEntries(REVIEW_DIMENSIONS.map(d=>[d,summarizeRows(rows.filter(r=>r.dimension===d))])),
    bySuite:Object.fromEntries(['sensitivity','gold','regression'].map(s=>[s,summarizeRows(cases.filter(c=>s==='regression'?!c.id.startsWith('sensitivity-')&&!c.id.startsWith('gold-'):c.id.startsWith(s+'-')).flatMap(c=>c.checks))])),
    reviewOnly:summarizeRows(rows.filter(r=>r.expected==='needs_review')),
    alertAlternative:summarizeRows(rows.filter(r=>Array.isArray(r.expected)&&r.expected.includes('needs_review')&&r.expected.includes('not_ok'))),
    latency:latency(runs.map(r=>r.latencyMs)),failures,cases};
}
export function productMarkdown(report) {
  const p=report.productSummary;
  const pct=v=>v===null?'Not measured':(v*100).toFixed(2)+'%';
  const line=r=>'| '+r.checks+' | '+r.passed+' | '+pct(r.effectiveness)+' | '+r.missedIssues+' | '+r.unnecessaryAlerts+' | '+r.wrongAlertType+' | '+r.wrongStatus+' |';
  return [
    '# IssueLint — four-state product benchmark','',
    'Source: '+(report.evaluationSource??'live production Quick Scan')+'.',
    'Status: '+report.status+'; '+report.decisionRuns.length+'/'+report.fixtureCount+' cases returned.','',
    'Effectiveness: **'+pct(p.effectiveness)+'** ('+p.passed+'/'+p.checks+' evaluated gate expectations; '+p.expectedChecks+' expected in full dataset).',
    'Missed issues (required warning but displayed OK/N/A): **'+p.missedIssues+'**.',
    'Unnecessary alerts (expected OK/N/A but displayed red/yellow): **'+p.unnecessaryAlerts+'**.',
    'Other failures: '+p.wrongAlertType+' wrong warning type; '+p.wrongStatus+' wrong status.',
    'Latency p50/p95: '+(p.latency.p50??'N/A')+' / '+(p.latency.p95??'N/A')+' ms.',
    'Cases with all labeled gates passing: '+p.casesPassed+'/'+p.caseCount+'.',
    'Confidence policy: below '+(p.threshold*100)+'% displays NEEDS REVIEW; at or above the threshold use original classification.',
    'All returned gates: '+JSON.stringify(p.displayCounts)+'. Only explicitly annotated gates are scored.','',
    '## By gate','| Gate | Checks | Pass | Effectiveness | Missed | Unnecessary | Wrong alert type | Wrong status |','|---|---:|---:|---:|---:|---:|---:|---:|',
    ...Object.entries(p.byGate).map(([d,r])=>'| '+d+' '+line(r)),
    '','## Failed expectations','| Case | Gate | Expected | Shown | Confidence | Reason |','|---|---|---|---|---:|---|',
    ...p.failures.map(r=>'| '+r.id+' | '+r.dimension+' | '+(Array.isArray(r.expected)?r.expected.join(' or '):r.expected)+' | '+r.actual+' | '+pct(r.confidence)+' | '+r.reason+' |'),
    '','Original three-label model diagnostics are retained in JSON only. This is a changed evaluation protocol, not evidence of a model improvement. Labels are candidate annotations and not independently blind-reviewed. Single-run data cannot establish repeat consistency.',''
  ].join('\n');
}
