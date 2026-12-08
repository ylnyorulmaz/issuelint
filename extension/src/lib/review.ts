import { postAnalysis } from "./api.ts";
import { EXPLAIN_SCAN_PATH } from "./issuelint.ts";
import { parseScan, selectedGates } from "./scorecard.ts";

/** One screening, then at most one explanation using exactly the same submitted task.
 * Never retry or reclassify. A failed explanation leaves screening intact.
 */
export async function reviewIssueLint(opts: {
  url: string;
  body: unknown;
  apiKey: string;
  signal: AbortSignal;
  detailed: boolean;
  onExplaining?: () => void;
}): Promise<unknown> {
  opts.signal.throwIfAborted();
  const screening = await postAnalysis(opts);
  opts.signal.throwIfAborted();
  const scan = parseScan(screening);
  if (!opts.detailed) return screening;
  let explanation: unknown = null;
  if (selectedGates(scan).length) {
    opts.onExplaining?.();
    try {
      explanation = await postAnalysis({
        url: new URL(EXPLAIN_SCAN_PATH, opts.url).toString(),
        body: opts.body,
        apiKey: opts.apiKey,
        signal: opts.signal,
        scan: {
          assessments: scan.gates.map(g => g.assessment).join(","),
          confidences: scan.gates.map(g => g.confidence).join(","),
        },
      });
    } catch (error) {
      // Cancellation is explicit, not a provider failure.
      if (opts.signal.aborted) throw error;
    }
  }
  opts.signal.throwIfAborted();
  return { mode: "detailed", screening, explanation };
}
