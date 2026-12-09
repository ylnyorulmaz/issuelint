# Chrome Web Store submission gate — IssueLint v0.2.4

Use the tested ZIP from the IssueLint extension CI workflow, not dist-dev. Store single purpose: extract task text on user request and evaluate task readiness. No monitoring, browsing-history collection, remote code, or automatic submission.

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
- Provision a distinct, random 32+ character secret as `STORE_REVIEWER_TOKEN` on the production Worker (e.g. `npx wrangler secret put STORE_REVIEWER_TOKEN --name issuelint`, using the actual deployed Worker name). The code accepts it only on `/api/quick-scan` and `/api/explain-scan`; it does not grant preview, admin or MCP access. Keep the credential out of source, screenshots and public listing; supply only in private reviewer instructions. Rotate/delete the secret to revoke it. Verify live requests and denial on other routes before submitting.
- Set up publisher 2FA, private visibility/trusted testers, accurate listing and screenshots. Use the synthetic public test ticket at https://issuelint.com/extension-review/ and the private reviewer instructions below. Supply reviewer credential only via private reviewer instructions.
- Run manual real-backend test on Windows Chrome; CI uses isolated mock server, not real provider. Check revoked consent, permission denial, invalid code and extraction across supported platforms.
- Check runtime audit and package validation in CI. No guarantee of store acceptance or legal compliance.

## Private reviewer instructions (paste into Dashboard; insert credential there only)
1. Install IssueLint and visit https://issuelint.com/extension-review/ (synthetic task; no login needed).
2. Click the extension toolbar icon, then open Settings and enter the reviewer access code supplied privately in this field. Save and grant optional access to issuelint.com if prompted.
3. Select the sample ticket text or use Pick card; confirm the editable Markdown contains only the synthetic ticket. Read the privacy disclosure and explicitly consent.
4. Click Quick Scan. Expect eleven task-quality assessments. Click Detailed Analysis to view explanations for any flagged or uncertain gates. AI findings may vary. No ticket or external page is modified.
5. Reset data consent and verify analysis is disabled until consent is granted again. Forget access code to remove the local credential.

## Provider verification (release blocker, not a certification)
Confirm the exact Google Cloud project behind the production Gemini Decisions API key is subject to terms prohibiting use of submitted task text for product improvement/training; record billing/contract status and applicable retention. Check Workers AI terms and account logging/retention configuration. Never commit credentials or screenshots containing secrets. The application privacy notice distinguishes operator commitments from unverified third-party settings. Only after checking actual account evidence may the operator publish an affirmative Limited Use certification and submit the extension. No provider switch or model change is required if existing terms are compliant.
