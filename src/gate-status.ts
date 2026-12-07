/** Display policy only: Gemini assessments are never overwritten. */
export const REVIEW_CONFIDENCE_THRESHOLD = 0.70;
type Assessment = "clear" | "gap" | "not_applicable";
export function gateDisplayStatus(assessment: Assessment, confidence?: number): "pass" | "issue" | "na" | "review" {
  if (confidence !== undefined && Number.isFinite(confidence) && confidence >= 0 && confidence < REVIEW_CONFIDENCE_THRESHOLD) return "review";
  return assessment === "gap" ? "issue" : assessment === "not_applicable" ? "na" : "pass";
}
export function needsGateExplanation(assessment: Assessment, confidence?: number): boolean {
  const status = gateDisplayStatus(assessment, confidence);
  return status === "issue" || status === "review";
}
export const GATE_STATUS_LABELS = {pass:"OK",issue:"NOT OK",na:"N/A",review:"NEEDS REVIEW"} as const;
export function originalGateLabel(assessment: Assessment): string {
  return assessment === "gap" ? "NOT OK" : assessment === "not_applicable" ? "N/A" : "OK";
}
