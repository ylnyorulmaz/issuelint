import { For, createSignal, createUniqueId, onMount, onCleanup } from 'solid-js';
import { gateDisplayStatus, needsGateExplanation, originalGateLabel, GATE_STATUS_LABELS } from '../gate-status';
import { GATE_QUESTIONS } from '../gate-questions';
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

/** A separate interactive control: opening a hint never toggles the issue accordion. */
function GateHint(props: {dimension: DecisionDimension}) {
  const id = createUniqueId();
  const [hovered,setHovered] = createSignal(false);
  const [focused,setFocused] = createSignal(false);
  const [pinned,setPinned] = createSignal(false);
  const [dismissed,setDismissed] = createSignal(false);
  const visible = () => !dismissed() && (hovered() || focused() || pinned());
  let root!: HTMLSpanElement;
  const close = () => {setPinned(false);setDismissed(true);};
  onMount(() => {
    const outside = (event: PointerEvent) => {
      if (!root.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown',outside);
    onCleanup(()=>document.removeEventListener('pointerdown',outside));
  });
  return <span class="gate-hint" ref={root}
    onPointerEnter={event=>{if(event.pointerType==='mouse'){setHovered(true);setDismissed(false);}}}
    onPointerLeave={event=>{if(event.pointerType==='mouse')setHovered(false);}}>
    <button type="button" class="gate-hint-button" aria-label={'About '+LABELS[props.dimension]}
      aria-describedby={id} aria-expanded={visible()}
      onFocus={()=>{setFocused(true);setDismissed(false);}}
      onBlur={()=>{setFocused(false);setPinned(false);}}
      onClick={event=>{event.stopPropagation();if(pinned()&&!dismissed())close();else{setPinned(true);setDismissed(false);}}}
      onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();}}}>
      <svg class="gate-hint-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9.5"/>
        <path d="M12 11v5"/>
        <circle cx="12" cy="7.5" r=".9" fill="currentColor" stroke="none"/>
      </svg>
    </button>
    <span class="gate-hint-text" role="tooltip" id={id} hidden={!visible()}>{GATE_QUESTIONS[props.dimension]}</span>
  </span>;
}

/** Short Gemini-only screen. Not an independently audited full review. */
export function QuickScanScorecard(props: {data:ApiQuickScanResult; detailed?: boolean; explanations?: ScanExplanations | null}) {
  const flagged=()=>props.data.gates.filter(g=>gateDisplayStatus(g.assessment,g.confidence)==='issue').length;
  const reviewCount=()=>props.data.gates.filter(g=>gateDisplayStatus(g.assessment,g.confidence)==='review').length;
  // Collapse only identical suggested edits; distinct gate decisions remain visible.
  const prioritized = () => {
    const groups = new Map<string, { labels: string[]; fix: string; priority: string }>();
    for (const gate of props.data.gates.filter(g => gateDisplayStatus(g.assessment,g.confidence) === 'issue')) {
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
  return <section class="quick-scorecard" aria-label={props.detailed ? 'Detailed Analysis result' : 'Quick Scan result'}>
    <div class="result-top">
      <div>
        <span class="kicker">{props.detailed ? 'ANALYZE V2 · GEMINI' : 'QUICK SCAN · GEMINI'}</span>
        <h2>11 quality checks</h2>
        <p>{flagged()===0 && reviewCount()===0 ? 'No issues flagged in this quick screen.' :
          `${flagged()} ${flagged()===1?'issue':'issues'} · ${reviewCount()} need review`}</p>
      </div>
      <span class="pill">{props.detailed ? 'Detailed Analysis' : 'Quick Scan'}</span>
    </div>
    <ol class="quick-scan-list" aria-label="Gemini screening checklist">
      <For each={props.data.gates}>{(gate,index) => {
        const note = () => props.explanations?.[gate.dimension];
        const [expanded,setExpanded] = createSignal(false);
        const detailId = createUniqueId();
        const status = () => gateDisplayStatus(gate.assessment,gate.confidence);
        const canExpand = () => !!props.detailed && needsGateExplanation(gate.assessment,gate.confidence);
        const heading = () => <>
          <span class="quick-scan-index">{String(index()+1).padStart(2,'0')}</span>
          <span class="gate-name"><strong>{LABELS[gate.dimension]}</strong><GateHint dimension={gate.dimension}/></span>
          <span class={'quick-scan-mark '+status()}
            title={status()==='review'?'Gemini: '+originalGateLabel(gate.assessment)+' · confidence below 70%':undefined}>
            {GATE_STATUS_LABELS[status()]}
          </span>
          <span class="quick-scan-confidence" title="Gemini confidence in its selected label, not a guarantee of correctness">{(gate.confidence*100).toFixed(1)}%</span>
        </>;
        return <li>
          <div class="quick-scan-row" classList={{'has-details':canExpand()}}
            onClick={event=>{if(canExpand() && !(event.target as Element).closest('.gate-hint, button'))setExpanded(v=>!v);}}>
            {heading()}
            {canExpand() && <button type="button" class="scan-chevron scan-toggle" classList={{'is-expanded':expanded()}}
              aria-label={'Details for '+LABELS[gate.dimension]} aria-expanded={expanded()} aria-controls={detailId}
              onClick={event=>{event.stopPropagation();setExpanded(v=>!v);}}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>}
            {!canExpand() && <span class="scan-toggle-spacer" aria-hidden="true"/>}
          </div>
          {canExpand() && <div class="scan-detail" id={detailId} hidden={!expanded()}>
            {status()==='review' && <p class="scan-review-context">Gemini: {originalGateLabel(gate.assessment)} · {(gate.confidence*100).toFixed(1)}% confidence. A review is recommended, not a confirmed defect.</p>}
            <p>{note()?.reason ?? 'Explanation unavailable. Select Detailed Analysis to retry.'}</p>
            {note()?.evidence && <p><strong>Source evidence</strong> <q>{note()?.evidence}</q></p>}
            {note()?.question && <p><strong>Clarify</strong> {note()?.question}</p>}
            {note()?.fix && <p><strong>Suggested fix</strong> {note()?.fix}</p>}
          </div>}
        </li>;
      }}</For>
    </ol>
    {props.detailed && props.explanations && prioritized().length > 0 && <details class="decision-compact-prioritized">
      <summary>Prioritized issues ({prioritized().length})</summary>
      <For each={prioritized()}>
        {issue => <div class="decision-prioritized-item"><strong>{issue.labels.join(' / ')}</strong>
          <p><strong>Suggested fix</strong> {issue.fix}</p></div>}
      </For>
    </details>}
    <p class="quick-scan-note">OK = no material issue. NOT OK = potential issue. N/A = not applicable. Percentages show Gemini's confidence in each decision. NEEDS REVIEW = confidence below 70%; the original decision is preserved. Detailed Analysis explains NOT OK and NEEDS REVIEW.</p>
  </section>;
}
