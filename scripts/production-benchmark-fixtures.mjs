import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { sensitivityCases } from '../eval/decision-sensitivity.mjs';
import { REVIEW_DIMENSIONS } from '../worker/review-v2.ts';

export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const DISPLAY_STATUSES = ['ok','not_ok','needs_review','not_applicable'];
const load = async name => JSON.parse(await readFile(new URL('../eval/'+name,import.meta.url),'utf8'));
export async function loadProductionFixtures() {
  const gold=await load('golden.json'), labels=await load('decision-golden-labels.json'), reg=await load('decision-regression.json');
  const fixtures=[...sensitivityCases,...gold.cases.map(c=>({id:'gold-'+c.id,task:c.task,expected:labels.cases[c.id].expected})),...reg.cases];
  if(fixtures.length!==116||new Set(fixtures.map(c=>c.id)).size!==116)throw Error('Frozen fixture count changed');
  const display=await load('decision-display-labels.json');
  if(display.version!==1 || Object.keys(display.cases).length!==fixtures.length)throw Error('Invalid display label dataset');
  for(const c of fixtures){
    const row=display.cases[c.id], expected=row?.expectedDisplay;
    if(!expected || !Object.keys(expected).length)throw Error('Missing display labels: '+c.id);
    if(Object.keys(c.expected).some(d=>!Object.hasOwn(expected,d)))throw Error('Dropped original labeled gate: '+c.id);
    for(const [d,v] of Object.entries(expected)){
      const alternatives=Array.isArray(v)?v:[v];
      if(!REVIEW_DIMENSIONS.includes(d)||!alternatives.length||new Set(alternatives).size!==alternatives.length||
        alternatives.some(x=>!DISPLAY_STATUSES.includes(x)))throw Error('Invalid display expectation: '+c.id+':'+d);
      if(JSON.stringify(v)!==JSON.stringify(c.expected[d]) && !row.rationale?.[d]?.trim())throw Error('Changed expectation requires rationale: '+c.id+':'+d);
    }
    if('expectedDisplay' in c.task || 'expected' in c.task)throw Error('Oracle in task input');
  }
  return {fixtures,fixtureHash:hash(fixtures),display,displayLabelHash:hash(display),expectedDisplayChecks:Object.values(display.cases).reduce((n,c)=>n+Object.keys(c.expectedDisplay).length,0)};
}
