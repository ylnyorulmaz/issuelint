import { For } from 'solid-js';
import type { ApiQuickScanResult, DecisionDimension, ScanExplanations } from '../api';

const LABELS: Record<DecisionDimension,string> = {
  contradictions:'Contradictions',
  actionability:'Actionability',
  scope:'Scope',
  granularity:'Granularity',
  behavior:'Behavior',
  completion:'Completion',
  outcome:'Outcome',
  references:'References',
  dependencies:'Dependencies',
  clarity:'Clarity',
  feasibility:'Feasibility',
};

/** Short Gemini-only screen. Not an independently audited full review. */
export function QuickScanScorecard(props: {data:ApiQuickScanResult; detailed?: boolean; explanations?: ScanExplanations | null}) {
  const flagged=()=>props.data.gates.filter(g=>g.assessment==='gap').length;
  return <section class="quick-scorecard" aria-label={props.detailed ? 'Analyze v2 result' : 'Quick Scan result'}>
    <div class="result-top">
      <div>
        <span class="kicker">{props.detailed ? 'ANALYZE V2 · GEMINI' : 'QUICK SCAN · GEMINI'}</span>
        <h2>11 quality checks</h2>
        <p>{flagged()===0 ? 'No issues flagged in this quick screen.' :
          flagged()+' dimension'+(flagged()===1?'':'s')+' flagged for attention.'}</p>
      </div>
      <span class="pill">{props.detailed ? 'Analyze v2' : 'Quick Scan'}</span>
    </div>
    <ol class="quick-scan-list" aria-label="Gemini screening checklist">
      <For each={props.data.gates}>{(gate,index)=>
        <li class="quick-scan-row">
          <span class="quick-scan-index">{String(index()+1).padStart(2,'0')}</span>
          <div><strong>{LABELS[gate.dimension]}</strong>
            {props.detailed && <p>{props.explanations?.[gate.dimension] ?? 'Explanation unavailable. Select Analyze v2 to retry.'}</p>}
          </div>
          <span class={'quick-scan-mark '+(gate.assessment==='gap'?'issue':'pass')}
            role="img" aria-label={gate.assessment==='gap'?'Potential issue':
              gate.assessment==='not_applicable'?'Not applicable — no issue flagged':'No issue flagged'}>
            {gate.assessment==='gap'?'✕':'✓'}
          </span>
        </li>
      }</For>
    </ol>
    <p class="quick-scan-note">✓ means no issue flagged or not applicable. ✕ means a potential issue. Analyze v2 explains these same decisions.</p>
  </section>;
}
