# Decision quality benchmark (offline; not part of the product)

Gemini is the sole homepage decision authority. GPT-OSS only explains NOT OK and NEEDS REVIEW (confidence strictly below 0.70), keeping Gemini's original marks. This suite does not modify either model's result, add a production model, or call the legacy /api/analyze path.

## Fixtures

- 27 existing sensitivity cases with explicit partial gate labels.
- 23 existing golden tasks with explicit reviewed candidate labels in decision-golden-labels.json; omitted dimensions are unscored, not implicit negatives. The legacy golden file is unchanged.
- 66 regression tasks: 50 paired controls, one exact user-supplied Apollo outreach task, ten fully annotated clean controls and five fully annotated faulty controls. Total: 116 decision fixture IDs; the 15 new controls have all 11 dimensions explicitly labeled.
- 10 separate fixed-decision explanation controls (including low-confidence OK, N/A and NOT OK, exact 70% boundary, and a no-call case), including one intentionally unsupported red mark. GPT-OSS receives the fixed marks because these are its input contract, not an oracle for Gemini.

Keep regression cases out of prompt examples; reserve unseen future cases for a genuine independent holdout. Do not tune on every case. Never pass expected labels, gold metadata or fixture IDs to Gemini.

## Run before and after a change

Use Node from package.json. Set GEMINI_API_KEY through your shell's secure secret mechanism. For explanation evaluation, set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Workers AI inference permission). No secrets in the repo or command history.

Run this script from the benchmark checkout; --engine-root can point to a separate git worktree containing the exact baseline or candidate code. Use the same fixtures, repetitions and model provider for both runs. Store reports locally; they contain synthetic fixtures' explanation output. Do not commit reports with customer data.

    npm run eval:decision-quality -- --mode gemini --engine-root ../baseline --repeat 3 --label baseline --out baseline.json
    npm run eval:decision-quality -- --mode gemini --engine-root ../candidate --repeat 3 --label candidate --baseline baseline.json --out candidate.json --enforce

For a small smoke test use --case sensitivity-03 --repeat 1 (cannot satisfy consistency release target). Use --suite development or --suite regression for separate results.

    npm run eval:decision-quality -- --mode explanation --engine-root ../baseline --repeat 1 --out explain-before.json
    npm run eval:decision-quality -- --mode explanation --engine-root ../candidate --repeat 1 --baseline explain-before.json --out explain-after.json
    npm run eval:explanation-review -- explain-after.json --template ratings.json
    npm run eval:explanation-review -- explain-after.json ratings.json reviewed.json

The explanation evaluation uses the actual selected branch's production inference and parser with the Workers AI REST adapter. Complete, immutable reports can be independently reviewed without re-running inference. Review both before and after; hide version labels from reviewer. See explanation-review-rubric.md for scoring. Do not invent ratings. No model self-judging or extra AI call is added to the product.

## Confidence and explanation selection

Reports retain Gemini confidence and option probabilities, score original provider IDs (ok / not_ok / not_applicable; UI OK / NOT OK / N/A), and separately report review rate, firm vs review accuracy, fraction of model errors and missed gaps caught by NEEDS REVIEW, and confidence bins. ECE is computed only for exactly labelled examples; coarse two-label expectations are excluded from exact calibration. These are diagnostic metrics, not new release thresholds. A yellow label never corrects a raw Gemini error. Undefined ratios are null.

The explanation controls pass synthetic confidence vectors to the actual engine, verify sparse output and exact call count (zero if every gate is OK/N/A at >=70%, otherwise one), and reject unavailable or extraneous results. All selected gates may have empty clarification/fix fields and priority none without structural failure (PR #72). Missing actions and unprioritized original gaps are counted as quality warnings and assessed semantically rather than discarding valid explanations. Original OK/N/A must not gain priority. Both partial results and provider errors count as failed evaluation runs. Reports use version 3; regenerate baselines with this runner because fixture content/labels changed. Explanation comparisons require engines supporting the current sparse red/yellow contract.

## Gates

Proposed release targets (not measured performance): precision >=95%, recall >=90%, F1 >=92%, repeat agreement >=95%. Binary metrics use NOT OK vs no defect; label accuracy distinguishes OK and N/A where exactly labeled. Older coarse expectations are represented as [ok, not_applicable], not a fourth classification. NEEDS REVIEW is a confidence-derived display state, not a ground-truth label. Full-ticket metrics measure exact 11/11 agreement, clean-ticket false-issue rate, and clean tickets with neither a red nor yellow display state. Five clean controls expect eleven OK; five expect OK/N/A. All labels remain candidate annotations. Undefined metrics are null, not a pass. Report per-gate and per-fixture regressions; --enforce exits nonzero for missing baseline, incomplete runs, missed targets or new errors. It checks mechanical explanation validity only; semantic review is a separate required gate (>=90/100, zero critical errors). Do not release if a meaningful regression is masked by averages. Strict per-case checks are conservative; if stochastic variations occur, investigate with additional runs rather than silently changing labels.

Benchmark unit tests run with npm run check in CI and do not call providers. Live evaluation is explicitly invoked to avoid unapproved cost and secrets exposure. Actual release decisions require live report + reviewed output; CI green alone is insufficient.
