import { ApiError, postAnalysis } from "./lib/api.ts";
import { hasLikelySecret } from "./lib/sensitive.ts";
import { CONSENT_KEY, consentScope } from "./lib/consent.ts";
declare const __CLIPPER_DEVELOPER__: boolean;
const DEVELOPER = __CLIPPER_DEVELOPER__;
import { charsLabel, gapLabel } from "./lib/format.ts";
import { buildRequestBody, checkPreviewCode, ISSUELINT_LIMITS, resolveTarget } from "./lib/issuelint.ts";
import { reviewIssueLint } from "./lib/review.ts";
import {
  dimensionLabel, groupByDimension, normalizeScorecard, ScorecardError, STATUS_LABELS,
  type Mark, type Scorecard, type ScorecardFinding,
} from "./lib/scorecard.ts";
import {
  DEFAULT_SETTINGS, isIssueLintMode, loadSettings, restrictSettings, saveSettings, type BackendMode, type Settings,
} from "./lib/settings.ts";
import {
  PICKER_PORT, SOFT_LIMIT_CHARS, isExtractionResult, type ExtractionResult, type PanelMessage, type PickerCommand, type PickerEvent, type SourceMode,
} from "./lib/types.ts";

// ---------- DOM ----------
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  reextract: $<HTMLButtonElement>("reextract"),
  themeToggle: $<HTMLButtonElement>("theme-toggle"),
  settingsToggle: $<HTMLButtonElement>("settings-toggle"),
  settings: $<HTMLElement>("settings"),
  backendField: $<HTMLElement>("backend-field"),
  consent: $<HTMLInputElement>("data-consent"),
  consentToggle: $<HTMLButtonElement>("consent-toggle"),
  consentDetails: $<HTMLElement>("consent-details"),
  consentHeading: $<HTMLElement>("data-heading"),
  disclosure: $<HTMLElement>("data-disclosure"),
  consentStatus: $<HTMLElement>("consent-status"),
  resetConsent: $<HTMLButtonElement>("reset-consent"),
  forgetCode: $<HTMLButtonElement>("forget-code"),
  settingsForm: $<HTMLFormElement>("settings-form"),
  mode: $<HTMLSelectElement>("mode"),
  serverUrl: $<HTMLInputElement>("server-url"),
  serverUrlField: $<HTMLElement>("server-url-field"),
  apiUrl: $<HTMLInputElement>("api-url"),
  apiUrlField: $<HTMLElement>("api-url-field"),
  apiKeyLabel: $<HTMLElement>("api-key-label"),
  privacyHint: $<HTMLElement>("privacy-hint"),
  backendBadge: $<HTMLElement>("backend-badge"),
  backendBadgeText: $<HTMLElement>("backend-badge-text"),
  limitHint: $<HTMLElement>("limit-hint"),
  apiKey: $<HTMLInputElement>("api-key"),
  apiKeyReveal: $<HTMLButtonElement>("api-key-reveal"),
  settingsStatus: $<HTMLElement>("settings-status"),
  urlBadge: $<HTMLElement>("url-badge"),
  notice: $<HTMLElement>("notice"),
  noticeText: $<HTMLElement>("notice-text"),
  noticeAction: $<HTMLButtonElement>("notice-action"),
  pick: $<HTMLButtonElement>("pick"),
  pickLabel: $<HTMLElement>("pick-label"),
  segments: Array.from(document.querySelectorAll<HTMLElement>(".segmented .seg")),
  charCount: $<HTMLElement>("char-count"),
  pageTitle: $<HTMLElement>("page-title"),
  markdown: $<HTMLTextAreaElement>("markdown"),
  copy: $<HTMLButtonElement>("copy"),
  copyStatus: $<HTMLElement>("copy-status"),
  analyze: $<HTMLButtonElement>("analyze"),
  detailed: $<HTMLButtonElement>("analyze-detailed"),
  cancel: $<HTMLButtonElement>("cancel"),
  results: $<HTMLElement>("results"),
};

/** Tiny element builder; all user/page/API text goes through textContent, never innerHTML. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string; attrs?: Record<string, string> } = {},
  ...children: (Node | null | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) el.setAttribute(k, v);
  for (const c of children) if (c) el.append(c);
  return el;
}

// ---------- State ----------
let settings: Settings = { ...DEFAULT_SETTINGS };
let ready = false;
let acceptedScope: string | null = null;
let consentExpanded = true;
let lastConsentGranted = false;
/** Origin pattern Chrome has already granted for the current backend, if any. */
let grantedPattern: string | null = null;
let extraction: ExtractionResult | null = null;
let extractedTabId: number | null = null;
let extracting = false;
let analysis: AbortController | null = null;
let requestingPermission = false;
let activeMode: BackendMode | null = null;

const SOURCE_LABELS: Record<SourceMode, string> = { selection: "Selection", modal: "Modal", card: "Card", page: "Full Page" };

/** Active "Pick card" session: the tab it runs in and, once the content script connects, its port. */
let picker: { tabId: number; port: chrome.runtime.Port | null } | null = null;

// ---------- Notices ----------
function showNotice(message: string, kind: "error" | "info" = "error", action?: { label: string; run: () => void }) {
  ui.notice.hidden = false;
  ui.notice.dataset.kind = kind;
  ui.noticeText.textContent = message;
  ui.noticeAction.hidden = !action;
  ui.noticeAction.onclick = action ? () => action.run() : null;
  if (action) ui.noticeAction.textContent = action.label;
}
function clearNotice() {
  ui.notice.hidden = true;
  ui.noticeAction.onclick = null;
}

// ---------- Extraction ----------
async function activeTab(): Promise<chrome.tabs.Tab | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function isRestrictedUrl(url: string | undefined): boolean {
  return !!url && /^(chrome|edge|about|devtools|view-source|chrome-extension|chrome-search):/i.test(url)
    || !!url && /^https:\/\/(chrome\.google\.com\/webstore|chromewebstore\.google\.com)/i.test(url);
}

function describeInjectionError(err: unknown, tab: chrome.tabs.Tab) {
  const message = err instanceof Error ? err.message : String(err);
  if (isRestrictedUrl(tab.url) || /cannot be scripted|extensions gallery|chrome:\/\//i.test(message)) {
    showNotice("Chrome does not allow extensions to read this page (browser or Web Store pages). Open the task page and try again.");
    return;
  }
  if (/CLIP_TOO_LARGE/.test(message)) {
    showNotice("This page is too large to safely exclude hidden content. Select the task text or use Pick card.");
    return;
  }
  if (/permission|cannot access/i.test(message)) {
    let origin = "";
    try {
      origin = tab.url ? new URL(tab.url).origin : "";
    } catch { /* unknown origin */ }
    const grant = DEVELOPER && origin && /^https?:/.test(origin)
      ? {
          label: `Always allow on ${new URL(origin).hostname}`,
          run: () => {
            chrome.permissions.request({ origins: [`${origin}/*`] }).then((ok) => {
              if (ok) void extract();
            }, () => undefined);
          },
        }
      : undefined;
    showNotice(
      "IssueLint needs access to this page. Click the IssueLint toolbar icon (or press Alt+Shift+L) to grant one-time access, then Re-extract.",
      "error",
      grant,
    );
    return;
  }
  showNotice("Could not extract this page. Reload the tab and try again.");
}

async function extract(tabId?: number) {
  if (!ready || extracting || analysis || requestingPermission) return;
  cancelPicker();
  extracting = true;
  ui.reextract.disabled = true;
  ui.reextract.classList.add("is-busy");
  try {
    const tab = tabId !== undefined ? await chrome.tabs.get(tabId) : await activeTab();
    if (!tab?.id) {
      showNotice("No active tab found.");
      return;
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      const [injection] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => (globalThis as { __issuelintClipperExtract?: () => unknown }).__issuelintClipperExtract?.(),
      });
      const result = injection?.result as ExtractionResult | undefined;
      if (!isExtractionResult(result)) throw new Error("Extraction returned no result");
      clearNotice();
      setExtraction(result, tab.id);
      if (!result.markdown.trim()) {
        showNotice("No readable text was found on this page. Try selecting the task text and Re-extract.", "info");
      } else if (result.truncated) {
        showNotice("The page was very long, so the clip was cut at 100,000 characters. Trim it before analyzing.", "info");
      }
    } catch (err) {
      describeInjectionError(err, tab);
    }
  } finally {
    extracting = false;
    ui.reextract.disabled = false;
    ui.reextract.classList.remove("is-busy");
  }
}

// ---------- Pick card / area ----------
function setPickUi(active: boolean) {
  ui.pick.setAttribute("aria-pressed", String(active));
  ui.pickLabel.textContent = active ? "Picking… Esc to cancel" : "Pick card";
  ui.pick.title = active
    ? "Click a card or area on the page. Hold Shift for the exact element. Esc or click here to cancel."
    : "Pick a card or area on the page. Hold Shift for the exact element; Esc cancels.";
}

async function togglePicker() {
  if (picker) {
    cancelPicker();
    return;
  }
  if (analysis || extracting) return;
  const tab = await activeTab();
  if (!tab?.id) {
    showNotice("No active tab found.");
    return;
  }
  const tabId = tab.id;
  picker = { tabId, port: null };
  setPickUi(true);
  clearNotice();
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    const start: PickerCommand = { type: "START_ELEMENT_PICKER" };
    await chrome.tabs.sendMessage(tabId, start);
  } catch (err) {
    if (picker?.tabId === tabId) endPicker();
    describeInjectionError(err, tab);
  }
}

/** Ends the session locally and tells the page to remove its overlay (idempotent). */
function cancelPicker() {
  const current = picker;
  if (!current) return;
  endPicker();
  const cancel: PickerCommand = { type: "CANCEL_ELEMENT_PICKER" };
  if (current.port) {
    try {
      current.port.postMessage(cancel);
      current.port.disconnect();
    } catch {
      // Port already closed: the page has torn down on its own.
    }
  } else {
    chrome.tabs.sendMessage(current.tabId, cancel).catch(() => undefined);
  }
}

function endPicker() {
  picker = null;
  setPickUi(false);
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== PICKER_PORT || port.sender?.id !== chrome.runtime.id || port.sender.frameId !== 0) return;
  // Every open side panel (one per window) hears this; only the one that started the picker answers.
  if (!picker || port.sender?.tab?.id !== picker.tabId || picker.port) return;
  const session = picker;
  session.port = port;
  port.onMessage.addListener((event: PickerEvent) => {
    if (picker !== session) return;
    endPicker();
    if (event?.type === "ELEMENT_PICKED" && isExtractionResult(event.result)) {
      setExtraction(event.result, session.tabId);
      if (!event.result.markdown.trim()) {
        showNotice("That area has no readable text. Try a larger area, or hold Shift for the exact element.", "info");
      } else if (event.result.truncated) {
        showNotice("The picked area was very long, so the clip was cut at 100,000 characters. Trim it before analyzing.", "info");
      }
    } else if (event?.type === "ELEMENT_PICKER_CANCELLED" && event.reason === "extract_failed") {
      showNotice("Could not read that area. Try another one, or Re-extract the page.");
    }
  });
  port.onDisconnect.addListener(() => {
    if (picker === session) endPicker();
  });
});

function setExtraction(result: ExtractionResult, tabId: number) {
  extraction = result;
  extractedTabId = tabId;
  ui.markdown.value = result.markdown;
  setSegment(result.sourceMode);
  ui.pageTitle.textContent = result.title;
  setUrlBadge(result.url);
  ui.results.hidden = true;
  ui.results.replaceChildren();
  updateCount();
}

function setSegment(mode: SourceMode | null) {
  for (const seg of ui.segments) {
    const active = seg.dataset.mode === mode;
    seg.classList.toggle("is-active", active);
    if (active) seg.setAttribute("aria-current", "true");
    else seg.removeAttribute("aria-current");
    seg.title = active ? `Extracted from: ${SOURCE_LABELS[mode as SourceMode]}` : "";
  }
}

function setUrlBadge(url: string) {
  ui.urlBadge.title = url;
  try {
    const u = new URL(url);
    ui.urlBadge.textContent = `${u.hostname}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    ui.urlBadge.textContent = url;
  }
  ui.urlBadge.classList.remove("is-stale");
}

function updateCount() {
  const n = ui.markdown.value.trim().length;
  const hard = isIssueLintMode(settings.mode);
  const limit = hard ? ISSUELINT_LIMITS.description : SOFT_LIMIT_CHARS;
  ui.charCount.textContent = charsLabel(n, limit);
  ui.charCount.dataset.level = n === 0 ? "empty" : n > limit ? "over" : n > limit * 0.85 ? "near" : "ok";
  ui.charCount.title = hard
    ? `IssueLint accepts up to ${limit.toLocaleString()} characters of task text.`
    : n > limit
      ? "Above the recommended 8,000 characters. Trim unrelated content for a sharper review."
      : "Recommended maximum: 8,000 characters.";
  const overHard = hard && n > limit;
  ui.limitHint.hidden = !overHard;
  ui.limitHint.textContent = overHard
    ? `IssueLint accepts up to ${limit.toLocaleString()} characters. Trim ${(n - limit).toLocaleString()} more to analyze.`
    : "";
  ui.copy.disabled = n === 0;
  const disabled = !ready || !consentGranted() || n === 0 || overHard || !!analysis || requestingPermission;
  ui.analyze.disabled = disabled;
  ui.detailed.disabled = disabled;
  ui.detailed.hidden = !hard;
}

function markStale(reason: string) {
  if (!extraction) return;
  ui.urlBadge.classList.add("is-stale");
  ui.urlBadge.title = `${extraction.url}\n${reason}`;
}

// ---------- Copy ----------
async function copyMarkdown() {
  try {
    await navigator.clipboard.writeText(ui.markdown.value);
    flash(ui.copyStatus, "Copied");
  } catch {
    ui.markdown.select();
    flash(ui.copyStatus, "Press Ctrl/Cmd+C");
  }
}

function flash(el: HTMLElement, text: string) {
  el.textContent = text;
  window.setTimeout(() => {
    if (el.textContent === text) el.textContent = "";
  }, 2000);
}

// ---------- Analyze ----------
function requestOrigin(pattern: string): Promise<boolean> {
  // Must be called before any await in a click handler so Chrome can show the prompt.
  return chrome.permissions.request({ origins: [pattern] }).then(
    (ok) => {
      if (ok) grantedPattern = pattern;
      return ok;
    },
    () => false,
  );
}

async function analyzeTask(requestedMode: "quick_scan" | "analyze_v2") {
  if (!ready || !consentGranted() || !ui.markdown.value.trim() || analysis || requestingPermission) return;
  cancelPicker();
  const mode: BackendMode = settings.mode === "custom" ? "custom" : requestedMode;
  const current = { ...settings, mode };
  if (hasLikelySecret((extraction?.title ?? "") + "\n" + ui.markdown.value) || (mode === "custom" && hasLikelySecret(extraction?.url ?? ""))) {
    showNotice("Possible credential or sensitive URL detected. Remove it from the task or select a safer area before analyzing. Nothing was sent.");
    return;
  }

  // Everything before the permission prompt stays synchronous to keep the click's user gesture.
  const body = buildRequestBody(mode, {
    url: extraction?.url ?? "",
    title: extraction?.title ?? "",
    markdown: ui.markdown.value,
  });
  if (!body.ok) {
    showNotice(body.error);
    return;
  }
  const resolved = resolveTarget(current);
  if (!resolved.ok) {
    openSettings();
    showNotice(resolved.error);
    return;
  }
  if (isIssueLintMode(mode)) {
    const codeError = checkPreviewCode(current.apiKey);
    if (codeError) {
      openSettings();
      showNotice(codeError);
      return;
    }
  }
  const target = resolved.value;
  if (grantedPattern !== target.originPattern) {
    requestingPermission = true;
    updateCount();
    try {
      if (!(await requestOrigin(target.originPattern))) {
        showNotice(`Access to ${new URL(target.url).hostname} was not granted, so nothing was sent.`);
        return;
      }
    } finally {
      requestingPermission = false;
      updateCount();
    }
  }

  if (!consentGranted() || consentScope(current.mode, current.serverUrl, current.apiUrl) !== currentScope()) return;
  clearNotice();
  const controller = new AbortController();
  analysis = controller;
  activeMode = mode;
  setLoading(true, current);
  try {
    const request = { url: target.url, body: body.value, apiKey: current.apiKey, signal: controller.signal };
    const raw = isIssueLintMode(mode)
      ? await reviewIssueLint({ ...request, detailed: mode === "analyze_v2", onExplaining: () => {
          const progress = ui.results.querySelector(".loading span:last-child");
          if (progress) progress.textContent = "Explaining NOT OK and NEEDS REVIEW gates…";
        } })
      : await postAnalysis(request);
    controller.signal.throwIfAborted();
    renderScorecard(normalizeScorecard(raw), raw);
  } catch (err) {
    if (controller.signal.aborted) {
      ui.results.hidden = true;
      showNotice("Analysis cancelled.", "info");
    } else if (err instanceof ApiError) {
      renderError(err.message, err.requestId);
    } else if (err instanceof ScorecardError) {
      renderError(`Unexpected response format: ${err.message}`);
    } else {
      renderError("Something went wrong while analyzing the task.");
    }
  } finally {
    analysis = null;
    activeMode = null;
    setLoading(false);
  }
}

function setLoading(loading: boolean, current: Settings = settings) {
  ui.cancel.hidden = !loading;
  updateActionLabels();
  ui.analyze.classList.toggle("is-busy", loading && activeMode !== "analyze_v2");
  ui.detailed.classList.toggle("is-busy", loading && activeMode === "analyze_v2");
  ui.results.setAttribute("aria-busy", String(loading));
  ui.markdown.readOnly = loading;
  ui.pick.disabled = loading;
  ui.reextract.disabled = loading || extracting;
  ui.consent.disabled = loading || !ready;
  ui.forgetCode.disabled = loading;
  ui.resetConsent.disabled = loading;
  updateCount();
  if (loading) {
    ui.results.hidden = false;
    ui.results.replaceChildren(
      resultsHead(),
      h("div", { class: "loading" },
        h("span", { class: "spinner", attrs: { "aria-hidden": "true" } }),
        h("span", { text: loadingText(current.mode) })),
      h("div", { class: "skeleton" }), h("div", { class: "skeleton short" }), h("div", { class: "skeleton" }),
    );
  }
}

function loadingText(mode: BackendMode): string {
  if (mode === "quick_scan") return "Running Quick Scan…";
  if (mode === "analyze_v2") return "Running Gemini Quick Scan…";
  return "Waiting for the API…";
}

function resultsHead() {
  return h("div", { class: "card-head" },
    h("span", { class: "step", text: "02", attrs: { "aria-hidden": "true" } }),
    h("h2", { class: "kicker" }, h("span", { class: "sr-only", text: "02 " }), document.createTextNode("Review & findings")));
}

function renderError(message: string, requestId?: string) {
  ui.results.hidden = false;
  ui.results.replaceChildren(
    resultsHead(),
    h("div", { class: "result-error" },
      h("span", { class: "kicker kicker-gap", text: "Analysis failed" }),
      h("p", { text: message }),
      requestId ? h("small", { class: "meta mono", text: `Request ID ${requestId}` }) : null),
  );
}

const ENGINE_KICKER: Record<Scorecard["kind"], string> = {
  quick_scan: "Gemini screen",
  detailed: "Gemini + explanations",
  generic: "Custom backend",
};

function renderScorecard(card: Scorecard, raw: unknown) {
  const issueLint = card.kind !== "generic";
  const modePill = h("span", { class: "pill" }, h("i", { class: "dot" }),
    document.createTextNode(card.kind === "quick_scan" ? "Quick Scan" : card.kind === "detailed" ? "Detailed Analysis" : "Custom"));
  const needsAttention = card.counts.gaps > 0 || card.counts.needsReview > 0;
  const headlineText = issueLint
    ? card.counts.gaps ? card.counts.gaps + " NOT OK" + (card.counts.needsReview ? " · " + card.counts.needsReview + " NEEDS REVIEW" : "")
      : card.counts.needsReview ? card.counts.needsReview + " NEEDS REVIEW" : "No issues flagged"
    : card.counts.gaps ? card.counts.gaps + " " + gapLabel(card.counts.gaps).toLowerCase() + " flagged" : "No gaps found";
  const headline = !issueLint && card.status !== "unknown"
    ? h("p", { class: "headline status-" + card.status, text: STATUS_LABELS[card.status] })
    : h("p", { class: "headline " + (card.counts.gaps ? "status-needs_clarification" : needsAttention ? "status-review" : "status-quiet"), text: headlineText });
  const parts: (Node | null)[] = [
    resultsHead(),
    h("div", { class: "engine-row" }, h("span", { class: "kicker kicker-khaki", text: ENGINE_KICKER[card.kind] }), modePill),
    headline,
    stats(card),
    issueLint && card.counts.needsReview
      ? h("p", { class: "review-note", text: "NEEDS REVIEW means Gemini confidence below 70%, not a confirmed defect." }) : null,
    explanationNote(card),
    card.summary ? h("p", { class: "summary", text: card.summary }) : null,
    gateList(card),
  ];
  if (issueLint) {
    parts.push(h("p", { class: "note", text: card.kind === "quick_scan"
      ? "Gemini confidence is not a task quality score. No issue flagged does not prove correctness. Detailed Analysis adds explanations."
      : "Gemini alone decides the gates. GPT-OSS only explains; it cannot change a decision. No issue flagged does not prove correctness." }));
  }
  const rawText = JSON.stringify(raw, null, 2);
  const rawPre = h("pre", { class: "mono", text: rawText });
  const rawDetails = h("details", { class: "raw" }, h("summary", { text: "Raw response" }), rawPre);
  const copyStatus = h("span", { class: "status-text", attrs: { role: "status" } });
  const copyRaw = h("button", { class: "btn btn-small raw-copy", text: "Copy raw response", attrs: { type: "button" } });
  copyRaw.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(rawText);
      flash(copyStatus, "Copied");
    } catch {
      // No additional clipboard permission: reveal and select the full JSON for manual copying.
      rawDetails.open = true;
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(rawPre);
        selection.removeAllRanges();
        selection.addRange(range);
        flash(copyStatus, "Press Ctrl/Cmd+C");
      } else flash(copyStatus, "Select the JSON to copy");
    }
  });
  parts.push(h("div", { class: "raw-row" }, h("div", { class: "raw-actions" }, copyRaw, copyStatus), rawDetails));
  ui.results.hidden = false;
  ui.results.replaceChildren(...parts.filter((p): p is Node => !!p));
}

function stats(card: Scorecard) {
  const tile = (value: number, label: string, kind: string) =>
    h("div", { class: "stat stat-" + kind },
      h("span", { class: "stat-value", text: String(value) }),
      h("span", { class: "stat-label", text: label }));
  if (card.kind === "generic") {
    return h("div", { class: "stats" },
      tile(card.counts.gaps, gapLabel(card.counts.gaps), "gap"),
      tile(card.counts.clear, "Clear", "clear"),
      tile(card.counts.notApplicable, "Not applicable", "na"));
  }
  return h("div", { class: "stats stats-four" },
    tile(card.counts.clear, "OK", "clear"),
    tile(card.counts.gaps, "NOT OK", "gap"),
    tile(card.counts.needsReview, "NEEDS REVIEW", "review"),
    tile(card.counts.notApplicable, "N/A", "na"));
}

function explanationNote(card: Scorecard) {
  const explanation = card.explanation;
  if (!explanation || explanation.status === "not_needed") return null;
  if (explanation.status === "unavailable" || explanation.status === "partial") {
    return h("p", { class: "explanation-note explanation-warn",
      text: "Explanation unavailable for " + explanation.unavailable.map(dimensionLabel).join(", ") + ". Gemini decisions retained." });
  }
  return h("p", { class: "explanation-note", text: "GPT-OSS explained the selected gates without changing Gemini's decisions." });
}

const PILL: Record<Mark, { icon: string; text: string }> = {
  issue: { icon: "✕", text: "NOT OK" },
  pass: { icon: "✓", text: "OK" },
  not_applicable: { icon: "–", text: "N/A" },
  review: { icon: "?", text: "NEEDS REVIEW" },
};

function statusPill(mark: Mark, generic: boolean) {
  const p = PILL[mark];
  const label = generic && mark === "issue" ? "Gap" : generic && mark === "pass" ? "Clear" : p.text;
  return h("span", { class: "gate-pill gate-" + mark },
    h("span", { attrs: { "aria-hidden": "true" }, text: p.icon }), document.createTextNode(label));
}

/** Display all fixed Gemini gates; expand either red or yellow explanations. */
function gateList(card: Scorecard) {
  const byDim = new Map(groupByDimension(card.findings));
  const rows: { dimension: string; mark: Mark; meta: string }[] = card.dimensions.map(d => ({
    dimension: d.dimension, mark: d.mark,
    meta: d.confidence !== undefined ? (d.confidence * 100).toFixed(1) + "%" +
      (d.mark === "review" ? " · " + d.decision : "") : "",
  }));
  for (const dim of byDim.keys()) {
    if (!rows.some(r => r.dimension === dim)) rows.push({ dimension: dim, mark: "issue", meta: "" });
  }
  if (!rows.length) return h("p", { class: "note", text: "No findings reported." });
  let opened = false;
  return h("ul", { class: "gates" }, ...rows.map(r => {
    const label = h("span", { class: "gate-label", text: dimensionLabel(r.dimension) });
    const meta = r.meta ? h("span", { class: "gate-meta", text: r.meta }) : null;
    const findings = byDim.get(r.dimension);
    const missing = card.explanation?.unavailable.some(d => d === r.dimension);
    const pill = statusPill(r.mark, card.kind === "generic");
    const className = "gate mark-" + r.mark;
    if (findings?.length || missing) {
      const details = h("details", { class: "gate-details" },
        h("summary", { class: "gate-row" }, h("span", { class: "chev", attrs: { "aria-hidden": "true" }, text: "›" }), label, meta, pill),
        h("div", { class: "gate-body" }, ...(findings ?? []).map(findingItem),
          missing ? h("p", { class: "note", text: "Explanation unavailable; Gemini decision retained." }) : null));
      if (!opened) details.open = opened = true;
      return h("li", { class: className + " gate-has-findings" }, details);
    }
    return h("li", { class: className }, h("div", { class: "gate-row" }, h("span", { class: "chev chev-blank", attrs: { "aria-hidden": "true" } }), label, meta, pill));
  }));
}

function findingItem(f: ScorecardFinding) {
  const unverified = f.detail.startsWith("⚠ [Source evidence not verified] ");
  return h("article", { class: "finding" },
    h("div", { class: "finding-head" },
      f.severity ? h("span", { class: "sev sev-" + f.severity.replace(/[^a-z]/g, ""), text: f.severity }) : null,
      f.priority && f.priority !== "none" ? h("span", { class: "sev", text: "Priority: " + f.priority }) : null,
      h("h4", { text: f.issue })),
    f.detail ? h("p", { class: unverified ? "finding-detail explanation-warn" : "finding-detail", text: f.detail }) : null,
    ...f.evidence.map(q => h("blockquote", { text: q })),
    unverified ? h("p", { class: "note", text: "Verify the explanation against the original task before acting on it." }) : null,
    f.question ? h("p", { class: "question" }, h("span", { class: "question-label", text: f.priority === undefined ? "Ask" : "Clarify" }), document.createTextNode(f.question)) : null,
    f.fix ? h("div", { class: "suggested-fix" }, h("span", { class: "question-label", text: "Suggested Fix" }),
      h("p", { text: f.fix })) : null);
}

// ---------- Settings ----------
function applySettingsToForm() {
  ui.mode.value = settings.mode === "custom" ? "custom" : "quick_scan";
  ui.serverUrl.value = settings.serverUrl;
  ui.apiUrl.value = settings.apiUrl;
  ui.apiKey.value = settings.apiKey;
  syncModeFields(settings.mode);
  applyBadges();
}

function applyBadges() {
  ui.backendBadgeText.textContent = settings.mode === "custom" ? "Custom" : "IssueLint";
  ui.backendBadge.title = `Backend: ${ui.backendBadgeText.textContent}`;
  updateActionLabels();
  syncConsent();
  updateCount();
}

/** Shows the fields that apply to the mode currently selected in the form (not yet saved). */
function syncModeFields(mode: BackendMode) {
  const issuelint = isIssueLintMode(mode);
  ui.backendField.hidden = !DEVELOPER;
  ui.serverUrlField.hidden = !DEVELOPER || !issuelint;
  ui.apiUrlField.hidden = !DEVELOPER || issuelint;
  ui.apiKeyLabel.textContent = issuelint ? "Preview access code" : "API key (optional)";
  ui.privacyHint.textContent = issuelint
    ? "Quick Scan sends the title and text to IssueLint for Gemini screening. Detailed Analysis adds GPT-OSS explanations when needed. Submit only non-sensitive content."
    : "Sends the page URL, title and Markdown to your endpoint.";
}

function openSettings() {
  ui.settings.hidden = false;
  ui.settingsToggle.setAttribute("aria-expanded", "true");
}

function setSettingsStatus(text: string, kind: "ok" | "error") {
  ui.settingsStatus.textContent = text;
  ui.settingsStatus.dataset.kind = kind;
}

function onSaveSettings(event: SubmitEvent) {
  event.preventDefault();
  if (!ready || analysis || requestingPermission) return;
  const next = restrictSettings({
    mode: ui.mode.value as BackendMode,
    serverUrl: ui.serverUrl.value.trim() || DEFAULT_SETTINGS.serverUrl,
    apiUrl: ui.apiUrl.value.trim(),
    apiKey: ui.apiKey.value.trim(),
  }, DEVELOPER);
  const target = resolveTarget(next);
  if (!target.ok) {
    setSettingsStatus(target.error, "error");
    return;
  }
  if (isIssueLintMode(next.mode)) {
    const codeError = checkPreviewCode(next.apiKey);
    if (codeError) {
      setSettingsStatus(codeError, "error");
      return;
    }
  }
  // Ask for the backend origin while we still hold the click’s user gesture.
  const permission = requestOrigin(target.value.originPattern);

  void (async () => {
    await saveSettings(next, DEVELOPER);
    settings = next;
    const granted = await permission;
    applySettingsToForm();
    if (!granted) setSettingsStatus("Saved, but access to the server was not granted. You will be asked again on Analyze.", "error");
    else setSettingsStatus("Saved", "ok");
  })().catch(() => setSettingsStatus("Could not save settings securely.", "error"));
}

async function refreshGrantedPattern() {
  const target = resolveTarget(settings);
  grantedPattern = target.ok && (await chrome.permissions.contains({ origins: [target.value.originPattern] }))
    ? target.value.originPattern
    : null;
}

function updateActionLabels() {
  ui.analyze.textContent = activeMode === "quick_scan" ? "Scanning…" : activeMode === "custom" ? "Analyzing…" : settings.mode === "custom" ? "Analyze Task" : "✦ Quick Scan";
  ui.detailed.textContent = activeMode === "analyze_v2" ? "Analyzing…" : "◇ Detailed Analysis";
}
const THEME_KEY = "issuelint.clipper.theme.v1";
function applyTheme(theme: "light" | "dark") {
  document.documentElement.dataset.theme = theme;
  const light = theme === "light";
  const label = light ? "Switch to dark theme" : "Switch to light theme";
  ui.themeToggle.title = label;
  ui.themeToggle.setAttribute("aria-label", label);
  ui.themeToggle.setAttribute("aria-pressed", String(light));
}
function initTheme() {
  try { applyTheme(localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"); }
  catch { applyTheme("dark"); }
}
initTheme();
ui.themeToggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  applyTheme(next);
  try { localStorage.setItem(THEME_KEY, next); } catch { /* unavailable storage */ }
});

function currentScope(): string { return consentScope(settings.mode, settings.serverUrl, settings.apiUrl); }
function consentGranted(): boolean { return acceptedScope === currentScope() && ui.consent.checked; }
function syncConsent() {
  ui.disclosure.textContent = settings.mode === "custom"
    ? "When you analyze, the page URL, title and edited text are sent to your custom endpoint: " + settings.apiUrl + ". Review that operator’s data policy before sending."
    : "When you analyze, the title and edited task text are sent to " + settings.serverUrl + " and Google Gemini. Detailed Analysis may also use Cloudflare Workers AI. Remove confidential and personal information before sending.";
  ui.consent.checked = acceptedScope === currentScope();
  if (!ui.consent.checked) consentExpanded = true;
  else if (!lastConsentGranted) consentExpanded = false;
  lastConsentGranted = ui.consent.checked;
  syncConsentLayout();
  ui.consent.disabled = !ready || !!analysis;
  ui.consentStatus.textContent = ui.consent.checked ? "Consent recorded on this device. Reset it in Settings." : "Required before analysis. No task is sent until you choose an analysis action.";
}
function syncConsentLayout() {
  const granted = consentGranted();
  ui.consentToggle.hidden = !granted;
  ui.consentHeading.hidden = granted;
  ui.consentDetails.hidden = granted && !consentExpanded;
  ui.consentToggle.setAttribute("aria-expanded", String(granted && consentExpanded));
}
ui.consentToggle.addEventListener("click", () => {
  if (!consentGranted()) return;
  consentExpanded = !consentExpanded;
  syncConsentLayout();
});
function storeConsent(scope: string | null) {
  acceptedScope = scope;
  try { if (scope) localStorage.setItem(CONSENT_KEY, scope); else localStorage.removeItem(CONSENT_KEY); } catch { /* memory-only consent */ }
  syncConsent();
  updateCount();
}
ui.consent.addEventListener("change", () => {
  storeConsent(ui.consent.checked ? currentScope() : null);
  if (consentGranted()) ui.consentToggle.focus();
});
ui.resetConsent.addEventListener("click", () => { if (!analysis && !requestingPermission) storeConsent(null); });
ui.forgetCode.addEventListener("click", () => {
  if (!ready || analysis || requestingPermission) return;
  void saveSettings({ ...settings, apiKey: "" }, DEVELOPER).then(() => {
    settings = { ...settings, apiKey: "" }; ui.apiKey.value = ""; setSettingsStatus("Access code removed.", "ok");
  }).catch(() => setSettingsStatus("Could not remove access code.", "error"));
});

// ---------- Wiring ----------
ui.reextract.addEventListener("click", () => void extract());
ui.pick.addEventListener("click", () => void togglePicker());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && picker) {
    e.preventDefault();
    cancelPicker();
  }
});
ui.copy.addEventListener("click", () => void copyMarkdown());
ui.analyze.addEventListener("click", () => void analyzeTask("quick_scan"));
ui.detailed.addEventListener("click", () => void analyzeTask("analyze_v2"));
ui.cancel.addEventListener("click", () => analysis?.abort());
ui.markdown.addEventListener("input", updateCount);
ui.settingsForm.addEventListener("submit", onSaveSettings);
ui.mode.addEventListener("change", () => syncModeFields(ui.mode.value as BackendMode));
ui.settingsToggle.addEventListener("click", () => {
  const open = ui.settings.hidden;
  ui.settings.hidden = !open;
  ui.settingsToggle.setAttribute("aria-expanded", String(open));
  if (open) (DEVELOPER ? ui.mode : ui.apiKey).focus();
});
ui.apiKeyReveal.addEventListener("click", () => {
  const reveal = ui.apiKey.type === "password";
  ui.apiKey.type = reveal ? "text" : "password";
  ui.apiKeyReveal.textContent = reveal ? "Hide" : "Show";
  ui.apiKeyReveal.setAttribute("aria-pressed", String(reveal));
});

chrome.runtime.onMessage.addListener((message: PanelMessage, sender) => {
  if (sender.id !== chrome.runtime.id || sender.tab || (sender.url && sender.url !== chrome.runtime.getURL("background.js"))) return;
  if (message?.type === "clipper:extract" && Number.isInteger(message.tabId) && message.tabId >= 0) void extract(message.tabId);
});
chrome.tabs.onActivated.addListener(({ tabId }) => {
  if (picker && tabId !== picker.tabId) cancelPicker();
  if (extractedTabId !== null && tabId !== extractedTabId) markStale("Active tab changed — click Re-extract to clip it.");
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (picker && tabId === picker.tabId && info.status === "loading") cancelPicker();
  if (tabId === extractedTabId && info.status === "complete") markStale("The page reloaded — click Re-extract to refresh.");
});
chrome.storage.onChanged.addListener(() => {
  if (!ready) return;
  void loadSettings(DEVELOPER).then(async (s) => {
    settings = s;
    await refreshGrantedPattern();
    applyBadges();
  }).catch(() => { ready = false; settings = { ...DEFAULT_SETTINGS }; syncConsent(); updateCount(); showNotice("Secure settings are unavailable. Reopen the extension."); });
});

async function init() {
  settings = await loadSettings(DEVELOPER);
  await refreshGrantedPattern();
  try { acceptedScope = localStorage.getItem(CONSENT_KEY); } catch { /* memory-only consent */ }
  ready = true;
  applySettingsToForm();
  await extract();
}

void init().catch(() => { ready = false; syncConsent(); updateCount(); showNotice("Secure settings are unavailable. Reopen the extension."); });
