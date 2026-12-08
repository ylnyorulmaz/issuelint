import { readFile, writeFile } from 'node:fs/promises';
import { loadProductionFixtures } from './production-benchmark-fixtures.mjs';
import { summarizeProduct, productMarkdown } from './product-quality-metrics.mjs';
import { summarizeDecisions, scoreDecision } from './decision-quality-metrics.mjs';
const source=process.argv[2];
if(!source)throw Error('Usage: node --experimental-strip-types scripts/rescore-production-benchmark.mjs <raw report.json>');
const {fixtures,fixtureHash,display,displayLabelHash,expectedDisplayChecks}=await loadProductionFixtures();
const raw=JSON.parse(await readFile(source,'utf8'));
if(raw.fixtureHash!==fixtureHash||raw.status!=='complete'||raw.decisionRuns.length!==fixtures.length||
  raw.errors.length!==0||raw.attempted!==fixtures.length||raw.endpoint!=='https://issuelint.com/api/quick-scan')throw Error('Complete matching production run required');
const byId=new Map(fixtures.map(c=>[c.id,c]));
const report={...raw,evaluationSource:'offline rescore of archived production Quick Scan responses (zero new API calls)',displayLabelHash,
  decisionRuns:raw.decisionRuns.map(r=>{const c=byId.get(r.id);if(!c)throw Error('Unknown case');return {...r,scored:scoreDecision(c,r.gates)};})};
report.decisionSummary=summarizeDecisions(report.decisionRuns);
report.productSummary=summarizeProduct(report.decisionRuns,display,expectedDisplayChecks);
if(report.productSummary.checks!==expectedDisplayChecks)throw Error('Incomplete display label coverage');
delete report.mismatches;
delete report.displayCounts;
await writeFile('production-quick-scan-results.json',JSON.stringify(report,null,2)+'\n',{mode:0o600});
await writeFile('production-quick-scan-report.md',productMarkdown(report));
const {cases,failures,...headline}=report.productSummary;
console.log('PRODUCT_RESCORE_SUMMARY '+JSON.stringify({status:report.status,successful:report.decisionRuns.length,productSummary:headline,failures}));
