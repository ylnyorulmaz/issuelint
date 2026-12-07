import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';
import { REVIEW_CONFIDENCE_THRESHOLD, gateDisplayStatus, needsGateExplanation } from '../src/gate-status.ts';

export const LABELS = ['ok','not_ok','not_applicable'];
// Translate once at the production boundary; benchmark labels and reports use provider IDs.
const TO_PROVIDER = {clear:'ok',gap:'not_ok',not_applicable:'not_applicable'};
const TO_INTERNAL = {ok:'clear',not_ok:'gap',not_applicable:'not_applicable'};
export function toProviderGate(g) {
  if (!Object.hasOwn(TO_PROVIDER,g.assessment)) throw Error('invalid internal assessment');
  const {probabilities,...rest}=g;
  return {...rest,assessment:TO_PROVIDER[g.assessment],
    ...(probabilities ? {probabilities:{ok:probabilities.clear,not_ok:probabilities.gap,not_applicable:probabilities.not_applicable}} : {})};
}
export function toInternalGate(g) {
  if (!LABELS.includes(g.assessment)) throw Error('invalid provider assessment');
  return {dimension:g.dimension,assessment:TO_INTERNAL[g.assessment]};
}
const expectedValid = value => LABELS.includes(value) ||
  (Array.isArray(value)&&value.length===2&&value.includes('ok')&&value.includes('not_applicable'));
const matches = (expected,actual) => Array.isArray(expected)?expected.includes(actual):expected===actual;
export const THRESHOLDS = { precision: .95, recall: .90, f1: .92, consistency: .95 };
export const QUALITY_WEIGHTS = { explanation:25, evidence:20, question:20, fix:20, priority:10, conciseness:5 };
const ratio = (n,d) => d ? n/d : null;
const mean = values => values.length ? values.reduce((a,b)=>a+b,0)/values.length : null;
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);

export function assertGates(gates) {
  if (!Array.isArray(gates) || gates.length !== REVIEW_DIMENSIONS.length ||
      gates.some((g,i)=>g?.dimension!==REVIEW_DIMENSIONS[i] || !LABELS.includes(g.assessment) || (g.confidence !== undefined && (!Number.isFinite(g.confidence) || g.confidence<0 || g.confidence>1))))
    throw Error('invalid gate vector');
  return gates;
}

export function scoreDecision(fixture, gates) {
  assertGates(gates);
  return gates.flatMap(({dimension,assessment:actual,confidence}) => {
    const expected = fixture.expected[dimension];
    if (expected === undefined) return [];
    if (!expectedValid(expected)) throw Error('invalid expected label');
    return [{dimension, expected, actual, ...(confidence !== undefined ? {confidence} : {})}];
  });
}

function binary(rows) {
  let tp=0, fp=0, fn=0, tn=0, exact=0;
  for (const {expected,actual} of rows) {
    if (expected==='not_ok') actual==='not_ok' ? tp++ : fn++;
    else actual==='not_ok' ? fp++ : tn++;
    if (matches(expected,actual)) exact++;
  }
  const precision=ratio(tp,tp+fp), recall=ratio(tp,tp+fn);
  return {n:rows.length,tp,fp,fn,tn,precision,recall,
    f1:ratio(2*tp,2*tp+fp+fn),labelAccuracy:ratio(exact,rows.length)};
}

/** Confidence is model-reported, not an externally calibrated probability. */
export function summarizeConfidence(rows) {
  const correct = r => matches(r.expected,r.actual);
  const known=rows.filter(r=>Number.isFinite(r.confidence)&&r.confidence>=0&&r.confidence<=1);
  const uncertain=known.filter(r=>r.confidence<REVIEW_CONFIDENCE_THRESHOLD);
  const firm=known.filter(r=>r.confidence>=REVIEW_CONFIDENCE_THRESHOLD);
  const errors=known.filter(r=>!correct(r)), captured=uncertain.filter(r=>!correct(r));
  const missedGaps=known.filter(r=>r.expected==='not_ok'&&r.actual!=='not_ok');
  const makeBins=sample=>[0,.5,.6,.7,.8,.9].map((lower,i)=>{
    const upper=[.5,.6,.7,.8,.9,1][i];
    const subset=sample.filter(r=>r.confidence>=lower&&(upper===1?r.confidence<=1:r.confidence<upper));
    return {lower,upper,n:subset.length,meanConfidence:mean(subset.map(r=>r.confidence)),accuracy:ratio(subset.filter(correct).length,subset.length)};
  });
  const exactKnown=known.filter(r=>!Array.isArray(r.expected)), exactBins=makeBins(exactKnown);
  return {threshold:REVIEW_CONFIDENCE_THRESHOLD,scored:rows.length,withConfidence:known.length,
    reviewCount:uncertain.length,reviewRate:ratio(uncertain.length,known.length),
    firmAccuracy:ratio(firm.filter(correct).length,firm.length),reviewAccuracy:ratio(uncertain.filter(correct).length,uncertain.length),
    errors:errors.length,errorsCaught:captured.length,errorCaptureRate:ratio(captured.length,errors.length),
    missedGaps:missedGaps.length,missedGapsCaught:missedGaps.filter(r=>r.confidence<REVIEW_CONFIDENCE_THRESHOLD).length,
    missedGapCaptureRate:ratio(missedGaps.filter(r=>r.confidence<REVIEW_CONFIDENCE_THRESHOLD).length,missedGaps.length),
    bins:makeBins(known),exactCalibration:{n:exactKnown.length,bins:exactBins,ece:exactKnown.length?exactBins.reduce((sum,b)=>sum+(b.n?b.n*Math.abs(b.meanConfidence-b.accuracy):0),0)/exactKnown.length:null}};
}

export function summarizeDecisions(runs) {
  const labels=runs.flatMap(x=>x.scored);
  const groups=new Map();
  for (const run of runs) {
    const prev=groups.get(run.id)||[];
    prev.push(run.gates.map(x=>x.assessment));
    groups.set(run.id,prev);
  }
  const agreement=[];
  for (const vectors of groups.values()) {
    for(let a=0;a<vectors.length;a++) for(let b=a+1;b<vectors.length;b++)
      agreement.push(vectors[a].filter((x,i)=>x===vectors[b][i]).length/REVIEW_DIMENSIONS.length);
  }
  const fullyLabeled=runs.filter(r=>r.scored.length===REVIEW_DIMENSIONS.length&&r.scored.every(x=>!Array.isArray(x.expected)));
  const clean=fullyLabeled.filter(r=>r.scored.every(x=>x.expected!=='not_ok'));
  const faulty=fullyLabeled.filter(r=>r.scored.some(x=>x.expected==='not_ok'));
  const fullMetrics=sample=>({runs:sample.length,allCorrect:sample.filter(r=>r.scored.every(x=>matches(x.expected,x.actual))).length,
    exactTicketAccuracy:ratio(sample.filter(r=>r.scored.every(x=>matches(x.expected,x.actual))).length,sample.length)});
  return {...binary(labels), consistency:mean(agreement), confidence:summarizeConfidence(labels),
    fullTickets:{...fullMetrics(fullyLabeled),clean:{...fullMetrics(clean),noFalseIssues:clean.filter(r=>r.scored.every(x=>x.actual!=='not_ok')).length,
      noFalseIssueRate:ratio(clean.filter(r=>r.scored.every(x=>x.actual!=='not_ok')).length,clean.length),
      noReviewOrIssue:clean.filter(r=>r.gates.every(g=>g.assessment!=='not_ok'&&Number.isFinite(g.confidence)&&g.confidence>=REVIEW_CONFIDENCE_THRESHOLD)).length},
      faulty:fullMetrics(faulty)},
    byGate:Object.fromEntries(REVIEW_DIMENSIONS.map(d=>[d,binary(labels.filter(x=>x.dimension===d))])),
    latency:latency(runs.map(x=>x.latencyMs))};
}

export function latency(values) {
  const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);
  return {n:sorted.length,p50:sorted.length?sorted[Math.ceil(sorted.length*.5)-1]:null,
    p95:sorted.length?sorted[Math.ceil(sorted.length*.95)-1]:null};
}

export function scoreExplanation(task, gates, output, modelCalls) {
  assertGates(gates);
  const source=['title','description','criteria','context','scope','outcome','references'].map(k=>task[k]).filter(x=>typeof x==='string');
  const segmenter=new Intl.Segmenter(undefined,{granularity:'word'});
  const sources=source.map(text=>({text,boundaries:new Set([text.length,...Array.from(segmenter.segment(text),s=>s.index)])}));
  const literal=quote=>sources.some(({text,boundaries})=>{
    let i=text.indexOf(quote);
    while(i!==-1){if(boundaries.has(i)&&boundaries.has(i+quote.length))return true;i=text.indexOf(quote,i+1);}
    return false;
  });
  const selected=gates.filter(g=>needsGateExplanation(toInternalGate(g).assessment,g.confidence));
  const keys=new Set(selected.map(g=>g.dimension));
  const errors=[],issues=[],qualityWarnings=[];
  const gaps=selected.filter(g=>g.assessment==='not_ok').length;
  const review=selected.filter(g=>gateDisplayStatus(toInternalGate(g).assessment,g.confidence)==='review').length;
  let evidenceCount=0;
  if(modelCalls!==undefined&&modelCalls!==(selected.length?1:0))errors.push('unexpected model call count');
  if(!isRecord(output)||!isRecord(output.explanations)||!isRecord(output.details))
    return {valid:false,errors:[...errors,'invalid output'],gaps,review,selected:selected.length,evidenceCount,issues};
  if(Object.keys(output).some(k=>!['explanations','details','unavailable'].includes(k)))errors.push('unexpected output shape');
  for(const key of new Set([...Object.keys(output.explanations),...Object.keys(output.details)]))
    if(!keys.has(key))errors.push(key+':unexpected explanation');
  const unavailable=output.unavailable??[];
  if(!Array.isArray(unavailable)||new Set(unavailable).size!==unavailable.length||unavailable.some(k=>!keys.has(k))) errors.push('invalid unavailable list');
  for(const g of selected){
    const {dimension,assessment}=g;
    const reason=output.explanations[dimension],note=output.details[dimension];
    const bad=code=>errors.push(dimension+':'+code);
    if(Array.isArray(unavailable)&&unavailable.includes(dimension))bad('unavailable explanation');
    if(typeof reason!=='string'||!reason.trim()||!isRecord(note)){bad('missing explanation');continue;}
    if(Object.keys(note).some(k=>!['evidence','question','fix','priority'].includes(k)))bad('unexpected fields');
    if(!['evidence','question','fix','priority'].every(k=>typeof note[k]==='string')){bad('invalid fields');continue;}
    if(note.evidence){evidenceCount++;if(!literal(note.evidence))bad(source.some(x=>x.includes(note.evidence))?'clipped evidence':'fabricated evidence');}
    if(assessment==='not_ok'){
      if(!note.evidence&&!reason.startsWith('⚠ '))bad('missing evidence');
      if(!note.question.trim())qualityWarnings.push(dimension+':missing question');
      if(!note.fix.trim())qualityWarnings.push(dimension+':missing fix');
      if(note.priority==='none')qualityWarnings.push(dimension+':priority none');
      if(!['high','normal','none'].includes(note.priority))bad('invalid priority');
    }else if(note.priority!=='none')bad('uncertain non-gap priority');
    issues.push({dimension,assessment,status:gateDisplayStatus(toInternalGate(g).assessment,g.confidence),reason,...note});
  }
  return {valid:errors.length===0,errors,qualityWarnings,gaps,review,selected:selected.length,evidenceCount,issues};
}

export function humanQualityScore(ratings) {
  let total=0;
  for (const [key,weight] of Object.entries(QUALITY_WEIGHTS)) {
    const rating=ratings?.[key];
    if (typeof rating!=='number'||rating<0||rating>5||!Number.isFinite(rating)) throw Error('invalid human rating: '+key);
    total+=rating*weight/5;
  }
  return total;
}

export function compareDecisions(baseline,candidate) {
  const changes=[];
  for(const metric of ['precision','recall','f1','consistency','labelAccuracy'])
    changes.push({metric,before:baseline[metric],after:candidate[metric],
      delta:baseline[metric]===null||candidate[metric]===null?null:candidate[metric]-baseline[metric]});
  const perGateRegressions=REVIEW_DIMENSIONS.flatMap(d=>{
    const a=baseline.byGate[d],b=candidate.byGate[d];
    return b.fn>a.fn||b.fp>a.fp?[{dimension:d,additionalFN:b.fn-a.fn,additionalFP:b.fp-a.fp}]:[];
  });
  return {changes,perGateRegressions};
}

export function releaseChecks(summary) {
  return Object.fromEntries(Object.entries(THRESHOLDS).map(([k,min])=>[k,
    {minimum:min,actual:summary[k],passed:summary[k]!==null&&summary[k]>=min}]));
}

/** Detect new errors on individual fixtures even when aggregate F1 is unchanged. */
export function compareFixtureErrors(baselineRuns,candidateRuns) {
  const collect=runs=>{
    const map=new Map();
    for(const run of runs)for(const row of run.scored){
      const key=run.id+':'+row.dimension;
      const entry=map.get(key)||{id:run.id,dimension:row.dimension,expected:row.expected,n:0,errors:0};
      if(JSON.stringify(entry.expected)!==JSON.stringify(row.expected))throw Error('Fixture label changed');
      entry.n++;
      if(!matches(row.expected,row.actual))entry.errors++;
      map.set(key,entry);
    }
    return map;
  };
  const a=collect(baselineRuns),b=collect(candidateRuns);
  if(a.size!==b.size)throw Error('Fixture coverage changed');
  return [...a].flatMap(([key,before])=>{
    const after=b.get(key);
    if(!after||before.n!==after.n||JSON.stringify(before.expected)!==JSON.stringify(after.expected))throw Error('Fixture samples differ');
    return after.errors>before.errors?[{id:before.id,dimension:before.dimension,expected:before.expected,
      beforeErrors:before.errors,afterErrors:after.errors,runs:before.n}]:[];
  });
}
