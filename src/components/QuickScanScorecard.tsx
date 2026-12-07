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
  // Collapse only identical suggested edits; distinct gate decisions remain visible.
  const prioritized = () => {
    const groups = new Map<string, { labels: string[]; fix: string; priority: string }>();
    for (const gate of props.data.gates.filter(g => g.assessment === 'gap')) {
      const note = props.explanations?.[gate.dimension];
      if (!note?.fix) continue;
      const key = note.fix.trim().replace(/\s+/g, ' ');
      const existing = groups.get(key);
      if (existing) {
        existing.labels.push(LABELS[gate.dimension]);
        if (note.priority === 'high') existing.priority = 'high';
      } else {
        groups.set(key, { labels: [LABELS[gate.dimension]], fix: note.fix, priority: note.priority });
      }
    }
    return [...groups.values()].sort((a,b) => Number(b.priority === 'high') - Number(a.priority === 'high'));
  };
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
          <span class={'quick-scan-mark '+(gate.assessment==='gap'?'issue':gate.assessment==='not_applicable'?'na':'pass')}
            aria-label={gate.assessment==='gap'?'Not OK':gate.assessment==='not_applicable'?'Not applicable':'OK'}>
            {gate.assessment==='gap'?'NOT OK':gate.assessment==='not_applicable'?'N/A':'OK'}
          </span>
          <span class="quick-scan-confidence" title="Gemini confidence in its selected label, not a guarantee of correctness">{(gate.confidence*100).toFixed(1)}%</span>
        </>;
        return <li>{props.detailed && gate.assessment==='gap'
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
    {props.detailed && props.explanations && prioritized().length > 0 && <details class="decision-compact-prioritized">
      <summary>Prioritized issues ({prioritized().length})</summary>
      <For each={prioritized()}>
        {issue => <div class="decision-prioritized-item"><strong>{issue.labels.join(' / ')}</strong>
          <p><strong>Suggested fix</strong> {issue.fix}</p></div>}
      </For>
    </details>}
    <p class="quick-scan-note">OK = no material issue. NOT OK = potential issue. N/A = not applicable. Percentages show Gemini's confidence in each decision. Analyze v2 explains only NOT OK results.</p>
  </section>;
}
