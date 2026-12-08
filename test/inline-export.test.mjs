import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/create-inline-worker.mjs", import.meta.url));
const jsTag = '<script type="module" crossorigin src="/assets/app.js"></script>';
const cssTag = '<link rel="stylesheet" crossorigin href="/assets/app.css">';
function fixture(t, { extra = "", js = "", css = "" } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "issuelint-inline-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const base = join(cwd, ".cloudflare/output/v1/workers/default");
  mkdirSync(join(base, "assets/assets"), { recursive: true });
  mkdirSync(join(base, "bundle"), { recursive: true });
  writeFileSync(join(base, "assets/index.html"), "<!doctype html><html><head>"+jsTag+cssTag+extra+"</head><body><div id=\"root\"></div></body></html>");
  writeFileSync(join(base, "assets/assets/app.js"), js);
  writeFileSync(join(base, "assets/assets/app.css"), css);
  writeFileSync(join(base, "bundle/index.js"), 'const workerEntry = {fetch(){return new Response("API")}};\nexport { workerEntry as default };');
  return { cwd, run: () => spawnSync(process.execPath, [script], { cwd, encoding: "utf8" }) };
}

test("inline export preserves literal JS/CSS substitution tokens and Solid event properties", async t => {
  const js = 'const tokens = '+JSON.stringify(["$$", "$&", "$'", "$`", "$1", cssTag, jsTag])+'; const el={}; el.$$click=()=>{};';
  const css = '.probe::after {content:"$$ $& $1";}';
  const { cwd, run } = fixture(t, { js, css });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const output = readFileSync(join(cwd,"deploy-inline/index.js"),"utf8");
  const match = output.match(/^const SITE_HTML=(.*);$/m);
  assert.ok(match);
  const html = JSON.parse(match[1]);
  assert.ok(html.includes('<script type="module">'+js.replace(/<\/script/gi,'<\\/script')+'</script>'));
  assert.ok(html.includes('<style>'+css+'</style>'));
  assert.ok(html.includes('<div id="root"></div>'));
  assert.ok(output.includes("pathname==='/mcp'"));
  assert.equal(spawnSync(process.execPath,["--input-type=module","--check"],{input:output,encoding:"utf8"}).status,0);
});

test("inline export still rejects an actual unresolved built asset in HTML", t => {
  const { run } = fixture(t,{extra:'<link rel="modulepreload" href="/assets/missing.js">'});
  const result = run();
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/Unresolved asset URLs/);
});
