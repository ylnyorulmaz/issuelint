#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { humanQualityScore, QUALITY_WEIGHTS } from './decision-quality-metrics.mjs';
const [reportPath,ratingsPath,outputPath]=process.argv.slice(2);
if(!reportPath||!ratingsPath)throw Error('Usage: node --experimental-strip-types scripts/review-explanation-quality.mjs REPORT.json RATINGS.json [REVIEWED.json]');
const report=JSON.parse(await readFile(reportPath,'utf8'));
const rows=report.explanationRuns;
if(!Array.isArray(rows)||!rows.length||rows.length!==report.expectedExplanationRuns)throw Error('Incomplete live results');
const reviewHash=createHash('sha256').update(JSON.stringify(rows.map(({id,run,output})=>({id,run,output})))).digest('hex');
if(reviewHash!==report.explanationReviewHash)throw Error('Report output hash mismatch');
if(ratingsPath==='--template'){
  if(!outputPath)throw Error('Specify ratings output file');
  await writeFile(outputPath,JSON.stringify({reviewHash,ratings:rows.map(({id,run})=>({id,run,
    scores:Object.fromEntries(Object.keys(QUALITY_WEIGHTS).map(k=>[k,null])),criticalErrors:[],notes:''}))},null,2)+'\n',{mode:0o600});
}else{
  const review=JSON.parse(await readFile(ratingsPath,'utf8'));
  if(review.reviewHash!==reviewHash||!Array.isArray(review.ratings)||review.ratings.length!==rows.length)throw Error('Review must cover the exact live outputs');
  const map=new Map(review.ratings.map(r=>[r.id+':'+r.run,r]));
  const scored=rows.map(r=>{
    const rating=map.get(r.id+':'+r.run);
    if(!rating||!Array.isArray(rating.criticalErrors)||rating.criticalErrors.some(x=>typeof x!=='string'))throw Error('Incomplete rating');
    return {id:r.id,run:r.run,score:humanQualityScore(rating.scores),criticalErrors:rating.criticalErrors};
  });
  const average=scored.reduce((a,r)=>a+r.score,0)/scored.length;
  const criticalErrors=scored.reduce((a,r)=>a+r.criticalErrors.length,0);
  const result={average,criticalErrors,passed:average>=90&&criticalErrors===0&&rows.every(r=>r.score.valid),scored};
  report.explanationSummary.humanQuality=average;
  report.explanationSummary.semanticReview=result;
  console.log(JSON.stringify(result,null,2));
  if(outputPath)await writeFile(outputPath,JSON.stringify(report,null,2)+'\n',{mode:0o600});
  if(!result.passed)process.exitCode=1;
}
