/** Normalize fixed Gemini screening and optional explanation-only output, or the custom backend contract.
 * GPT-OSS never decides marks. The detailed envelope is assembled locally from the two shared API routes.
 */
export type ReadinessStatus = "ready" | "needs_clarification" | "blocked" | "unknown";
export type Assessment = "gap" | "clear" | "not_applicable";
export type ScorecardKind = "quick_scan" | "detailed" | "generic";
export const REVIEW_THRESHOLD = 0.70;
export const DIMENSIONS = ["contradictions","actionability","scope","granularity","behavior","completion","outcome","references","dependencies","clarity","feasibility"] as const;
export type Dimension = typeof DIMENSIONS[number];
export type Mark = "pass" | "issue" | "not_applicable" | "review";
export type Gate = { dimension: Dimension; assessment: Assessment; confidence: number };
export type Scan = { model: "gemini-decision-1"; checked: 11; durationMs: number; gates: Gate[] };
export type DecisionLabel = "OK" | "NOT OK" | "N/A";

export interface DimensionResult {
  dimension: string;
  mark: Mark;
  source?: "gemini";
  decision?: DecisionLabel;
  confidence?: number;
}

export interface ExplanationSummary {
  status: "not_needed" | "complete" | "partial" | "unavailable";
  selected: Dimension[];
  unavailable: Dimension[];
}
export interface ScorecardFinding {
  dimension: string;
  severity: string;
  issue: string;
  detail: string;
  evidence: string[];
  question: string;
  fix?: string;
  priority?: "high" | "normal" | "none";
}

export interface Scorecard {
  kind: ScorecardKind;
  /** Only the generic contract carries a readiness status; IssueLint screens do not. */
  status: ReadinessStatus;
  summary: string;
  counts: { gaps: number; clear: number; notApplicable: number; needsReview: number };
  findings: ScorecardFinding[];
  /** Per-dimension result when the backend reported one. */
  dimensions: DimensionResult[];
  explanation?: ExplanationSummary;
}

export class ScorecardError extends Error {}

const MAX_ITEMS = 50;
const MAX_TEXT = 2_000;

export const DIMENSION_LABELS: Record<string, string> = {
  contradictions: "Contradictions",
  actionability: "Actionability",
  scope: "Scope",
  granularity: "Granularity",
  behavior: "Behavior",
  completion: "Completion",
  outcome: "Outcome",
  references: "References",
  dependencies: "Dependencies",
  clarity: "Clarity",
  feasibility: "Feasibility",
};

export const STATUS_LABELS: Record<ReadinessStatus, string> = {
  ready: "Ready",
  needs_clarification: "Needs Clarification",
  blocked: "Blocked",
  unknown: "Unknown",
};

export function dimensionLabel(id: string): string {
  if (DIMENSION_LABELS[id]) return DIMENSION_LABELS[id];
  const words = id.replace(/[_-]+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "General";
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim().slice(0, MAX_TEXT) : "";
}

function count(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
}

export function normalizeStatus(v: unknown): ReadinessStatus {
  const s = text(v).toLowerCase().replace(/[\s-]+/g, "_");
  if (s === "ready") return "ready";
  if (s === "blocked") return "blocked";
  if (s === "needs_clarification" || s === "needsclarification" || s === "clarify") return "needs_clarification";
  return "unknown";
}

function normalizeAssessment(v: unknown): Assessment | undefined {
  const s = text(v).toLowerCase().replace(/[\s/-]+/g, "_");
  if (s === "gap") return "gap";
  if (s === "clear" || s === "pass") return "clear";
  if (s === "not_applicable" || s === "n_a" || s === "na") return "not_applicable";
  return undefined;
}

function evidenceList(v: unknown): string[] {
  const items = Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  return items.map(text).filter(Boolean).slice(0, 5);
}

function toFinding(raw: Record<string, unknown>): ScorecardFinding | undefined {
  const issue = text(raw.issue) || text(raw.title);
  const detail = text(raw.detail) || text(raw.explanation) || text(raw.description);
  if (!issue && !detail) return undefined;
  return {
    dimension: text(raw.dimension) || text(raw.gate) || "general",
    severity: text(raw.severity).toLowerCase(),
    issue: issue || detail,
    detail: issue ? detail : "",
    evidence: evidenceList(raw.evidence ?? raw.quotes ?? raw.quote),
    question: text(raw.question) || text(raw.clarification_question) || text(raw.clarificationQuestion),
  };
}

function unwrap(raw: unknown): Record<string, unknown> {
  if (!isObj(raw)) throw new ScorecardError("The API did not return a JSON object.");
  for (const key of ["analysis", "result", "data"]) {
    const inner = raw[key];
    if (isObj(inner) && ("status" in inner || "checks" in inner || "findings" in inner)) {
      // Keep top-level fields (e.g. checks next to analysis) available to the caller.
      return { ...raw, ...inner, checks: inner.checks ?? raw.checks, findings: inner.findings ?? raw.findings };
    }
  }
  return raw;
}

function normalizeGeneric(input: unknown): Scorecard {
  const raw = unwrap(input);
  const status = normalizeStatus(raw.status);
  const hasChecks = Array.isArray(raw.checks);
  const hasFindings = Array.isArray(raw.findings);
  if (status === "unknown" && !hasChecks && !hasFindings) {
    throw new ScorecardError("The API response has no status, checks or findings.");
  }

  const dimensions: { dimension: string; assessment: Assessment }[] = [];
  const findings: ScorecardFinding[] = [];

  if (hasChecks) {
    for (const item of (raw.checks as unknown[]).slice(0, MAX_ITEMS)) {
      if (!isObj(item)) continue;
      const assessment = normalizeAssessment(item.assessment ?? item.choice ?? item.decision);
      const dimension = text(item.dimension) || text(item.gate);
      if (!assessment || !dimension) continue;
      dimensions.push({ dimension, assessment });
      if (assessment === "gap") {
        const f = toFinding({ ...item, dimension });
        if (f) findings.push(f);
      }
    }
  }
  // Explicit findings win over gap checks when both are present (they are the final, deduplicated list).
  if (hasFindings) {
    const explicit = (raw.findings as unknown[])
      .slice(0, MAX_ITEMS)
      .flatMap((f) => (isObj(f) ? [toFinding(f)] : []))
      .filter((f): f is ScorecardFinding => !!f);
    if (explicit.length || !findings.length) findings.splice(0, findings.length, ...explicit);
  }

  const c = isObj(raw.counts) ? raw.counts : isObj(raw.summary_counts) ? raw.summary_counts : {};
  const fromDims = (a: Assessment) => dimensions.filter((d) => d.assessment === a).length;
  const counts = {
    gaps: count(c.gaps) ?? (dimensions.length ? fromDims("gap") : findings.length),
    clear: count(c.clear) ?? fromDims("clear"),
    notApplicable: count(c.not_applicable) ?? count(c.notApplicable) ?? count(c.na) ?? fromDims("not_applicable"),
    needsReview: 0,
  };

  return {
    kind: "generic",
    status,
    summary: text(raw.summary) || text(raw.message),
    counts,
    findings,
    dimensions: dimensions.map((d) => ({ dimension: d.dimension, mark: markOf(d.assessment) })),
  };
}

function markOf(a: Assessment): Mark {
  return a === "gap" ? "issue" : a === "clear" ? "pass" : "not_applicable";
}

function strictAssessment(v: unknown): v is Assessment {
  return v === "clear" || v === "gap" || v === "not_applicable";
}

export function originalDecision(a: Assessment): DecisionLabel {
  return a === "gap" ? "NOT OK" : a === "not_applicable" ? "N/A" : "OK";
}

export function gateMark(g: Gate): Mark {
  return g.confidence < REVIEW_THRESHOLD ? "review" : markOf(g.assessment);
}

export function selectedGates(scan: Scan): Dimension[] {
  return scan.gates.filter(g => gateMark(g) === "issue" || gateMark(g) === "review").map(g => g.dimension);
}

function countMarks(dimensions: DimensionResult[]): Scorecard["counts"] {
  const n = (m: Mark) => dimensions.filter(d => d.mark === m).length;
  return { gaps: n("issue"), clear: n("pass"), notApplicable: n("not_applicable"), needsReview: n("review") };
}

/** Strictly mirror the Worker and MCP scan contract. Never present an incomplete vector as a pass. */
export function parseScan(raw: unknown): Scan {
  if (!isObj(raw) || raw.mode !== "quick_scan" || raw.analyzed !== true || !isObj(raw.scan))
    throw new ScorecardError("Unexpected Quick Scan response.");
  const s = raw.scan;
  if (s.model !== "gemini-decision-1" || s.checked !== 11 || typeof s.durationMs !== "number" ||
      !Number.isFinite(s.durationMs) || s.durationMs < 0 || !Array.isArray(s.gates) || s.gates.length !== DIMENSIONS.length)
    throw new ScorecardError("Incomplete Gemini scorecard.");
  const gates: Gate[] = s.gates.map((g: unknown, i: number) => {
    if (!isObj(g) || g.dimension !== DIMENSIONS[i] || !strictAssessment(g.assessment) ||
        typeof g.confidence !== "number" || !Number.isFinite(g.confidence) || g.confidence < 0 || g.confidence > 1)
      throw new ScorecardError("Invalid or out-of-order Gemini gate.");
    return { dimension: DIMENSIONS[i], assessment: g.assessment, confidence: g.confidence };
  });
  return { model: "gemini-decision-1", checked: 11, durationMs: s.durationMs, gates };
}

function normalizeIssueLint(scan: Scan, detailed: boolean, response?: unknown): Scorecard {
  const dimensions: DimensionResult[] = scan.gates.map(g => ({
    dimension: g.dimension, mark: gateMark(g), source: "gemini",
    decision: originalDecision(g.assessment), confidence: g.confidence,
  }));
  const card: Scorecard = { kind: detailed ? "detailed" : "quick_scan", status: "unknown", summary: "",
    counts: countMarks(dimensions), findings: [], dimensions };
  if (!detailed) return card;

  const selected = selectedGates(scan);
  const unavailable: Dimension[] = [];
  const reasons = isObj(response) && isObj(response.explanations) ? response.explanations : null;
  const details = isObj(response) && isObj(response.details) ? response.details : null;
  const declared = isObj(response) ? response.unavailable ?? [] : [];
  const validEnvelope = reasons && details && Array.isArray(declared) &&
    !declared.some(d => !selected.includes(d as Dimension)) && new Set(declared).size === declared.length &&
    [...Object.keys(reasons), ...Object.keys(details)].every(d => selected.includes(d as Dimension));
  for (const d of selected) {
    const reason = reasons?.[d], note = details?.[d];
    if (!validEnvelope || (declared as unknown[]).includes(d) || typeof reason !== "string" || !reason.trim() ||
        !isObj(note) || typeof note.evidence !== "string" || typeof note.question !== "string" || typeof note.fix !== "string" ||
        (note.priority !== "high" && note.priority !== "normal" && note.priority !== "none")) {
      unavailable.push(d);
      continue;
    }
    const gate = scan.gates.find(g => g.dimension === d)!;
    // The Worker has already checked evidence. Retain its warning, and do not escalate priority.
    const unverified = reason.startsWith("⚠ [Source evidence not verified] ");
    card.findings.push({ dimension: d, severity: "", issue: "Explanation", detail: reason,
      evidence: !unverified && note.evidence ? [note.evidence] : [],
      question: note.question, fix: note.fix,
      priority: gate.assessment === "gap" && !unverified ? note.priority : "none" });
  }
  card.explanation = {
    status: !selected.length ? "not_needed" : !unavailable.length ? "complete" :
      unavailable.length === selected.length ? "unavailable" : "partial",
    selected, unavailable,
  };
  return card;
}

/** The detailed mode is a client envelope, not the legacy /api/analyze-v2 audit response. */
export function normalizeScorecard(input: unknown): Scorecard {
  if (isObj(input) && input.mode === "quick_scan") return normalizeIssueLint(parseScan(input), false);
  if (isObj(input) && input.mode === "detailed") return normalizeIssueLint(parseScan(input.screening), true, input.explanation);
  return normalizeGeneric(input);
}

/** Groups findings by dimension, preserving first-seen order. */
export function groupByDimension(findings: ScorecardFinding[]): [string, ScorecardFinding[]][] {
  const groups = new Map<string, ScorecardFinding[]>();
  for (const f of findings) {
    const list = groups.get(f.dimension) ?? [];
    list.push(f);
    groups.set(f.dimension, list);
  }
  return [...groups.entries()];
}
