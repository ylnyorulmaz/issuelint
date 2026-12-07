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
      <For each={props.data.gates}>{(gate,index) => {
        const note = () => props.explanations?.[gate.dimension];
        const heading = () => <>
          <span class="quick-scan-index">{String(index()+1).padStart(2,'0')}</span>
          <strong>{LABELS[gate.dimension]}</strong>
          <span class={'quick-scan-mark '+(gate.assessment==='gap'?'issue':'pass')}
            role="img" aria-label={gate.assessment==='gap'?'Potential issue':
              gate.assessment==='not_applicable'?'Not applicable — no issue flagged':'No issue flagged'}>
            {gate.assessment==='gap'?'✕':'✓'}
          </span>
        </>;
        return <li>{props.detailed
          ? <details class="scan-disclosure">
              <summary class="quick-scan-row">{heading()}<span class="scan-chevron" aria-hidden="true">⌄</span></summary>
              <div class="scan-detail">
                <p>{note()?.reason ?? 'Explanation unavailable. Select Analyze v2 to retry.'}</p>
                {note()?.evidence && <p><strong>Source evidence</strong> <q>{note()?.evidence}</q></p>}
                {note()?.question && <p><strong>Clarify</strong> {note()?.question}</p>}
                {note()?.fix && <p><strong>Suggested fix</strong> {note()?.fix}</p>}
              </div>
            </details>
          : <div class="quick-scan-row">{heading()}</div>}</li>;
      }}</For>
    </ol>
    {props.detailed && props.explanations && flagged() > 0 && <details class="decision-compact-prioritized">
      <summary>Prioritized issues ({flagged()})</summary>
      <For each={props.data.gates.filter(g => g.assessment === 'gap').sort((a,b) =>
        Number(props.explanations?.[b.dimension].priority === 'high') - Number(props.explanations?.[a.dimension].priority === 'high'))}>
        {gate => <div class="decision-prioritized-item"><strong>{LABELS[gate.dimension]}</strong>
          <p>{props.explanations?.[gate.dimension].fix || props.explanations?.[gate.dimension].reason}</p></div>}
      </For>
    </details>}
    <p class="quick-scan-note">✓ means no issue flagged or not applicable. ✕ means a potential issue. Analyze v2 explains these same decisions.</p>
  </section>;
}
