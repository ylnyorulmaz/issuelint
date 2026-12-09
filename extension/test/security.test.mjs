import { test } from "node:test";
import assert from "node:assert/strict";
import { hasLikelySecret } from "../src/lib/sensitive.ts";
import { restrictSettings, DEFAULT_SETTINGS } from "../src/lib/settings.ts";
import { consentScope } from "../src/lib/consent.ts";
import { isExtractionResult } from "../src/lib/types.ts";

test("credential patterns block risky submissions without matching ordinary tickets", () => {
  for (const s of ["password=exampleSecret12345", "https://example.com/a?access_token=abc", "-----BEGIN PRIVATE KEY-----", "ghp_"+"a".repeat(36), "https://user:pass@example.com/"]) assert.equal(hasLikelySecret(s),true);
  for (const s of ["Add password reset link", "https://example.com/issues/1?sort=asc", "Fix API key rotation documentation", "Add OAuth callback support"]) assert.equal(hasLikelySecret(s),false);
});
test("store ignores legacy alternate endpoint credentials; developer keeps configuration", () => {
  const legacy = { ...DEFAULT_SETTINGS, mode:"custom", apiUrl:"https://example.com/api", apiKey:"test-only-credential" };
  assert.deepEqual(restrictSettings(legacy,false), DEFAULT_SETTINGS);
  assert.deepEqual(restrictSettings(legacy,true), legacy);
  assert.equal(restrictSettings({...DEFAULT_SETTINGS,serverUrl:"https://example.com",apiKey:"test-only"},false).apiKey,"");
  assert.equal(restrictSettings({...DEFAULT_SETTINGS,apiKey:"test-only"},false).apiKey,"test-only");
});
test("consent is scoped to transfer destination and policy version, not review button", () => {
  assert.equal(consentScope("quick_scan","https://issuelint.com",""),consentScope("analyze_v2","https://issuelint.com/",""));
  assert.notEqual(consentScope("custom","https://issuelint.com","https://example.com/a"),consentScope("custom","https://issuelint.com","https://example.com/b"));
});
test("malformed or oversized extraction messages are rejected", () => {
  const clip={title:"Task",url:"https://example.com/task",markdown:"Task",sourceMode:"card",truncated:false};
  assert.equal(isExtractionResult(clip),true);
  for(const invalid of [null,{...clip,sourceMode:"fake"},{...clip,truncated:0},{...clip,title:1},{...clip,markdown:"x".repeat(100001)}])assert.equal(isExtractionResult(invalid),false);
});
