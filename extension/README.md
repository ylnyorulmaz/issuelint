# IssueLint (Chrome extension, Manifest V3)

Before using the private preview, review the [Terms of Service](https://issuelint.com/legal/#terms) and [Privacy Policy](https://issuelint.com/legal/#privacy). Submit only synthetic or non-sensitive work descriptions; live reviews send content to external AI services. The homepage acknowledgment checkbox does not change this client's authentication contract.

Clip clean Markdown from the active tab (including Jira, Linear, Trello, Rally, Monday, Asana and GitHub
pages you are already logged into), edit it, send it to a task-readiness API, and read the scorecard in
Chrome's side panel.

This folder is a self-contained package. It does not change the IssueLint web app or Worker.

## Build and load

Private preview version **0.2.4**. Requires Node.js >= 22.23.0 and Chrome 116+ for use (modern Chromium for tests).

```bash
cd extension
npm install
npm run build
```

Then load it in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick `extension/dist/`.
4. Pin **IssueLint**, open a task page, and click the toolbar icon (or press **Alt+Shift+L**).

After code changes, run `npm run build` again and click the reload icon on the extension card.

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Unit tests: Markdown cleanup, URL validation, IssueLint request mapping and limits, Quick Scan / Detailed Analysis / generic normalization, API client (mocked `fetch`) |
| `npm run test:e2e` | Runs extraction, picker and the unpacked extension panel in headless Chromium against local fixtures and a mocked API |
| `npm run check` | store and developer build + unit + e2e |
| `npm run zip` | Zips store `dist/` for private preview distribution or later Chrome Web Store submission |
| `node scripts/make-icons.mjs` | Regenerates `public/icons/*.png` |

### Test and package

```bash
cd extension
npm ci
npm run build
npm run build:dev
npm test
npm install --no-save --package-lock=false playwright@1.56.1
npx playwright install chromium
npm run test:e2e
npm run zip
```

On Linux CI, install browser system dependencies with `npx playwright install --with-deps chromium`.
Playwright is installed only for testing and is not bundled. The panel test uses a temporary copy of the
built extension with a local test origin pre-granted; the shipped manifest retains optional host access only.
Tests use local fixture responses, not real preview credentials or live AI calls.

The path-scoped **Clipper build, test and package** GitHub Actions workflow produces
`issuelint-extension-v0.2.4.zip` and its SHA-256 checksum after build, unit and Chromium tests pass.
Download the workflow artifact, unzip the package into a folder, then Load unpacked in Chrome.
For an existing unpacked install, rebuild or replace files in its existing directory and click Reload.
The package is not automatically published to the Chrome Web Store.

## How it works

```
toolbar click / Alt+Shift+L
  └─ background.ts: opens the side panel (grants activeTab for that page) and asks it to extract
sidepanel.ts
  ├─ chrome.scripting.executeScript(content.js) → __issuelintClipperExtract()
  ├─ Pick card: executeScript(content.js) → tabs.sendMessage START_ELEMENT_PICKER
  │     content.js opens a runtime port "clipper-picker" → ELEMENT_PICKED / ELEMENT_PICKER_CANCELLED
  ├─ editable Markdown + character count (6,500 IssueLint limit / 8,000 custom) + Copy
  └─ Quick Scan / Detailed Analysis → POST to IssueLint /api/quick-scan → optional /api/explain-scan | custom URL → result view
content.ts (injected only on demand, never changes page content, makes no network requests)
  Re-extract / toolbar click, in priority order:
  1. selection  – the selected HTML fragment
  2. modal      – the largest visible [role=dialog] / [aria-modal=true] / dialog[open] with ≥200 chars
  3. page       – Defuddle on a cloned document (hidden subtrees pruned first)
  Pick card (explicit, sourceMode "card"):
  4. card       – the card / drawer / container the user clicks (picker.ts)
  → Turndown + GFM (tables, task lists, fenced code), URLs absolutized, data: images dropped
  → { title, url, markdown, sourceMode, truncated }   (hard cap 100,000 chars)
```

### Pick card / area

Use it when a board (Trello, Jira, Asana, Monday, Notion…) has no selection or dialog to latch onto and a
full-page clip would pull in neighbouring cards.

1. Click **Pick card** in the Extract card header (it turns into **Picking… Esc to cancel**).
2. Move the mouse over the page. A sage highlight box with a small label (`Card`, `Drawer`, `Dialog`, `List item`,
   `Article`, `Section`, `Container`) shows what will be captured. Hovering a word climbs to the nearest card-like
   container; **hold Shift** to capture the exact element under the pointer instead.
3. Click to capture. The page never receives that click (or the pointer/mouse down/up before it), so cards don't open,
   drag or navigate. The panel fills with the Markdown and the mode shows **Card**.

**Esc** (on the page or in the panel), clicking **Pick card** again, switching tabs, reloading the page or closing the
panel all cancel picking and remove the overlay.

How the container is chosen (`resolveCardContainer` in `src/picker.ts`): the nearest ancestor that looks like one card
wins: `article`, dialogs, or a class / `data-testid` token containing card, drawer, modal, issue, task or ticket, but not
part tokens (`card-title`, `modal-body`, …) or collections (`list-cards`, `card-list`, …). A `li`/`section`/region is used only
if no such card encloses it, so a checklist item inside a Jira drawer resolves to the drawer. Otherwise the nearest block
with real text is used. `body`, `html` and the page shell are never chosen.

Title: the first heading inside the card (`h1`–`h4`, `[role=heading]`, `[data-testid*=title]`), else `document.title`.
On boards `document.title` is usually the board name, which is why the card heading wins.

While picking, the only change to the page is one overlay host element (`[data-issuelint-picker]`, closed shadow root,
`pointer-events: none`) plus capture-phase listeners on `window`; both are removed when picking ends.
Limitations: cards inside iframes can't be picked (the script runs in the top frame only); a page listener registered
on `window` in the capture phase before the picker starts can still see events.

### Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Read the page you clicked the toolbar icon on. Lasts until that tab navigates away. |
| `scripting` | Inject `content.js` on demand. |
| `sidePanel` | The UI. |
| `storage` | Settings. |
| `optional_host_permissions` (`https://issuelint.com/*`) | Store build: only the API origin, requested on demand. Developer build supports configurable origins. |

No install-time `<all_urls>` host permission, no `tabs` permission, no persistent content scripts, no remote code. The store build requests only `https://issuelint.com/*` at runtime; it never requests persistent access to the source page. Click the toolbar icon to grant temporary `activeTab` access. `npm run build:dev` creates a separate `dist-dev/` developer-only package with configurable endpoints and optional per-site access. Never upload `dist-dev/` to the store.

If Re-extract says the page needs access, click the toolbar icon (or Alt+Shift+L) once on that tab.
Chrome blocks all extensions on `chrome://` pages and the Web Store.

## Settings

Open the gear button in the side panel. The store build has a fixed IssueLint backend. The configurable backend fields described below are developer-build only. A legacy key for another endpoint is never sent to the store endpoint. Local storage is restricted to trusted extension contexts. Forget access code removes the key; Reset data consent clears versioned, local-only consent. Before either analysis, the panel discloses data transfer and requires affirmative consent. The local secret guard blocks likely credentials; it cannot detect every sensitive item. Oversized DOMs fail closed; select a smaller area. The separate sun/moon button toggles Light/Dark and remembers the choice locally. Quick Scan and Detailed Analysis are visible together in IssueLint mode; custom mode has one Analyze Task button. No mock switch is shipped. Tests use an isolated local mock API.

| Setting | Stored in | Notes |
| --- | --- | --- |
| **Backend** | `chrome.storage.sync` (`MODE`) | `IssueLint` (default) or `Custom endpoint`; the two IssueLint review buttons choose the analysis flow |
| **IssueLint server** | `sync` (`SERVER_URL`) | Default `https://issuelint.com`. `http://` only for `localhost` (e.g. `http://localhost:8787` for local dev) |
| **API URL** | `sync` (`API_URL`) | Custom endpoint only |
| **Preview access code / API key** | `chrome.storage.local` (`API_KEY`) | Sent as `Authorization: Bearer …`. Never synced. For IssueLint this is the private-preview code you use on the website, or the separately provisioned store-reviewer code (analysis routes only) (the Worker's `PREVIEW_TOKEN`, ≥24 characters) |

On Save (and on the first Analyze), Chrome asks for access to the server's origin. For store builds this is only issuelint.com.

## What Analyze sends

All modes: `POST`, `Content-Type: application/json`, `X-Request-ID: <uuid>`, Bearer key if set,
`credentials: "omit"`, redirects rejected, 180-second timeout per request, cancellable. Detailed Analysis performs at most two sequential requests.

### IssueLint · Quick Scan → `POST <server>/api/quick-scan`
### IssueLint · Detailed Analysis → same Quick Scan, then optional `POST <server>/api/explain-scan`

Body matches the Worker's task contract (`worker/schema.ts`), with the web app's paste-flow defaults:

```json
{ "title": "<page title, or first Markdown line>", "description": "<edited Markdown>", "type": "General", "domain": "Other" }
```

- Title ≤ 180 characters; description ≤ **6,500** characters; no silent truncation.
- The page URL is **not** added to the task text.
- Quick Scan calls Gemini once. It validates all 11 ordered assessments and their selected confidence values, then displays OK, NOT OK, N/A and NEEDS REVIEW (confidence strictly below 70%). Exactly 70% is not NEEDS REVIEW.
- Detailed Analysis uses the identical submitted task plus the ordered original Gemini assessments and confidence values in `X-Scan-Assessments` and `X-Scan-Confidence`. It requests GPT-OSS explanations only if a gate is NOT OK or NEEDS REVIEW. No second screening, independent audit, reclassification or automatic retry. Legacy `analyze_v2` settings migrate to IssueLint; the explicit Detailed Analysis button selects this flow. Legacy `MOCK_MODE` is ignored.
- Privacy: the same task is sent to Gemini via IssueLint, and only when needed to Cloudflare Workers AI (GPT-OSS 120B). Mock fixtures remain test-only; release builds never return sample results.
- Explanation fields: reason, verified source evidence (if available), Clarify, Suggested Fix and priority (optional). A source-evidence warning is preserved when an invalid quote was removed. Missing or partial explanations never erase Gemini decisions; NEEDS REVIEW is uncertainty, not a confirmed defect.
- The legacy `/api/analyze-v2` route remains an independent admin audit, not a Clipper mode. No backend changes.
- Screening errors display the Worker's message and request ID. An explanation error retains the screening result. No issues flagged does not prove correctness.

### Custom endpoint → `POST <API_URL>`

```json
{ "source_url": "https://…", "page_title": "…", "markdown": "…" }
```

Expected response (extra fields ignored; also accepted wrapped as `{ "analysis": { … } }`):

```json
{
  "status": "ready | needs_clarification | blocked",
  "summary": "One-paragraph overview.",
  "counts": { "gaps": 3, "clear": 7, "not_applicable": 1 },
  "checks": [
    {
      "dimension": "completion",
      "assessment": "gap | clear | not_applicable",
      "severity": "critical | important | suggestion",
      "title": "No definition of done",
      "detail": "Why this is a gap.",
      "evidence": ["exact quote from the task"],
      "question": "Clarification question to ask."
    }
  ],
  "findings": []
}
```

`checks` drives counts and the "Other dimensions" chips; `findings` (same fields) can be sent instead and wins
when present; `counts` is derived when omitted.

## Layout

```
extension/
  manifest.json          MV3 manifest (version stamped from package.json at build)
  package.json
  vite.config.ts         two builds: side panel + module service worker, then content.js as one IIFE
  tsconfig.json
  public/icons/          toolbar icons
  scripts/make-icons.mjs
  src/
    background.ts        toolbar click → open panel → ask it to extract
    content.ts           selection → modal → Defuddle page pipeline, Turndown + GFM; picker messaging
    picker.ts            Pick card overlay, container resolution, event blocking
    sidepanel.html
    sidepanel.ts         UI, settings, analyze flow, scorecard rendering (textContent only)
    styles.css           light and dark themes
    lib/                 IssueLint request mapping, api client, URL checks, settings, scorecard normalizer, fixed-decision review orchestration, mock data, Markdown cleanup
  test/                  node:test unit tests + Playwright extraction and picker tests
```

Consent details expand before agreement and collapse to an accessible summary after agreement. Expand the summary to review or revoke consent; Settings still offers Reset data consent. The action footer occupies reserved viewport space. Copy raw response copies the entire formatted JSON locally without another request or additional Chrome permission.
