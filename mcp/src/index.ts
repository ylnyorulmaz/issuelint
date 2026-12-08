#!/usr/bin/env node
/**
 * issuelint-mcp: stdio MCP server exposing an IssueLint pre-flight check.
 *
 * stdout carries JSON-RPC only. Every diagnostic goes to stderr; ./stdout-guard.js (imported first, so it runs
 * before any dependency) redirects console.log there too so stray logs cannot corrupt the protocol stream.
 */
import "./stdout-guard.js";
import { createIssueLintServer } from "./server.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { quickScanTask, explainTask, IssueLintError, loadConfig, type Config } from "./client.js";
import { formatReview, parseScan, parseExplanations, emptyExplanations, selectedGates, buildReview, ResponseShapeError, type Mode } from "./formatter.js";
import { TaskInputError, type WorkerTask } from "./task.js";
import { VERSION } from "./version.js";

/** Operational log line: fixed fields only. Never task text, quotes, model output or the API key. */
function log(event: string, fields: Record<string, string | number | boolean> = {}): void {
  const parts = Object.entries(fields).map(([k, v]) => `${k}=${v}`);
  console.error(`[issuelint-mcp] ${event}${parts.length ? " " + parts.join(" ") : ""}`);
}

function errorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{
      type: "text",
      text: `IssueLint check failed: ${message}\n\nThe task has NOT been checked. Do not treat it as passing; ` +
        "tell the user the pre-flight check could not run.",
    }],
  };
}

let config: Config | null = null;
let configError: IssueLintError | null = null;
try {
  config = loadConfig();
} catch (err) {
  configError = err instanceof IssueLintError ? err : new IssueLintError("invalid_config", "Invalid configuration.");
}

async function runCheck(tool: string, build: () => WorkerTask, mode: Mode, sourceUrl?: string): Promise<CallToolResult> {
  if (!config) return errorResult(configError?.message ?? "Invalid configuration.");
  let task: WorkerTask;
  try {
    task = build();
  } catch (err) {
    if (err instanceof TaskInputError) return errorResult(err.message);
    throw err;
  }
  try {
    const payload = task as unknown as Record<string, unknown>;
    const res = await quickScanTask(payload, config);
    const scan = parseScan(res.data);
    const selected = selectedGates(scan);
    let explanations = emptyExplanations(scan, mode === "quick" ? "not_requested" : "not_needed");
    let explanationRequestId: string | undefined;
    let durationMs = res.durationMs;
    if (mode === "detailed" && selected.length) {
      const started = Date.now();
      try {
        const explained = await explainTask(payload, config, scan.gates);
        explanationRequestId = explained.requestId;
        explanations = parseExplanations(explained.data, scan);
      } catch (err) {
        explanations = emptyExplanations(scan, "unavailable");
        if (err instanceof IssueLintError) explanationRequestId = err.requestId;
        log("explanation_failed", { tool, code: err instanceof IssueLintError ? err.code : "unexpected",
          requestId: explanationRequestId ?? "none" });
      }
      durationMs += Date.now() - started;
    }
    const review = buildReview(scan, explanations, mode);
    log("check_ok", { tool, requestId: res.requestId, durationMs, readiness: review.readiness,
      notOk: review.counts.notOk, needsReview: review.counts.needsReview, explanationStatus: explanations.status });
    const markdown = formatReview(review, { requestId: res.requestId, durationMs, title: task.title, sourceUrl });
    return {
      content: [{ type: "text", text: markdown }],
      structuredContent: { ...review, requestId: res.requestId, durationMs, endpoint: res.endpoint,
        ...(explanationRequestId ? { explanationRequestId } : {}),
        ...(sourceUrl ? { sourceUrl } : {}) },
    };
  } catch (err) {
    if (err instanceof IssueLintError) {
      log("check_failed", { tool, code: err.code, status: err.status ?? 0, requestId: err.requestId ?? "none" });
      return errorResult(err.message + (err.requestId ? ` (request ${err.requestId})` : ""));
    }
    if (err instanceof ResponseShapeError) {
      log("check_failed", { tool, code: "invalid_response" });
      return errorResult(err.message);
    }
    log("check_failed", { tool, code: "unexpected" });
    return errorResult("Unexpected error while checking the task.");
  }
}

const server = createIssueLintServer(runCheck);

process.on("unhandledRejection", () => log("unhandled_rejection"));
process.on("uncaughtException", () => {
  log("uncaught_exception");
  process.exit(1);
});

const transport = new StdioServerTransport();
await server.connect(transport);
log("ready", {
  version: VERSION,
  apiUrl: config?.apiUrl ?? "invalid",
  apiKeyConfigured: !!config?.apiKey,
  timeoutMs: config?.timeoutMs ?? 0,
});
