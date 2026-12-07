/**
 * Privacy-constrained browser diagnostics. Never pass task text, prompts,
 * token values, exception messages, URLs, stacks, or form fields to the logger.
 * Cloudflare receives only fixed event/category labels and numeric metadata.
 */
export type ClientEvent =
  "health_failed" | "review_failed" | "ui_error" | "unhandled_rejection" | "copy_failed";
export type ClientCategory =
  "http" | "network" | "timeout" | "cancelled" | "invalid_response" | "auth" | "rate_limit" | "client" | "unknown";
export type ClientStage = "health" | "quick_scan" | "explanation" | "original" | "ui" | "clipboard";
const SAFE_STAGES = new Set<string>(["health","quick_scan","explanation","original","ui","clipboard"]);
const SAFE_CATEGORIES = new Set<string>(["http","network","timeout","cancelled","invalid_response","auth","rate_limit","client","unknown"]);
export function failureCategory(error: unknown, signal?: AbortSignal): ClientCategory {
  const e = error as {code?: unknown;status?: unknown} | null;
  if (signal?.aborted) return signal.reason?.name === "TimeoutError" ? "timeout" : "cancelled";
  if (e?.code === "TIMEOUT" || e?.status === 504) return "timeout";
  if (e?.code === "CANCELLED") return "cancelled";
  if (e?.code === "INVALID_RESPONSE") return "invalid_response";
  if (e?.code === "NETWORK_ERROR") return "network";
  if (e?.status === 401 || e?.status === 403) return "auth";
  if (e?.status === 429 || e?.code === "DECISION_RATE_LIMIT") return "rate_limit";
  return typeof e?.status === "number" && e.status >= 400 ? "http" : "unknown";
}

let reports = 0;
const MAX_REPORTS_PER_PAGE = 8;
const SAFE_ID = /^[a-zA-Z0-9_-]{8,64}$/;
export function newRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // Correlation only, not an authentication token.
  return "req_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2,10);
}
export function safeRequestId(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_ID.test(value) ? value : undefined;
}
export function logClient(
  level: "info" | "warn" | "error",
  event: string,
  meta: {requestId: string; status?: number; durationMs?: number; category?: ClientCategory; stage?: ClientStage},
): void {
  try { console[level]("issuelint.client", {
    event, requestId: safeRequestId(meta.requestId) ?? "invalid_id",
    ...(meta.category && SAFE_CATEGORIES.has(meta.category) ? {category:meta.category} : {}),
    ...(meta.stage && SAFE_STAGES.has(meta.stage) ? {stage:meta.stage} : {}),
    ...(typeof meta.status === 'number' && Number.isInteger(meta.status) && meta.status >= 0 && meta.status <= 599 ? {status:meta.status} : {}),
    ...(typeof meta.durationMs === 'number' && Number.isFinite(meta.durationMs) ? {durationMs:Math.max(0,Math.min(300000,Math.round(meta.durationMs)))} : {}),
  }); } catch { /* diagnostics must not throw */ }
}
export function reportClientFailure(
  event: ClientEvent, category: ClientCategory,
  token: string, requestId: string, status = 0, durationMs = 0, stage?: ClientStage,
): void {
  const id = safeRequestId(requestId) ?? newRequestId();
  const safeStatus = Number.isInteger(status) && status >= 0 && status <= 599 ? status : 0;
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0,Math.min(300000,Math.round(durationMs))) : 0;
  const safeStage = stage && SAFE_STAGES.has(stage) ? stage : undefined;
  const safeCategory = SAFE_CATEGORIES.has(category) ? category : 'unknown';
  logClient("warn", event, {requestId:id,category:safeCategory,status:safeStatus,durationMs:safeDuration,stage:safeStage});
  if (!token || safeCategory === 'cancelled' || reports >= MAX_REPORTS_PER_PAGE || typeof fetch !== "function") return;
  reports++;
  // Protected by the same Bearer gate as /api/analyze. No raw error data.
  try {
    void fetch("/api/client-events", {
      method:"POST", cache:"no-store", keepalive:true,
      headers:{"Content-Type":"application/json","Authorization":"Bearer " + token,"X-Request-ID":id},
      body:JSON.stringify({event,category:safeCategory,status:safeStatus,durationMs:safeDuration,...(safeStage ? {stage:safeStage} : {})}),
    }).catch(() => { /* reporting must never break the UI */ });
  } catch { /* reporting must never break the UI */ }
}
