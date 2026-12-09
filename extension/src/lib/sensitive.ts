/** Conservative, local-only guard. Never echo matched values or silently redact user text. */
export function hasLikelySecret(text: string): boolean {
  return /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/.test(text)
    || /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16}|sk-[A-Za-z0-9_-]{20,}|AIza[A-Za-z0-9_-]{30,})\b/.test(text)
    || /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{10,}\b/.test(text)
    || /\b(?:password|passwd|api[_ -]?key|access[_ -]?token|client[_ -]?secret|authorization)\s*[:=]\s*["']?(?:Bearer\s+)?[A-Za-z0-9_+./%=-]{12,}/i.test(text)
    || /[?&](?:token|access_token|api_key|apikey|password|signature|sig|x-amz-signature|code)=[^\s&#)]+/i.test(text)
    || /https?:\/\/[^\s/@:]+:[^\s/@]+@/i.test(text);
}
