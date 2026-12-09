# Chrome Web Store submission gate — IssueLint Clipper v0.2.2

Use the tested ZIP from the Clipper CI workflow, not dist-dev. Store single purpose: extract task text on user request and evaluate task readiness. No monitoring, browsing-history collection, remote code, or automatic submission.

## Permission justification
- activeTab: temporary access to the page selected by the user via toolbar.
- scripting: inject bundled extraction/picker code only on demand.
- sidePanel: display editable Markdown and task readiness result.
- storage: locally retain preview credential, preference and versioned consent; non-secret settings may use Chrome Sync.
- optional https://issuelint.com/*: send the explicitly submitted task to IssueLint's protected HTTPS API. No other persistent host access in the store build.

## Data disclosure
Review Dashboard Privacy categories against actual payloads: website content (title, edited Markdown, including any links/personal data), authentication information (preview credential), technical request identifiers and operational diagnostics. The store build does not separately transmit source URL, browsing history, location, session recordings or analytics events. Verify dashboard declarations and public legal policy. Do not check Limited Use certification until provider settings/contracts are verified.

## Required before submitting (not completed by code/CI)
- Verify actual Gemini Decisions account terms, data-use/training settings and Cloudflare AI contract/retention; document evidence. If any provider uses task data outside the necessary review purpose, do not submit until resolved. Official policy: https://developer.chrome.com/docs/webstore/program-policies/limited-use ; https://ai.google.dev/gemini-api/terms ; https://developers.cloudflare.com/workers-ai/platform/data-usage/
- Publish/verify https://issuelint.com/legal/#clipper-privacy and operator identity. Once verified add affirmative Limited Use statement and certify in Dashboard.
- Provision a distinct, revocable reviewer access credential scoped to Quick Scan and Detailed Analysis only. Never include the shared preview or admin secret in the package, repo or listing. Existing API still uses the shared preview code until a scoped reviewer credential is implemented/provisioned.
- Set up publisher 2FA, private visibility/trusted testers, accurate listing and screenshots. Give reviewer a non-sensitive sample ticket and steps: install, open toolbar on sample, review extracted text, Settings/access code, consent, Quick Scan, Detailed Analysis. Supply reviewer credential only via private reviewer instructions.
- Run manual real-backend test on Windows Chrome; CI uses isolated mock server, not real provider. Check revoked consent, permission denial, invalid code and extraction across supported platforms.
- Check runtime audit and package validation in CI. No guarantee of store acceptance or legal compliance.
