import { createSignal, For, Show, onMount, onCleanup } from 'solid-js';
import { render } from 'solid-js/web';
import { analyze, blank, examples, type Task, type TaskType, type Domain } from './analyzer';
import { DOMAINS, taskTypesForArea, taskTypeForArea } from './task-taxonomy';
import { analyzeLive, explainScanLive, analyzeQuickScanLive, getHealth, ApiError, type ApiAnalysis, type ScanExplanations, type ApiQuickScanResult, type ApiFinding } from './api';
import './style.css';
// Archived design preserved in src/styles.neobrutalist.css; inactive during minimalist-only beta.
import './styles.minimalist.css';
// Legacy visual theme choices are retained in src/design-theme.ts; no longer shown or applied.
import { readAppearance, saveAppearance, type Appearance } from './appearance';
import { SectionIndex, FindingMark, ScreenLabel } from './components/Constructivist';
import { prepareReviewTask, reviewTextLength, reviewInputValid } from './review-task';
import { analyticsConfigured, readAnalyticsConsent, saveAnalyticsConsent, enableAnalytics, trackAnalyticsEvent, type AnalyticsConsent } from './analytics';
import './styles.entry.css';
import './styles.review-loading.css';
import { ReviewLoading } from './components/ReviewLoading';
import { ReviewBrandAnimation, ReviewWaitGuidance } from './components/ReviewWaitGuidance';
import { QuickScanScorecard } from './components/QuickScanScorecard';
import { FeedbackPrompt } from './components/FeedbackPrompt';
import { recordCompletedLint } from './feedback';
import './styles.feedback.css';
import { AdminStation } from './components/AdminStation';
import './styles.admin.css';
import './styles.appearance.css';
import './styles.decision.css';
import './styles.readability.css';
import './styles.decision-compact.css';
import './styles.review-wait.css';
import './styles.quick-scan.css';
import './styles.task-export.css';
import './styles.legal-consent.css';
import { CopyTaskText, TaskShareActions } from './components/TaskShareActions';
import { readRememberedPreviewCode, rememberPreviewCode, forgetPreviewCode } from './preview-access';
import { logClient, newRequestId, reportClientFailure, failureCategory, type ClientStage } from './diagnostics';


type Mode = 'live' | 'demo' | 'basic';
type View = {
  mode: Mode;
  status: 'ready' | 'needs_clarification' | 'blocked' | 'not_scored';
  score: number | null;
  summary: string;
  findings: (ApiFinding | { kind: ApiFinding['kind']; title: string; detail: string; question?: string; evidence?: string[]; severity?: ApiFinding['severity'] })[];
  draft: string;
  rewriteStatus?: ApiAnalysis['rewriteStatus'];
  reviewContext?: ApiAnalysis['reviewContext'];
  reviewCoverage?: ApiAnalysis['reviewCoverage'];
};
function displayStatus(status: View['status']): string {
  return ({ ready: 'Ready to work', needs_clarification: 'Needs clarification', blocked: 'Blocked — resolve first', not_scored: 'Basic review' })[status];
}
function fromLive(a: ApiAnalysis): View {
  return { mode: 'live', score: null, status: a.status, summary: a.summary, findings: a.findings, draft: a.suggestedRewrite, rewriteStatus: a.rewriteStatus,
    reviewContext: a.reviewContext, reviewCoverage: a.reviewCoverage };
}
function fromDemo(task: Task): View {
  const a = analyze(task);
  return { mode: a.mode, score: a.score, status: 'not_scored', summary: a.summary, findings: a.findings, draft: a.draft };
}

function App() {
  const [task, setTask] = createSignal<Task>(blank());
  const [result, setResult] = createSignal<View | null>(null);
  const [explanations, setExplanations] = createSignal<ScanExplanations | null>(null);
  const [quickResult, setQuickResult] = createSignal<ApiQuickScanResult | null>(null);
  const [feedbackLintCount, setFeedbackLintCount] = createSignal<number | null>(null);
  const [decisionConfigured, setDecisionConfigured] = createSignal(false);
  const [activePipeline, setActivePipeline] = createSignal<'ai'|'decision'|'quick'>('quick');
  const [error, setError] = createSignal('');
  const [loading, setLoading] = createSignal(false);
  const [legalAccepted, setLegalAccepted] = createSignal(false);
  const [available, setAvailable] = createSignal<'checking' | 'private' | 'demo'>('checking');
  const [accessCode, setAccessCode] = createSignal(readRememberedPreviewCode());
  const [details, setDetails] = createSignal(false);
  const [entryMode, setEntryMode] = createSignal<'paste' | 'build'>('paste');
  const [tab, setTab] = createSignal<'findings' | 'draft'>('findings');
  const [selected, setSelected] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  const [dark, setDark] = createSignal(readAppearance() === 'dark');
  const [analyticsConsent, setAnalyticsConsent] = createSignal<AnalyticsConsent>(readAnalyticsConsent());
  const [showPrivacyChoices, setShowPrivacyChoices] = createSignal(false);
  let requestController: AbortController | undefined;
  let requestTimeout: ReturnType<typeof setTimeout> | undefined;
  let activeRequestId: string | undefined;

  onMount(() => {
    if (analyticsConfigured && analyticsConsent() === 'accepted') enableAnalytics();
    let active = true;
    const onError = () => reportClientFailure('ui_error','client',accessCode().trim(),newRequestId());
    const onRejection = () => reportClientFailure('unhandled_rejection','client',accessCode().trim(),newRequestId());
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    const healthId = newRequestId();
    getHealth(healthId).then(health => {
      if (active) {
        setAvailable(health.aiEnabled && health.aiBindingConfigured ? 'private' : 'demo');
        setDecisionConfigured(health.decisionConfigured);
        logClient('info', 'health_checked', {requestId:healthId,status:200,stage:'health'});
      }
    }).catch(cause => {
      if (active) {
        setAvailable('demo');
        reportClientFailure('health_failed',failureCategory(cause),accessCode().trim(),cause instanceof ApiError ? cause.requestId : healthId,cause instanceof ApiError ? cause.status : 0,0,'health');
      }
    });
    onCleanup(() => {
      active = false;
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      requestController?.abort(); if (requestTimeout) clearTimeout(requestTimeout);
    });
  });

  function chooseAppearance(next: Appearance) {
    if (dark() === (next === 'dark')) return;
    setDark(next === 'dark');
    saveAppearance(next);
    trackAnalyticsEvent('theme_changed');
  }
  function chooseAnalyticsConsent(value: 'accepted' | 'declined') {
    const previouslyAccepted = analyticsConsent() === 'accepted';
    saveAnalyticsConsent(value);
    setAnalyticsConsent(value);
    setShowPrivacyChoices(false);
    if (value === 'accepted') enableAnalytics();
    else {
      // Scripts already loaded cannot be undone. Reload immediately with tracking disabled.
      const w = window as Window & { clarity?: (...args: unknown[]) => void };
      w.clarity?.('consentv2', { ad_Storage: 'denied', analytics_Storage: 'denied' });
      if (previouslyAccepted) window.location.reload();
    }
  }

  function onLintCompleted() {
    // Exactly one call for each successful result (including the local demo).
    // Never reads or serializes the user's task text.
    const state = recordCompletedLint();
    if (state.showPrompt) setFeedbackLintCount(state.sessionLintCount);
  }

  function revealResults() {
    // The result panel is beneath the form on phones/tablets.
    if (window.matchMedia('(max-width: 900px)').matches) {
      window.setTimeout(() => document.getElementById('results')?.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      }), 80);
    }
  }
  function cancelRequest() {
    if (requestController && activeRequestId)
      logClient('info','review_cancelled',{requestId:activeRequestId});
    requestController?.abort();
    activeRequestId = undefined;
    requestController = undefined;
    if (requestTimeout) clearTimeout(requestTimeout);
    requestTimeout = undefined;
    setLoading(false);
  }
  function chooseEntryMode(mode: 'paste' | 'build') {
    if (entryMode() === mode || loading()) return;
    cancelRequest(); setEntryMode(mode); setDetails(false); setResult(null); setError(''); setCopied(false);
  }
  function edit<K extends keyof Task>(key: K, value: Task[K]) {
    cancelRequest();
    setTask(t => {
      const next = { ...t, [key]: value };
      return key === 'domain' ? { ...next, type: taskTypeForArea(next.domain, next.type) } : next;
    });
    setResult(null); setExplanations(null); setQuickResult(null); setError(''); setSelected(null); setCopied(false);
  }
  function reviewInput() {
    const exampleId = selected();
    return exampleId ? { exampleId } : prepareReviewTask(task());
  }
  function load(id: string) {
    const example = examples.find(e => e.id === id);
    if (!example) return;
    cancelRequest();
    setTask({ ...example.task }); setEntryMode('paste'); setResult(null); setExplanations(null); setQuickResult(null); setError('');
    setSelected(id); setTab('findings'); setCopied(false);
    trackAnalyticsEvent('example_loaded');
    document.getElementById('analyze')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function reset() {
    cancelRequest(); setTask(blank()); setResult(null); setExplanations(null); setQuickResult(null); setError(''); setSelected(null);
    setDetails(false); setCopied(false);
  }
  function reviewDemo() {
    cancelRequest();
    setError(''); setTab('findings'); setCopied(false); setExplanations(null); setQuickResult(null);
    setResult(fromDemo(prepareReviewTask(task())));
    onLintCompleted();
    trackAnalyticsEvent('review_completed');
    revealResults();
  }
  async function runAI() {
    if (!legalAccepted() || loading() || !reviewInputValid(task())) return;
    if (available() !== 'private') {
      reviewDemo();
      return;
    }
    if (!accessCode().trim()) {
      setError('AI is in private preview. Enter your access code or use the demo review.');
      return;
    }
    setError(''); setResult(null); setExplanations(null); setQuickResult(null); setActivePipeline('ai'); setLoading(true); setCopied(false);
    trackAnalyticsEvent('review_started');
    setTab('findings');
    revealResults();
    const controller = new AbortController();
    const requestId = newRequestId();
    const started = Date.now();
    activeRequestId = requestId;
    requestController = controller;
    requestTimeout = setTimeout(() => controller.abort(new DOMException('Deadline exceeded','TimeoutError')), 180000);
    try {
      const output = await analyzeLive(prepareReviewTask(task()), accessCode().trim(), controller.signal, requestId);
      if (requestController === controller) {
        setResult(fromLive(output));
        onLintCompleted();
        logClient('info','review_finished',{requestId,durationMs:Date.now()-started});
        trackAnalyticsEvent('review_completed');
        revealResults();
      }
    } catch (cause) {
      if (requestController !== controller) return;
      const message = cause instanceof ApiError ? cause.message :
        controller.signal.aborted ? 'Analysis timed out. Please retry.' : 'Network error. Check your connection and retry.';
      setError(message);
      const category = failureCategory(cause,controller.signal);
      reportClientFailure('review_failed',category,accessCode().trim(),
        cause instanceof ApiError ? cause.requestId : requestId,
        cause instanceof ApiError ? cause.status : 0,Date.now()-started,'original');
      trackAnalyticsEvent('review_failed');
      revealResults();
    } finally {
      if (requestController === controller) {
        requestController = undefined;
        activeRequestId = undefined;
        if (requestTimeout) clearTimeout(requestTimeout);
        requestTimeout = undefined;
        setLoading(false);
      }
    }
  }
  function runDecision() { return showScan('decision'); }
  function runQuickScan() { return showScan('quick'); }

  async function showScan(view: 'quick' | 'decision') {
    if(!legalAccepted()||loading()||!reviewInputValid(task()))return;
    if(available()!=='private'||!decisionConfigured()) {
      setError('Quick Scan requires Gemini Decision 1 to be enabled.');
      return;
    }
    if(!selected() && !accessCode().trim()) {
      setError('Enter your private preview access code to run Quick Scan.');
      return;
    }
    setError('');setResult(null);setActivePipeline(view);
    if (quickResult() && (view === 'quick' || (explanations() && !Object.values(explanations()!).some(note=>note.unavailable)))) {
      revealResults();
      return;
    }
    setLoading(true);setCopied(false);setTab('findings');
    trackAnalyticsEvent('review_started');revealResults();
    const controller=new AbortController();
    const requestId=newRequestId();
    const started=Date.now();
    requestController=controller;activeRequestId=requestId;
    requestTimeout=setTimeout(()=>controller.abort(new DOMException('Deadline exceeded','TimeoutError')),view === 'quick' ? 60000 : 180000);
    logClient('info','quick_scan_started',{requestId,stage:'quick_scan'});
    let stage: ClientStage = 'quick_scan';
    let stageId = requestId;
    let stageStarted = started;
    try {
      const input = reviewInput();
      let scan = quickResult();
      if (!scan) {
        scan = await analyzeQuickScanLive(input, accessCode().trim(), controller.signal, requestId);
        if (requestController !== controller) return;
        setQuickResult(scan);
        onLintCompleted();
        trackAnalyticsEvent('review_completed');
      }
      if (view === 'decision') {
        stage = 'explanation';
        stageId = newRequestId();
        stageStarted = Date.now();
        const notes = await explainScanLive(input, scan, accessCode().trim(), controller.signal, stageId);
        if (requestController !== controller) return;
        const previous = explanations();
        const merged = Object.fromEntries(Object.entries(notes).map(([dimension, note]) => {
          const old = previous?.[dimension as keyof ScanExplanations];
          return [dimension, note.unavailable && old && !old.unavailable ? old : note];
        })) as ScanExplanations;
        setExplanations(merged);
        if (Object.values(merged).some(note=>note.unavailable)) {
          setError('Some explanations are unavailable. Valid explanations are retained. Retry Detailed Analysis for the missing details.');
          reportClientFailure('review_failed','invalid_response',accessCode().trim(),stageId,200,Date.now()-stageStarted,stage);
        }
      }
      revealResults();
    } catch(cause) {
      if(requestController!==controller)return;
      const message=cause instanceof ApiError?cause.message:
        controller.signal.aborted?'Request timed out. Retry.':'Request failed. Please retry.';
      setError(message);
      const category=failureCategory(cause,controller.signal);
      reportClientFailure('review_failed',category,accessCode().trim(),
        cause instanceof ApiError?cause.requestId:stageId,
        cause instanceof ApiError?cause.status:0,Date.now()-stageStarted,stage);
      trackAnalyticsEvent('review_failed');revealResults();
    } finally {
      if(requestController===controller) {
        requestController=undefined;activeRequestId=undefined;
        if(requestTimeout)clearTimeout(requestTimeout);
        requestTimeout=undefined;setLoading(false);
      }
    }
  }

  async function copy() {
    const output = result();
    if (!output) return;
    try { await navigator.clipboard.writeText(output.draft); setCopied(true); setError(''); }
    catch {
      setError('Clipboard access failed. Select the text in the draft panel to copy manually.');
      reportClientFailure('copy_failed','client',accessCode().trim(),newRequestId(),0,0,'clipboard');
    }
  }
  const totalLength = () => reviewTextLength(task());
  const inputValid = () => legalAccepted() && reviewInputValid(task());

  return <div class="app" data-theme={dark() ? 'dark' : 'light'} data-design="minimalist">
    <header class="header site-header"><div class="header-inner site-header-inner">
      <a class="brand site-header-brand" href="/" aria-label="IssueLint home"><img class="brand-logo" src={dark() ? "/brand/logo-dark.webp" : "/brand/logo-light.webp"} alt="" width="480" height="92" decoding="async"/></a>
      <nav class="site-header-nav" aria-label="Primary"><a href="/#analyze" class="nav-current" aria-current="page">01 / Analyze</a><a href="/#examples">02 / Examples</a><a href="/#guide">03 / Process</a><a href="/about/">04 / About</a><a href="/blog/">05 / Blog</a></nav>
      <div class="header-right site-header-right">
        <div class="appearance-switcher" role="group" aria-label="Choose light or dark appearance">
          <span class="appearance-switcher-caption" aria-hidden="true">MODE</span>
          <button class="appearance-option" type="button" aria-pressed={!dark()} onClick={() => chooseAppearance('light')}>Light</button>
          <button class="appearance-option" type="button" aria-pressed={dark()} onClick={() => chooseAppearance('dark')}>Dark</button>
        </div>
      </div>
    </div></header>

    <main id="top">
    <section class="entry-intro" aria-label="Start reviewing a task">
      <div>
        <span class="entry-eyebrow">THE SECOND OPINION FOR EVERY TASK</span>
        <h1>Paste or build a task. Make it clear.</h1>
        <p>Review an existing request or build one from scratch. Find gaps before work begins.</p>
      </div>
      <a class="entry-example-link" href="#examples">Need an example? <span aria-hidden="true">↗</span></a>
    </section>

    <section id="analyze" class="workspace" aria-label="Task analyzer">
      <div class="card input-card" data-clarity-mask="true">
        <div class="card-intro"><span class="intro-icon">01</span><div><h2>Review your task</h2><p>{entryMode() === 'paste' ? 'Paste any existing request for a second opinion.' : 'Create a clear task from a few useful details.'}</p></div><span class="panel-code">{entryMode() === 'paste' ? 'PASTE → REVIEW' : 'BUILD → REVIEW'}</span></div>
        <div class="availability" role="status">
          <span class={available() === 'private' ? 'status-dot active-dot' : 'status-dot'}/>
          <span>{available() === 'checking' ? 'Checking analysis availability…' :
            available() === 'private' ? 'AI review · private preview' : 'Demo review · AI not enabled'}</span>
        </div>
        <form onSubmit={e => { e.preventDefault(); void runQuickScan(); }}>
          <div class="input-mode-switch" role="group" aria-label="Choose task input method">
            <button type="button" aria-pressed={entryMode() === 'paste'} class={entryMode() === 'paste' ? 'active' : ''} disabled={loading()} onClick={() => chooseEntryMode('paste')}>Paste existing task</button>
            <button type="button" aria-pressed={entryMode() === 'build'} class={entryMode() === 'build' ? 'active' : ''} disabled={loading()} onClick={() => chooseEntryMode('build')}>Build a task</button>
          </div>
          <Show when={entryMode() === 'paste'} fallback={<div class="build-input">
            <div class="task-field-heading"><label for="title">Task, ticket, to-do or brief title <span class="optional-field">(optional)</span></label><CopyTaskText label="title" value={task().title ?? ''} disabled={loading()}/></div>
            <input id="title" value={task().title} maxLength={180} disabled={loading()} placeholder="e.g. Add dark mode to web and mobile" onInput={e => edit('title', e.currentTarget.value)}/>
            <div class="form-grid"><div><div class="task-field-heading"><label for="domain">Area</label><CopyTaskText label="area" value={task().domain ?? ''} disabled={loading()}/></div><select id="domain" value={task().domain} disabled={loading()} onChange={e => edit('domain', e.currentTarget.value as Domain)}><For each={DOMAINS}>{d => <option value={d}>{d}</option>}</For></select></div>
              <div><div class="task-field-heading"><label for="type">Task type</label><CopyTaskText label="task type" value={task().type ?? ''} disabled={loading()}/></div><select id="type" value={task().type} disabled={loading()} onChange={e => edit('type', e.currentTarget.value as TaskType)}><For each={taskTypesForArea(task().domain)}>{t => <option value={t} selected={task().type===t}>{t}</option>}</For></select></div></div>
            <div class="task-field-heading"><label for="description">What needs to be done? <span class="req">*</span></label><CopyTaskText label="description" value={task().description ?? ''} disabled={loading()}/></div>
            <textarea id="description" required rows={4} maxLength={6500} disabled={loading()} placeholder="Describe the requested work. A few sentences are enough." value={task().description} onInput={e => edit('description', e.currentTarget.value)}/>
            <div class="task-field-heading"><label for="scope">Scope / target audience <span class="optional-field">(optional)</span></label><CopyTaskText label="scope" value={task().scope ?? ''} disabled={loading()}/></div>
            <textarea id="scope" rows={2} maxLength={1000} disabled={loading()} placeholder="Which screens, users, work areas or deliverables are included?" value={task().scope ?? ''} onInput={e => edit('scope', e.currentTarget.value)}/>
            <div class="task-field-heading"><label for="outcome">Expected outcome <span class="optional-field">(optional)</span></label><CopyTaskText label="expected outcome" value={task().outcome ?? ''} disabled={loading()}/></div>
            <textarea id="outcome" rows={2} maxLength={1000} disabled={loading()} placeholder="What should be different when the task is complete?" value={task().outcome ?? ''} onInput={e => edit('outcome', e.currentTarget.value)}/>
            <div class="task-field-heading"><label for="references">References <span class="optional-field">(optional)</span></label><CopyTaskText label="references" value={task().references ?? ''} disabled={loading()}/></div>
            <input id="references" maxLength={1000} disabled={loading()} placeholder="Figma, docs, ticket links or names" value={task().references ?? ''} onInput={e => edit('references', e.currentTarget.value)}/>
            <p class="build-hint">Only describe what you know. IssueLint will ask about missing decisions instead of inventing them.</p>
          </div>}>
            <label for="title">Task, ticket, to-do or brief title <span class="optional-field">(optional)</span></label>
            <input id="title" value={task().title} maxLength={180} disabled={loading()} autocomplete="off" placeholder="Optional — first line used if left blank" onInput={e => edit('title', e.currentTarget.value)}/>
            <label for="description">Paste your task, ticket or brief <span class="req">*</span></label>
            <textarea id="description" required rows={5} maxLength={6500} disabled={loading()} placeholder="Paste a Jira or GitHub ticket, meeting note, sales request, marketing brief… or describe the work in your own words." value={task().description} onInput={e => edit('description', e.currentTarget.value)}/>
            <div class="paste-helper"><span>Any team. Any tool. Plain text is enough.</span><span>Ctrl / ⌘ + V</span></div>
          </Show>
          <div class="counter" classList={{ 'over-budget': totalLength() > 8000 }}>{totalLength().toLocaleString()} / 8,000 characters</div>
          <Show when={available() === 'private' && !selected()}>
            <div class="preview-code"><label for="preview-code">Private AI access code</label>
              <input id="preview-code" type="password" autocomplete="off" value={accessCode()} placeholder="Enter once — remembered on this browser" onInput={e => { const code = e.currentTarget.value; setAccessCode(code); rememberPreviewCode(code); setError(''); }}/>
              <div class="preview-code-footer">
                <p>{accessCode().trim() ? 'Code remembered in this browser for testing.' : 'Enter a code once; it will be prefilled next time.'}</p>
                <button type="button" disabled={!accessCode()} onClick={() => { forgetPreviewCode(); setAccessCode(''); setError(''); }}>Forget code</button>
              </div>
            </div>
          </Show>
          <Show when={error()}><div class="api-error" role="alert">{error()}</div></Show>
          <div class="legal-consent">
            <div class="legal-consent-row">
              <input id="legal-accepted" name="legal-accepted" type="checkbox" required checked={legalAccepted()} disabled={loading()} onChange={e => setLegalAccepted(e.currentTarget.checked)} aria-describedby="legal-consent-help"/>
              <div><label for="legal-accepted">I agree to the Terms of Service and acknowledge the Privacy Policy. <span class="req">*</span></label>
                <a href="/legal/#terms" target="_blank" rel="noopener noreferrer">Terms of Service</a><span aria-hidden="true"> · </span><a href="/legal/#privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
              </div>
            </div>
            <p id="legal-consent-help">Required before analysis. Task content is sent to external AI providers. Do not submit confidential or personal data. Optional analytics consent is separate.</p>
          </div>
          <div class="actions primary-actions">
            <button class="primary" type="submit" disabled={!inputValid() || loading() || available()!=='private' || !decisionConfigured()}
              title={decisionConfigured()?'Gemini Decision 1 only · quick 11-check screening':'Gemini Decision 1 is not configured'}>
              {loading() && activePipeline()==='quick' ? '◌  Scanning…' : '✦  Quick Scan'} <span>→</span>
            </button>
            <Show when={available() === 'private'}>
              <button class="decision-action" type="button" disabled={!inputValid() || loading() || !decisionConfigured()}
                title={decisionConfigured() ? 'Gemini Decision 1: 11-Gate classification' : 'Requires GEMINI_API_KEY in Cloudflare Worker secrets'}
                onClick={() => void runDecision()}>◇ Detailed Analysis</button>
            </Show>
            <button class="reset" type="button" disabled={loading()} onClick={reset} aria-label="Clear task">↺</button>
          </div>
          <Show when={available() === 'private' && !decisionConfigured()}>
            <p class="decision-setup-note">Decision v2 is awaiting GEMINI_API_KEY in Cloudflare Worker secrets; the original AI review remains available.</p>
          </Show>
          <button type="button" class="disclosure details-disclosure" aria-expanded={details()} onClick={() => setDetails(!details())}>
            <span><b>{details() ? 'Hide additional fields' : entryMode() === 'paste' ? 'Add type, area or context (optional)' : 'Add acceptance criteria or constraints (optional)'}</b><small>Add known details only. Missing fields are not automatically failures.</small></span><span class="plus">{details() ? '−' : '+'}</span>
          </button>
          <Show when={details()}><div class="extra">
            <Show when={entryMode() === 'paste'}>
              <div class="form-grid"><div><label for="domain">Area</label><select id="domain" value={task().domain} disabled={loading()} onChange={e => edit('domain', e.currentTarget.value as Domain)}><For each={DOMAINS}>{d => <option value={d}>{d}</option>}</For></select></div>
              <div><label for="type">Task type</label><select id="type" value={task().type} disabled={loading()} onChange={e => edit('type', e.currentTarget.value as TaskType)}><For each={taskTypesForArea(task().domain)}>{t => <option value={t} selected={task().type===t}>{t}</option>}</For></select></div></div>
              <label for="scope">Scope / target audience <span class="optional-field">(optional)</span></label>
              <textarea id="scope" rows={2} maxLength={1000} disabled={loading()} value={task().scope ?? ''} onInput={e => edit('scope', e.currentTarget.value)}/>
              <label for="outcome">Expected outcome <span class="optional-field">(optional)</span></label>
              <textarea id="outcome" rows={2} maxLength={1000} disabled={loading()} value={task().outcome ?? ''} onInput={e => edit('outcome', e.currentTarget.value)}/>
              <label for="references">References <span class="optional-field">(optional)</span></label>
              <input id="references" maxLength={1000} disabled={loading()} placeholder="Related documents or links" value={task().references ?? ''} onInput={e => edit('references', e.currentTarget.value)}/>
            </Show>
            <div class="task-field-heading"><label for="criteria">Completion / acceptance criteria</label><Show when={entryMode() === 'build'}><CopyTaskText label="acceptance criteria" value={task().criteria} disabled={loading()}/></Show></div><textarea id="criteria" rows={3} maxLength={1200} disabled={loading()} value={task().criteria} onInput={e => edit('criteria', e.currentTarget.value)}/>
            <div class="task-field-heading"><label for="context">Constraints and context</label><Show when={entryMode() === 'build'}><CopyTaskText label="constraints and context" value={task().context} disabled={loading()}/></Show></div><textarea id="context" rows={3} maxLength={1200} disabled={loading()} value={task().context} onInput={e => edit('context', e.currentTarget.value)}/>
            <button class="optional-analyze" type="submit" disabled={!inputValid() || loading() || available()!=='private' || !decisionConfigured()}>
              {loading() ? 'Scanning…' : 'Quick Scan →'}
            </button>
          </div></Show>
          <Show when={entryMode() === 'build'}><TaskShareActions task={task()} disabled={loading()}/></Show>
          <p class="privacy-note">Gemini Decision 1 screens the task once. Detailed Analysis sends the task and those decisions to Cloudflare Workers AI for explanations. The original AI + verifier remains available to internal tests.</p>
        </form>
      </div>

      <div class="card result-card" id="results" data-clarity-mask="true" aria-live="polite" aria-busy={loading()}>
        <div class="result-section-head"><ScreenLabel index="03">REVIEW / FINDINGS</ScreenLabel><span class="result-section-line" aria-hidden="true"/></div>
        <Show when={!loading()} fallback={activePipeline()==='decision'
          ? <div class="decision-loading" role="status"><ReviewBrandAnimation/><h2>Checking 11 quality dimensions…</h2><p>Preparing explanations for the same 11 Gemini decisions.</p><ReviewWaitGuidance/><button type="button" onClick={cancelRequest}>Cancel review</button></div>
          : activePipeline()==='quick'
          ? <div class="decision-loading" role="status"><ReviewBrandAnimation/><h2>Quick Scan in progress…</h2><p>Gemini is screening 11 dimensions. Usually a few seconds, depending on provider load. Keep this page open.</p><button type="button" onClick={cancelRequest}>Cancel scan</button></div>
          : <ReviewLoading onCancel={cancelRequest}/>}>
          <Show when={quickResult()}>{q => <QuickScanScorecard data={q()} detailed={activePipeline()==='decision'} explanations={explanations()}/>}</Show>
          <Show when={!quickResult()}>
          <Show when={result()} fallback={
            <Show when={error()} fallback={<div class="empty">
              <div class="empty-icon">↗</div><h2>AWAITING INPUT.</h2>
              <p>{available() === 'private' ? 'Run Quick Scan on an example or enter your access code for a custom task. Select Detailed Analysis to explain the same results.' : 'The AI preview is currently unavailable.'}</p>
              <button class="result-start" type="button" disabled={!inputValid() || loading() || available()!=='private' || !decisionConfigured()} onClick={() => void runQuickScan()}>
                Quick Scan →
              </button>
              <div class="empty-features"><div><i class="red"/> Missing details</div><div><i class="amber"/> Unclear requirements</div><div><i class="purple"/> Contradictions & next steps</div></div>
              <span class="note">Not analyzed · {available() === 'private' ? 'Private AI enabled' : 'Demo mode'}</span>
            </div>}>
              <div class="result-failure" role="alert">
                <span class="failure-icon">!</span><h2>Review not completed</h2><p>{error()}</p>
                <button class="result-start" type="button" disabled={!inputValid() || loading()} onClick={() => void (activePipeline()==='decision'?runDecision():activePipeline()==='quick'?runQuickScan():runAI())}>Try again →</button>
                <span>Nothing was analyzed successfully. Check the error message and retry.</span>
              </div>
            </Show>
          }>
            {a => <>
              <div class="result-top"><div><span class="kicker">ANALYSIS RESULTS</span><h2>{displayStatus(a().status)}</h2><p>{a().summary}</p></div>
                <span class="pill">{a().mode === 'live' ? 'AI review' : a().mode === 'demo' ? 'Prewritten demo' : 'Basic checks'}</span>
              </div>
              <div class="score-box"><div class={a().score === null ? 'no-score' : 'score'}>{a().score === null ? '—' : <><b>{a().score}</b><small>/100</small></>}</div>
                <div><strong>{a().findings.length} finding{a().findings.length === 1 ? '' : 's'}</strong><p>{a().mode === 'live'
                    ? (a().reviewCoverage?.checked ? a().reviewCoverage?.checked + ' checks assessed' : 'AI review') + ' · ' +
                      (a().reviewContext ? a().reviewContext?.domain + ' / ' + a().reviewContext?.type +
                      (a().reviewContext?.inferred ? ' (inferred)' : '') : 'Review findings') :
                  a().mode === 'demo' ? 'Illustrative score and prewritten findings' : 'Simple structural checks, not an AI analysis'}</p></div>
              </div>
              <div class="tabs" role="tablist" aria-label="Result views">
                <button type="button" role="tab" aria-selected={tab() === 'findings'} class={tab() === 'findings' ? 'active' : ''} onClick={() => setTab('findings')}>Findings</button>
                <button type="button" role="tab" aria-selected={tab() === 'draft'} class={tab() === 'draft' ? 'active' : ''} onClick={() => setTab('draft')}>Suggested draft</button>
              </div>
              <Show when={tab() === 'findings'} fallback={<div class="draft">
                <div class="draft-head"><strong>{
                  a().mode !== 'live' ? (a().mode === 'basic' ? 'Structured input copy' : 'Illustrative draft') :
                  a().rewriteStatus === 'rewritten' ? 'Improved task draft' :
                  a().rewriteStatus === 'clarification_draft' ? 'Clarification checklist' : 'Rewrite unavailable'
                }</strong>
                  <Show when={a().draft.trim().length > 0}>
                    <button type="button" onClick={() => void copy()}>{copied() ? '✓ Copied' : '▢ Copy'}</button>
                  </Show>
                </div>
                <Show when={a().draft.trim().length > 0} fallback={<div class="rewrite-unavailable">
                  No improved draft was generated. Your original text has not been presented as a rewrite. Review the findings to refine the task.
                </div>}>
                  <pre>{a().draft}</pre>
                  <p>{
                    a().mode === 'live' && a().rewriteStatus === 'clarification_draft'
                      ? 'The original task is preserved with outstanding questions. This is not an AI rewrite; resolve questions before execution.'
                      : a().mode === 'live'
                      ? 'AI-generated rewrite. Verify all details against the source. Unresolved questions are not confirmed requirements.'
                      : 'Illustrative or structural output. Verify before using.'
                  }</p>
                </Show>
              </div>}>
                <div class="findings"><Show when={a().findings.length === 0}><div class="no-findings">No issues identified. Verify the task details yourself before proceeding.</div></Show>
                  <For each={a().findings}>{f => <article class="finding"><FindingMark kind={f.kind}/><div class="finding-content">
                    <span class={'kind ' + f.kind}>{f.kind}{f.severity ? ' · ' + f.severity : ''}</span>
                    <h3>{f.title}</h3><p>{f.detail}</p>
                    <Show when={f.evidence?.length}><div class="evidence"><b>Evidence:</b><For each={f.evidence}>{quote => <q>{quote}</q>}</For></div></Show>
                    <Show when={f.question}><div class="question"><b>Clarify:</b> {f.question}</div></Show>
                  </div></article>}</For>
                </div><button type="button" class="draft-link" onClick={() => setTab('draft')}>View suggested draft →</button>
              </Show>
              <p class="disclaimer">{a().mode === 'live' ? 'AI can make mistakes. Check every finding against your original task.' :
                a().mode === 'demo' ? 'Example findings are prewritten and illustrative, not from a model.' :
                'Basic checks cannot detect semantic ambiguity or contradictions.'}</p>
            </>}
          </Show>
          </Show>
        </Show>
        <Show when={!loading() && (quickResult() || result()) && feedbackLintCount() !== null}>
          <FeedbackPrompt sessionLintCount={feedbackLintCount()!} onDone={() => setFeedbackLintCount(null)}/>
        </Show>
      </div>
    </section>

    <section id="examples" class="examples">
      <div class="section-heading"><div><SectionIndex number="04" label="Field exercises"/><h2>TEST THE SYSTEM.</h2></div><p>Three cases. Three domains. One standard: the work must be clear.</p></div>
      <div class="example-grid"><For each={examples}>{(ex, i) =>
      <button type="button" onClick={() => load(ex.id)} class={'example ' + (selected() === ex.id ? 'selected' : '')}><span class="example-number">0{i() + 1}</span><strong>{ex.label}</strong><p>{ex.task.description}</p><span class="example-link">Load example →</span></button>
    }</For></div></section>

    <section id="guide" class="guide"><SectionIndex number="05" label="The method"/><h2>FROM NOISE TO ACTION.</h2><div class="steps"><div><span>01</span><h3>Describe</h3><p>Enter a title, description, and type. Add context if it matters.</p></div><div><span>02</span><h3>Inspect</h3><p>Review questions, missing details, and possible conflicts.</p></div><div><span>03</span><h3>Refine</h3><p>Copy your improved task into whatever tool your team uses.</p></div></div><p class="disclaimer">Try a preset example without an access code. Custom tasks require private preview access.</p></section>
    </main>
    <footer class="site-footer" aria-label="IssueLint site footer">
      <div class="site-footer-inner">
        <div class="site-footer-intro">
          <a class="site-footer-logo" href="/" aria-label="IssueLint home">
            <img class="site-footer-logo-light" src="/brand/logo-light.webp" alt="IssueLint" width="480" height="92" loading="lazy"/>
            <img class="site-footer-logo-dark" src="/brand/logo-dark.webp" alt="" width="480" height="92" loading="lazy"/>
          </a>
          <p>A second opinion for every task. Make the work clear before it starts.</p>
          <span class="site-footer-tag">PLAIN TEXT IN · CLEARER WORK OUT</span>
        </div>
        <nav class="site-footer-nav" aria-label="Footer navigation">
          <div class="site-footer-col">
            <span class="site-footer-heading">Explore</span>
            <a href="/#analyze">Quick Scan</a>
            <a href="/#guide">How it works</a>
            <a href="/guides/how-to-write-a-clear-task/">Task writing guide</a>
            <a href="/blog/">Blog</a>
            <a href="/about/">About IssueLint</a>
            <a href="/legal/#terms">Terms of Service</a>
            <a href="/legal/#privacy">Privacy Policy</a>
          </div>
          <div class="site-footer-col">
            <span class="site-footer-heading">Get in touch</span>
            <a href="mailto:yorulmazyln@gmail.com">yorulmazyln@gmail.com</a>
            <a href="https://ylnyorulmaz.com" target="_blank" rel="noopener noreferrer">ylnyorulmaz.com <span aria-hidden="true">↗</span></a>
          </div>
        </nav>
      </div>
      <div class="site-footer-bottom">
        <span>© {new Date().getFullYear()} IssueLint. Built for clearer handoffs.</span>
        <span>Private AI preview · Human judgment still matters.</span>
        <Show when={analyticsConfigured}><button type="button" class="privacy-settings" onClick={() => setShowPrivacyChoices(true)}>Analytics preferences</button></Show>
      </div>
    </footer>
    <Show when={analyticsConfigured && (analyticsConsent() === 'unset' || showPrivacyChoices())}>
      <div class="consent-banner" role="region" aria-label="Optional analytics consent">
        <div><strong>Optional analytics</strong><p>Allow anonymous product usage metrics and masked Clarity session recordings? Your task text, results and access code are never sent as analytics events. No analytics scripts load unless you accept.</p></div>
        <div class="consent-actions">
          <button type="button" class="consent-decline" onClick={() => chooseAnalyticsConsent('declined')}>Decline</button>
          <button type="button" class="consent-accept" onClick={() => chooseAnalyticsConsent('accepted')}>Allow analytics</button>
        </div>
      </div>
    </Show>
  </div>;
}
// The admin test station is a separate private-data client view. Direct /admin
// navigation works via Cloudflare's SPA asset fallback, without touching V1/V2.
const isAdminRoute = /^\/admin\/?$/.test(window.location.pathname);
render(() => isAdminRoute ? <AdminStation/> : <App/>, document.getElementById('root')!);
