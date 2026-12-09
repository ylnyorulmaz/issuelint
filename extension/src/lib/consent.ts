export const CONSENT_VERSION = "2026-12-09.v1";
export const CONSENT_KEY = "issuelint.clipper.data-consent.v1";
export function consentScope(mode: string, serverUrl: string, apiUrl: string): string {
  return CONSENT_VERSION + "|" + (mode === "custom" ? "custom:" + apiUrl : "issuelint:" + serverUrl.replace(/\/$/, ""));
}
