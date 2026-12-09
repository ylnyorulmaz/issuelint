export type BackendMode = "quick_scan" | "analyze_v2" | "custom";

export interface Settings {
  mode: BackendMode;
  /** Base URL of an IssueLint deployment (used by quick_scan / analyze_v2). */
  serverUrl: string;
  /** Full endpoint URL for the custom clip-JSON backend. */
  apiUrl: string;
  /** IssueLint preview access code, or the custom backend's Bearer key. */
  apiKey: string;
}

export const DEFAULT_SERVER_URL = "https://issuelint.com";

export const DEFAULT_SETTINGS: Settings = {
  mode: "quick_scan",
  serverUrl: DEFAULT_SERVER_URL,
  apiUrl: "",
  apiKey: "",
};

export const MODE_LABELS: Record<BackendMode, string> = {
  quick_scan: "IssueLint · Quick Scan",
  analyze_v2: "IssueLint · Detailed Analysis",
  custom: "Custom endpoint",
};

export function isIssueLintMode(mode: BackendMode): mode is "quick_scan" | "analyze_v2" {
  return mode === "quick_scan" || mode === "analyze_v2";
}

function parseMode(value: unknown, legacyApiUrl: string): BackendMode {
  if (value === "custom") return value;
  if (value === "quick_scan" || value === "analyze_v2") return "quick_scan"; // migrate prior detailed preference; actions are now explicit
  // Installs from before modes existed had only a custom API_URL.
  return legacyApiUrl ? "custom" : DEFAULT_SETTINGS.mode;
}

/**
 * Non-secret settings live in chrome.storage.sync so they follow the Chrome profile.
 * The access code / API key is kept in chrome.storage.local so it never leaves this device via Chrome Sync.
 */
export async function protectLocalStorage(): Promise<void> {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
}
export function restrictSettings(settings: Settings, developer: boolean): Settings {
  if (developer) return settings;
  // Do not forward a credential previously saved for an unrelated endpoint.
  const official = settings.mode !== "custom" && (settings.serverUrl === DEFAULT_SERVER_URL || settings.serverUrl === DEFAULT_SERVER_URL + "/");
  return { ...DEFAULT_SETTINGS, apiKey: official ? settings.apiKey : "" };
}
export async function loadSettings(developer = false): Promise<Settings> {
  await protectLocalStorage();
  const [synced, local] = await Promise.all([
    chrome.storage.sync.get({
      MODE: null,
      SERVER_URL: DEFAULT_SETTINGS.serverUrl,
      API_URL: DEFAULT_SETTINGS.apiUrl,
    }),
    chrome.storage.local.get({ API_KEY: DEFAULT_SETTINGS.apiKey }),
  ]);
  const apiUrl = typeof synced.API_URL === "string" ? synced.API_URL : "";
  return restrictSettings({
    mode: parseMode(synced.MODE, apiUrl),
    serverUrl: typeof synced.SERVER_URL === "string" && synced.SERVER_URL ? synced.SERVER_URL : DEFAULT_SERVER_URL,
    apiUrl,
    apiKey: typeof local.API_KEY === "string" ? local.API_KEY : "",
  }, developer);
}

export async function saveSettings(next: Settings, developer = false): Promise<void> {
  await protectLocalStorage();
  next = restrictSettings(next, developer);
  await Promise.all([
    chrome.storage.sync.set({
      MODE: next.mode,
      SERVER_URL: next.serverUrl.trim(),
      API_URL: next.apiUrl.trim(),
    }),
    next.apiKey.trim()
      ? chrome.storage.local.set({ API_KEY: next.apiKey.trim() })
      : chrome.storage.local.remove("API_KEY"),
  ]);
}
