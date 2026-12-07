# Decision quality benchmark (offline; not part of the product)

Gemini is the sole homepage decision authority. GPT-OSS only explains its fixed marks. This suite does not modify either model's result, add a production model, or call the legacy /api/analyze path.

## Fixtures

- 27 existing sensitivity cases with explicit partial gate labels.
- 23 existing golden cases: expected means gap, outside allowed means non-gap (clear or N/A), allowed-but-not-expected is deliberately unscored.
- 50 new assistant-authored cross-domain regression cases (25 paired controls). Review labels independently before treating them as a gold standard. Some fixtures overlap semantically; 100 IDs are not 100 independent real-world tasks.
- 8 separate fixed-decision explanation controls, including one intentionally unsupported red mark. GPT-OSS receives the fixed marks because these are its input contract, not an oracle for Gemini.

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

## Gates

Proposed release targets (not measured performance): precision >=95%, recall >=90%, F1 >=92%, repeat agreement >=95%. Binary metrics use gap vs non-gap; exact label accuracy distinguishes clear and N/A where labeled. Undefined metrics are null, not a pass. Report per-gate and per-fixture regressions; --enforce exits nonzero for missing baseline, incomplete runs, missed targets or new errors. It checks mechanical explanation validity only; semantic review is a separate required gate (>=90/100, zero critical errors). Do not release if a meaningful regression is masked by averages. Strict per-case checks are conservative; if stochastic variations occur, investigate with additional runs rather than silently changing labels.

Benchmark unit tests run with npm run check in CI and do not call providers. Live evaluation is explicitly invoked to avoid unapproved cost and secrets exposure. Actual release decisions require live report + reviewed output; CI green alone is insufficient.
