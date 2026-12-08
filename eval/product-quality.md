# Four-state IssueLint production benchmark

The 116 original task inputs and their original three-class Gemini oracle remain unchanged.
`eval/decision-display-labels.json` is the **separate user-visible oracle**: 360 labeled gate expectations
(355 original dimensions retained and 5 source-based review-only annotations added). It contains a row for every case.
Do not infer labels for unannotated gates or send any oracle fields in requests.

- OK / NOT OK / NEEDS REVIEW / N/A are distinct.
- Confidence strictly below 0.70 always displays NEEDS REVIEW, regardless of raw class; 0.70 uses raw class.
- A single expected status is strict. Only explicit acceptable alternatives pass interchangeably.
- 32 material but underspecified omissions accept NOT OK or NEEDS REVIEW, including Apollo completion.
- 54 definite defects remain strict NOT OK (explicit contradictions, blockers and paired controls).
- Five source-context uncertainties expect NEEDS REVIEW only. A confident red or green fails those tests.
- Clean controls are strict OK/N/A (three legacy OK-or-N/A alternatives retained). Unnecessary yellow is a failure.

Primary report: **Effectiveness** = matching expected visible statuses / evaluated labeled gates.
**Missed Issues** = a warning was required (all allowed statuses are red/yellow) but displayed OK/N/A.
**Unnecessary Alerts** = every allowed status was OK/N/A but actual status was NOT OK/NEEDS REVIEW.
Wrong alert type (red versus yellow when strict) and wrong non-alert status are separate failures.
Report also includes case pass counts, per-gate failures, full displayed counts and p50/p95 latency.
No separate effective recall metric is required. Raw precision/recall/F1 remain diagnostic in JSON only.
Incomplete runs report coverage explicitly, never assume absent responses passed.

## Reproduce

```bash
node --experimental-strip-types --test test/product-quality-benchmark.test.mjs
node --experimental-strip-types scripts/rescore-production-benchmark.mjs /path/to/archived-report.json
```

Rescoring requires complete matching fixture inputs and reads the original gate/confidence values without sending new requests.
For an authorized fresh run, inject only `ISSUELINT_PREVIEW_TOKEN` as a secret and run
`node --experimental-strip-types scripts/eval-production-quick-scan.mjs`.
Outputs: production-quick-scan-results.json (raw + product diagnostics) and production-quick-scan-report.md (primary report).

Labels were reviewed against task text and prior rubric; old results were already known.
They are candidate annotations, not an independent blind review. Do not compare the new effectiveness directly to old model
accuracy as if the engine improved. Freeze these labels before subsequent comparisons; review contested labels independently.
A one-pass benchmark does not measure repeatability or GPT-OSS explanation quality.
