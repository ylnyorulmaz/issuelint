import { needsGateExplanation } from './gate-status.ts';
import type { Task } from './analyzer';
import { newRequestId, safeRequestId, logClient } from './diagnostics.ts';

export type ApiFinding = {
  kind: 'missing' | 'ambiguity' | 'contradiction' | 'suggestion';
  severity: 'critical' | 'important' | 'suggestion';
  title: string;
  detail: string;
  evidence: string[];
  question: string;
};
export type ApiAnalysis = {
  status: 'ready' | 'needs_clarification' | 'blocked';
  summary: string;
  findings: ApiFinding[];
  suggestedRewrite: string;
  rewriteStatus: 'rewritten' | 'clarification_draft' | 'unavailable';
  reviewContext?: { domain: string; type: string; inferred: boolean };
  reviewCoverage?: { checked: number; gaps: number; reported: number };
};
export type LiveResponse = { mode: 'ai'; analyzed: true; analysis: ApiAnalysis };
export type DecisionAssessment = 'clear' | 'gap' | 'not_applicable';
export type DecisionDimension = 'contradictions' | 'actionability' | 'scope' | 'granularity' |
  'behavior' | 'completion' | 'outcome' | 'references' | 'dependencies' | 'clarity' | 'feasibility';
export type DecisionGate = {
  dimension: DecisionDimension;
  assessment: DecisionAssessment;
  confidence: number;
  probabilities: Record<DecisionAssessment, number>;
};
export type DecisionAuditCheck = {
  dimension: DecisionDimension;
  assessment: DecisionAssessment;
  reason: string;
  severity: ApiFinding['severity'];
  kind: ApiFinding['kind'];
  title: string;
  evidence: string[];
  question: string;
};
export type ApiDecisionAudit = {
  status: 'complete' | 'partial' | 'unavailable';
  unverified: DecisionDimension[];
  model: '@cf/openai/gpt-oss-120b';
  threshold: 0.85;
  selected: DecisionDimension[];
  checks: DecisionAuditCheck[];
  findings: ApiFinding[];
  durationMs: number;
  errorCategory?: 'upstream' | 'truncated' | 'invalid_response' | 'not_configured';
};
export type ApiDecisionResult = {
  model: 'gemini-decision-1';
  gates: DecisionGate[];
  checked: number;
  durationMs: number;
  audit: ApiDecisionAudit;
};
export type ApiQuickScanResult = {
  model: 'gemini-decision-1';
  checked: 11;
  durationMs: number;
  gates: { dimension: DecisionDimension; assessment: DecisionAssessment; confidence: number }[];
};
export type Health = { status: string; aiEnabled: boolean; aiBindingConfigured: boolean; decisionConfigured: boolean };

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId: string;
  constructor(code: string, message: string, status = 0, requestId = "unknown") {
    super(message);
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.name = 'ApiError';
  }
}
function object(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export async function getHealth(suppliedId?: string): Promise<Health> {
  const id = safeRequestId(suppliedId) ?? newRequestId();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException('Deadline exceeded','TimeoutError')), 6000);
  try {
    const response = await fetch('/api/health', { signal: controller.signal, cache: 'no-store', headers:{'X-Request-ID':id} });
    const requestId = safeRequestId(response.headers.get('X-Request-ID')) ?? id;
    if (!response.ok) throw new ApiError('HEALTH_UNAVAILABLE','Health endpoint unavailable.',response.status,requestId);
    let json: unknown;
    try { json = await response.json(); } catch { throw new ApiError('INVALID_RESPONSE','Unreadable health response.',response.status,requestId); }
    if (!object(json) || typeof json.aiEnabled !== 'boolean' || typeof json.aiBindingConfigured !== 'boolean') {
      throw new ApiError('INVALID_RESPONSE','Unexpected health response.',response.status,requestId);
    }
    return { status: String(json.status ?? 'unknown'), aiEnabled: json.aiEnabled, aiBindingConfigured: json.aiBindingConfigured,
      decisionConfigured: json.decisionConfigured === true };
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw new ApiError(controller.signal.aborted?'TIMEOUT':'NETWORK_ERROR','Health check unavailable.',0,id);
  } finally { clearTimeout(timeout); }
}

export async function analyzeLive(task: Task, token: string, signal: AbortSignal, suppliedId?: string): Promise<ApiAnalysis> {
  const id = safeRequestId(suppliedId) ?? newRequestId();
  const started = Date.now();
  logClient("info", "review_request", {requestId:id});
  let response: Response;
  try {
    response = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), 'X-Request-ID': id },
      body: JSON.stringify(task),
      signal,
      cache: 'no-store',
    });
  } catch {
    logClient("warn", signal.aborted ? "review_timeout" : "review_network_failed",
      {requestId:id, category: signal.aborted ? (signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled") : "network", durationMs:Date.now()-started});
    throw new ApiError(signal.aborted ? (signal.reason?.name === 'TimeoutError' ? 'TIMEOUT' : 'CANCELLED') : "NETWORK_ERROR",
      signal.aborted ? "Analysis timed out. Please retry." : "Network error. Check your connection and retry.",0,id);
  }
  const requestId = safeRequestId(response.headers.get('X-Request-ID')) ?? id;
  logClient(response.ok ? "info" : "warn", "review_http_response",
    {requestId,status:response.status,durationMs:Date.now()-started});
  let data: unknown;
  try { data = await response.json(); }
  catch { throw new ApiError('INVALID_RESPONSE', 'The server returned an unreadable response.', response.status, requestId); }
  if (!response.ok) {
    const body = object(data) ? data : {};
    const code = typeof body.error === 'string' ? body.error : 'REQUEST_FAILED';
    let message = typeof body.message === 'string' ? body.message : 'Analysis could not be completed.';
    if (code === 'PREVIEW_AUTH_MISCONFIGURED') message = 'The server preview code is not configured correctly. Set PREVIEW_TOKEN to at least 24 characters in Cloudflare and retry.';
    else if (response.status === 401) message = 'The private preview access code does not match the server code. Use Forget code, then enter the current PREVIEW_TOKEN value.';
    else if (response.status === 429) message = 'Too many requests. Try again later.';
    else if (response.status === 503) message = 'AI analysis is currently disabled. Demo review is still available.';
    else if (code === 'AI_TRUNCATED') message = 'The model did not finish its response. Please retry.';
    else if (code === 'AI_INVALID_RESPONSE') message = 'The model returned an incomplete review. Please retry.';
    else if (response.status >= 500) message = 'The AI service could not complete the analysis. Please retry.';
    throw new ApiError(code, message, response.status, requestId);
  }
  if (!object(data) || data.mode !== 'ai' || data.analyzed !== true || !object(data.analysis)) {
    throw new ApiError('INVALID_RESPONSE', 'The server returned an unexpected analysis.', response.status, requestId);
  }
  const a = data.analysis;
  if (!['ready','needs_clarification','blocked'].includes(String(a.status)) ||
      typeof a.summary !== 'string' || typeof a.suggestedRewrite !== 'string' ||
      !['rewritten', 'clarification_draft', 'unavailable'].includes(String(a.rewriteStatus)) || !Array.isArray(a.findings)) {
    throw new ApiError('INVALID_RESPONSE', 'The analysis did not match the expected format.', response.status, requestId);
  }
  const findings: ApiFinding[] = [];
  for (const raw of a.findings) {
    if (!object(raw) || !['missing','ambiguity','contradiction','suggestion'].includes(String(raw.kind)) ||
        !['critical','important','suggestion'].includes(String(raw.severity)) ||
        typeof raw.title !== 'string' || typeof raw.detail !== 'string' ||
        typeof raw.question !== 'string' || !Array.isArray(raw.evidence) ||
        raw.evidence.some((e: unknown) => typeof e !== 'string')) {
      throw new ApiError('INVALID_RESPONSE', 'The findings were malformed.', response.status, requestId);
    }
    findings.push(raw as ApiFinding);
  }
  const context = object(a.reviewContext) && typeof a.reviewContext.domain === 'string' &&
    typeof a.reviewContext.type === 'string' && typeof a.reviewContext.inferred === 'boolean'
    ? {domain:a.reviewContext.domain,type:a.reviewContext.type,inferred:a.reviewContext.inferred}
    : undefined;
  const coverage = object(a.reviewCoverage) &&
    [a.reviewCoverage.checked,a.reviewCoverage.gaps,a.reviewCoverage.reported].every(x=>typeof x==='number' && Number.isInteger(x) && x>=0)
    ? {checked:a.reviewCoverage.checked as number,gaps:a.reviewCoverage.gaps as number,reported:a.reviewCoverage.reported as number}
    : undefined;
  return { status: a.status as ApiAnalysis['status'], summary: a.summary, findings, suggestedRewrite: a.suggestedRewrite,
    rewriteStatus: a.rewriteStatus as ApiAnalysis['rewriteStatus'], reviewContext: context, reviewCoverage: coverage };
}


const DECISION_DIMENSIONS: DecisionDimension[] = [
  'contradictions','actionability','scope','granularity','behavior','completion',
  'outcome','references','dependencies','clarity','feasibility',
];
const DECISION_ASSESSMENTS: DecisionAssessment[] = ['clear','gap','not_applicable'];
const isProbability = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** Separate V2 transport; V1 analyzeLive and its output contract are unchanged. */
export async function analyzeDecisionLive(
  task: Task | { exampleId: string }, token: string, signal: AbortSignal, suppliedId?: string,
): Promise<ApiDecisionResult> {
  const id = safeRequestId(suppliedId) ?? newRequestId();
  const started = Date.now();
  logClient('info', 'decision_request', {requestId:id});
  let response: Response;
  try {
    response = await fetch('/api/analyze-v2', {
      method:'POST', cache:'no-store', signal,
      headers:{'Content-Type':'application/json',...(token ? {Authorization:'Bearer '+token} : {}),'X-Request-ID':id},
      body:JSON.stringify(task),
    });
  } catch {
    logClient('warn', signal.aborted ? 'decision_cancelled' : 'decision_network_failed',
      {requestId:id,category:signal.aborted?(signal.reason?.name==='TimeoutError'?'timeout':'cancelled'):'network',durationMs:Date.now()-started});
    throw new ApiError(signal.aborted ? (signal.reason?.name==='TimeoutError'?'TIMEOUT':'CANCELLED') : 'NETWORK_ERROR',
      signal.aborted ? 'Decision review cancelled.' : 'Network error. Please retry.',0,id);
  }
  const requestId = safeRequestId(response.headers.get('X-Request-ID')) ?? id;
  logClient(response.ok?'info':'warn','decision_http_response',
    {requestId,status:response.status,durationMs:Date.now()-started});
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new ApiError('INVALID_RESPONSE','Gemini returned an unreadable response.',response.status,requestId); }
  if (!response.ok) {
    const data = object(body) ? body : {};
    const code = typeof data.error==='string' ? data.error : 'DECISION_UNAVAILABLE';
    const msg = code==='DECISION_NOT_CONFIGURED' ?
      'Gemini Decision 1 is not configured. Add GEMINI_API_KEY to Cloudflare Worker secrets.' :
      response.status===401?'Private access code is missing or incorrect.' :
      response.status===429?'Too many requests. Try again later.' :
      code==='DECISION_RATE_LIMIT'?'Gemini rate limit reached. Try again later.' :
      response.status>=500?'Gemini Decision review is unavailable. Try again later.' :
      'Could not complete the Decision review.';
    throw new ApiError(code,msg,response.status,requestId);
  }
  if (!object(body) || body.mode!=='decision' || body.analyzed!==true || !object(body.decision))
    throw new ApiError('INVALID_RESPONSE','The server returned an invalid Decision review.',response.status,requestId);
  const d = body.decision;
  if (d.model!=='gemini-decision-1' || d.checked!==11 || !Array.isArray(d.gates) ||
      d.gates.length!==DECISION_DIMENSIONS.length || typeof d.durationMs!=='number' ||
      !Number.isFinite(d.durationMs) || d.durationMs<0)
    throw new ApiError('INVALID_RESPONSE','Incomplete Decision scorecard.',response.status,requestId);
  const gates: DecisionGate[] = [];
  const seen=new Set<string>();
  for (const entry of d.gates) {
    if (!object(entry) || typeof entry.dimension!=='string' ||
        !DECISION_DIMENSIONS.includes(entry.dimension as DecisionDimension) ||
        seen.has(entry.dimension) || !DECISION_ASSESSMENTS.includes(entry.assessment as DecisionAssessment) ||
        !isProbability(entry.confidence) || !object(entry.probabilities) ||
        Object.keys(entry.probabilities).length!==3 ||
        !DECISION_ASSESSMENTS.every(x=>isProbability((entry.probabilities as Record<string,unknown>)[x])))
      throw new ApiError('INVALID_RESPONSE','Malformed Decision gate.',response.status,requestId);
    seen.add(entry.dimension);
    const p=entry.probabilities;
    if (Math.abs((p.clear as number)+(p.gap as number)+(p.not_applicable as number)-1)>.02)
      throw new ApiError('INVALID_RESPONSE','Malformed Decision probabilities.',response.status,requestId);
    gates.push({
      dimension:entry.dimension as DecisionDimension,
      assessment:entry.assessment as DecisionAssessment,
      confidence:entry.confidence as number,
      probabilities:{
        clear:p.clear as number,gap:p.gap as number,not_applicable:p.not_applicable as number,
      },
    });
  }
  if (!object(d.audit)) throw new ApiError('INVALID_RESPONSE','Missing independent audit state.',response.status,requestId);
  const auditRaw=d.audit;
  // Runtime Array.isArray guards below validate these untrusted values before use.
  const auditChecks=auditRaw.checks as unknown[];
  const auditFindings=auditRaw.findings as unknown[];
  const expectedSelected=gates.filter(g=>g.probabilities.clear<0.85).map(g=>g.dimension);
  const fail=(): never => {throw new ApiError('INVALID_RESPONSE','Malformed independent audit.',response.status,requestId);};
  if (!['complete','partial','unavailable'].includes(String(auditRaw.status)) ||
      auditRaw.model!=='@cf/openai/gpt-oss-120b' || auditRaw.threshold!==0.85 ||
      !Array.isArray(auditRaw.selected) || auditRaw.selected.length!==expectedSelected.length ||
      auditRaw.selected.some((v,i)=>v!==expectedSelected[i]) ||
      !Array.isArray(auditRaw.unverified) ||
      !Array.isArray(auditChecks) || !Array.isArray(auditFindings) ||
      auditFindings.length>5 || typeof auditRaw.durationMs!=='number' ||
      !Number.isFinite(auditRaw.durationMs) || auditRaw.durationMs<0) fail();
  const status=auditRaw.status as ApiDecisionAudit['status'];
  const unverified=auditRaw.unverified as DecisionDimension[];
  if (new Set(unverified).size!==unverified.length ||
      unverified.some(v=>!expectedSelected.includes(v)) ||
      unverified.length+auditChecks.length!==expectedSelected.length ||
      (status==='complete' && unverified.length>0) ||
      (status==='partial' && (unverified.length===0 || auditChecks.length===0)) ||
      (status==='unavailable' && (auditChecks.length!==0 || auditFindings.length!==0 ||
        !['upstream','truncated','invalid_response','not_configured'].includes(String(auditRaw.errorCategory)))))
    fail();
  const verifiedDimensions=expectedSelected.filter(v=>!unverified.includes(v));
  const knownKinds=['missing','ambiguity','contradiction','suggestion'];
  const knownSeverities=['critical','important','suggestion'];
  const quoteValid=(value:unknown)=>Array.isArray(value) && value.length<=2 &&
    value.every(v=>typeof v==='string' && v.length<=260);
  const checkedAudits: DecisionAuditCheck[]=[];
  for (const [i,raw] of auditChecks.entries()) {
    const v=raw as Record<string,unknown>;
    if (!object(v) || v.dimension!==verifiedDimensions[i] ||
        !DECISION_ASSESSMENTS.includes(v.assessment as DecisionAssessment) ||
        typeof v.reason!=='string' || v.reason.trim().length<8 || v.reason.length>800 ||
        !knownKinds.includes(String(v.kind)) || !knownSeverities.includes(String(v.severity)) ||
        typeof v.title!=='string' || v.title.length>160 ||
        typeof v.question!=='string' || v.question.length>300 || !quoteValid(v.evidence)) fail();
    if (v.assessment==='gap' && ((v.title as string).trim().length<3 || (v.question as string).trim().length<8 ||
        (v.evidence as string[]).length===0 || (v.kind==='contradiction' && (v.evidence as string[]).length!==2))) fail();
    if (v.assessment!=='gap' && (v.title!=='' || v.question!=='' ||
        (v.evidence as string[]).length!==0)) fail();
    checkedAudits.push(v as DecisionAuditCheck);
  }
  const findings:ApiFinding[]=[];
  for (const raw of auditFindings) {
    const v=raw as Record<string,unknown>;
    if (!object(v) || !knownKinds.includes(String(v.kind)) ||
        !knownSeverities.includes(String(v.severity)) || typeof v.title!=='string' ||
        typeof v.detail!=='string' || typeof v.question!=='string' || !quoteValid(v.evidence)) fail();
    findings.push(v as ApiFinding);
  }
  const audit:ApiDecisionAudit={
    status,model:'@cf/openai/gpt-oss-120b',threshold:0.85,
    selected:expectedSelected,unverified,checks:checkedAudits,findings,durationMs:auditRaw.durationMs as number,
    ...(status==='unavailable'?{errorCategory:auditRaw.errorCategory as ApiDecisionAudit['errorCategory']}:{})
  };
  return {model:'gemini-decision-1',gates,checked:11,durationMs:d.durationMs as number,audit};
}


/** Gemini-only screening; no GPT-OSS audit or Original AI/SayGM invocation. */
export async function analyzeQuickScanLive(
  task: Task | { exampleId: string }, token: string, signal: AbortSignal, suppliedId?: string,
): Promise<ApiQuickScanResult> {
  const id = safeRequestId(suppliedId) ?? newRequestId();
  const started = Date.now();
  logClient('info','quick_scan_request',{requestId:id});
  let response: Response;
  try {
    response = await fetch('/api/quick-scan', {
      method:'POST',cache:'no-store',signal,
      headers:{'Content-Type':'application/json',...(token ? {Authorization:'Bearer '+token} : {}),'X-Request-ID':id},
      body:JSON.stringify(task),
    });
  } catch {
    logClient('warn',signal.aborted?'quick_scan_cancelled':'quick_scan_network_failed',
      {requestId:id,category:signal.aborted?'timeout':'network',durationMs:Date.now()-started});
    throw new ApiError(signal.aborted?(signal.reason?.name==='TimeoutError'?'TIMEOUT':'CANCELLED'):'NETWORK_ERROR',
      signal.aborted?'Quick Scan cancelled.':'Network error. Retry Quick Scan.',0,id);
  }
  const requestId=safeRequestId(response.headers.get('X-Request-ID'))??id;
  logClient(response.ok?'info':'warn','quick_scan_http_response',
    {requestId,status:response.status,durationMs:Date.now()-started});
  let payload: unknown;
  try {payload=await response.json();}
  catch {throw new ApiError('INVALID_RESPONSE','Unreadable Quick Scan response.',response.status,requestId);}
  if(!response.ok) {
    const err=object(payload)?payload:{};
    const code=typeof err.error==='string'?err.error:'QUICK_SCAN_UNAVAILABLE';
    const message=response.status===401?'Private access code is missing or incorrect.':
      code==='DECISION_NOT_CONFIGURED'?'Gemini Decision 1 is not configured.':
      code==='DECISION_RATE_LIMIT'?'Gemini rate limit reached. Try again later.':
      response.status===422?'The task input is invalid.':
      response.status===504?'Gemini timed out. Retry Quick Scan.':
      'Quick Scan could not complete. Please retry.';
    throw new ApiError(code,message,response.status,requestId);
  }
  if(!object(payload)||payload.mode!=='quick_scan'||payload.analyzed!==true||!object(payload.scan))
    throw new ApiError('INVALID_RESPONSE','Unexpected Quick Scan response.',response.status,requestId);
  const scan=payload.scan;
  if(scan.model!=='gemini-decision-1'||scan.checked!==11||
      typeof scan.durationMs!=='number'||!Number.isFinite(scan.durationMs)||scan.durationMs<0||
      !Array.isArray(scan.gates)||scan.gates.length!==DECISION_DIMENSIONS.length)
    throw new ApiError('INVALID_RESPONSE','Incomplete Quick Scan checklist.',response.status,requestId);
  const gates:ApiQuickScanResult['gates']=[];
  for(let i=0;i<DECISION_DIMENSIONS.length;i++) {
    const gate=scan.gates[i];
    if(!object(gate)||gate.dimension!==DECISION_DIMENSIONS[i]||
        !DECISION_ASSESSMENTS.includes(gate.assessment as DecisionAssessment)||
        !isProbability(gate.confidence)||Object.keys(gate).some(key=>key!=='dimension'&&key!=='assessment'&&key!=='confidence'))
      throw new ApiError('INVALID_RESPONSE','Malformed Quick Scan result.',response.status,requestId);
    gates.push({dimension:gate.dimension as DecisionDimension,assessment:gate.assessment as DecisionAssessment,confidence:gate.confidence as number});
  }
  return {model:'gemini-decision-1',checked:11,durationMs:scan.durationMs as number,gates};
}

export type ScanNote = { reason: string; evidence: string; question: string; fix: string; priority: string; unavailable?: boolean };
export type ScanExplanations = Record<DecisionDimension, ScanNote>;

export async function explainScanLive(input: Task | {exampleId: string}, scan: ApiQuickScanResult,
  token: string, signal: AbortSignal, suppliedId?: string): Promise<ScanExplanations> {
  const id = safeRequestId(suppliedId) ?? newRequestId();
  const started = Date.now();
  const gapKeys = scan.gates.filter(g=>needsGateExplanation(g.assessment,g.confidence)).map(g=>g.dimension);
  const emptyNote = {reason:'',evidence:'',question:'',fix:'',priority:'none'};
  if (!gapKeys.length) return Object.fromEntries(DECISION_DIMENSIONS.map(d=>[d,{...emptyNote}])) as ScanExplanations;
  logClient('info','explanation_request',{requestId:id});
  let response: Response;
  try {
    response = await fetch('/api/explain-scan', {
    method: 'POST', cache: 'no-store', signal,
    headers: {'Content-Type':'application/json', ...(token ? {Authorization:'Bearer '+token} : {}),
      'X-Scan-Assessments': scan.gates.map(gate => gate.assessment).join(','), 'X-Request-ID':id,
      ...(scan.gates.every(g=>isProbability(g.confidence)) ? {'X-Scan-Confidence':scan.gates.map(g=>g.confidence).join(',')} : {})},
    body: JSON.stringify(input),
    });
  } catch {
    const timeout = signal.aborted && signal.reason?.name === 'TimeoutError';
    const code = timeout ? 'TIMEOUT' : signal.aborted ? 'CANCELLED' : 'NETWORK_ERROR';
    throw new ApiError(code, timeout ? 'Explanation request timed out. Your screening results are retained.' :
      signal.aborted ? 'Explanation request cancelled.' : 'Network error. Retry Analyze v2; screening results are retained.',0,id);
  }
  const requestId = safeRequestId(response.headers.get('X-Request-ID')) ?? id;
  logClient(response.ok?'info':'warn','explanation_http_response',{requestId,status:response.status,durationMs:Date.now()-started});
  if (!response.ok) throw new ApiError(response.status===504?'TIMEOUT':'EXPLANATION_FAILED',
    response.status===504?'Explanation request timed out. Your screening results are retained.':response.status===401 ? 'Private access code is missing or incorrect.' :
    'Your screening results are available. Retry Analyze v2 for explanations.', response.status, requestId);
  let data;
  try { data = await response.json(); }
  catch { throw new ApiError('INVALID_RESPONSE','Unreadable explanation response.',response.status,requestId); }
  const notes = data?.explanations;
  const missing = data?.unavailable ?? [];
  if (!Array.isArray(missing) || missing.some(d => !gapKeys.includes(d)) ||
      new Set(missing).size !== missing.length || missing.length === gapKeys.length ||
      !object(notes) || !gapKeys.every(d => missing.includes(d) ||
        (typeof notes[d] === 'string' && (notes[d] as string).trim())))
    throw new ApiError('INVALID_RESPONSE','Invalid explanations. Retry Analyze v2.',response.status,requestId);
  return Object.fromEntries(DECISION_DIMENSIONS.map(d => {
    if (!gapKeys.includes(d)) return [d,{...emptyNote}];
    if (missing.includes(d)) return [d, {reason: 'Explanation unavailable. Select Analyze v2 to retry.',
      evidence: '', question: '', fix: '', priority: 'none', unavailable: true}];
    const detail = data.details?.[d];
    if (detail && (!object(detail) || !['evidence','question','fix','priority'].every(k => typeof detail[k] === 'string')))
      throw new ApiError('INVALID_RESPONSE','Invalid explanation details. Retry Analyze v2.',response.status,requestId);
    const gap = scan.gates.some(gate => gate.dimension === d && gate.assessment === 'gap');
    if (gap && (!detail || !detail.question.trim() || !detail.fix.trim() ||
      !['high','normal'].includes(detail.priority)))
      throw new ApiError('EXPLANATION_FAILED', 'A suggested fix or clarification is missing. Retry Analyze v2 for complete explanations.', 502, requestId);
    return [d, {reason: notes[d], evidence: detail?.evidence ?? '', question: detail?.question ?? '',
      fix: detail?.fix ?? '', priority: gap ? detail.priority : 'none'}];
  })) as ScanExplanations;
}
