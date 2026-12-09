# issuelint-mcp

Before using the private preview, review the [Terms of Service](https://issuelint.com/legal/#terms) and [Privacy Policy](https://issuelint.com/legal/#privacy). Submit only synthetic or non-sensitive work descriptions; live reviews send content to external AI services. The homepage acknowledgment checkbox does not change this client's authentication contract.

## Remote MCP (recommended after deployment)

Connect directly to `https://issuelint.com/mcp` using Streamable HTTP. No local clone, Node.js or npm installation is needed for HTTP-capable clients. Send `Authorization: Bearer <your private preview code>` on every request; do not put the code in the URL. This is private preview authentication, not OAuth. Clients that require OAuth-only discovery are not supported yet. The endpoint is stateless and does not support legacy SSE sessions, server-initiated messages or background jobs.

### Claude Code

```bash
claude mcp add --transport http issuelint https://issuelint.com/mcp --header "Authorization: Bearer YOUR_PREVIEW_CODE"
```

Then run `claude mcp list` and invoke `lint_task` or `lint_markdown` with `mode: quick` or `detailed`. Prefer the client's secure credential storage; do not commit the access code or publish it in examples.

### Cursor (mcp.json)

```json
{
  "mcpServers": {
    "issuelint": {
      "url": "https://issuelint.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_PREVIEW_CODE" }
    }
  }
}
```

Use the remote address only after the PR is merged and the Cloudflare Worker deployment has been verified. A browser navigation to the address is not an MCP handshake. In MCP Inspector, choose Streamable HTTP and supply the same Authorization header. Cross-origin browser calls are rejected; use the Inspector's proxy or a native HTTP client.

## Optional local stdio

An optional stdio [Model Context Protocol](https://modelcontextprotocol.io) server that lets AI coding agents
(Claude Code, Cursor, Windsurf, Claude Desktop) run an **IssueLint pre-flight check** on a task, ticket, spec or
PRD **before writing code**. Detailed mode returns source evidence, clarification questions and suggested fixes when available.

It is a thin client for the IssueLint Worker in this repository. It does not run any model itself.

## What it calls

| Mode | Requests |
| --- | --- |
| `quick` | One POST /api/quick-scan; Gemini Decision 1 screens all eleven gates. |
| `detailed` (default) | One Quick Scan, followed by at most one POST /api/explain-scan for NOT OK and NEEDS REVIEW gates. The exact same task, eleven original assessments and confidences are forwarded. |

No independent audit, reclassification, rewrite, fallback model or automatic retry. Detailed mode skips the explanation request entirely when all gates are OK/N/A at confidence ≥70%. Both routes use the existing preview Bearer code (24–256 characters, no whitespace). The default timeout is 120 seconds **per HTTP request**; latency varies. Configure the MCP host's tool timeout to allow the entire detailed operation.

The task is sent to IssueLint and processed by Google Gemini; detailed mode may also send it to Cloudflare Workers AI (GPT-OSS). Only fixed operational fields are logged to stderr; never task text, generated notes or the key.

## Tools

Both existing tool names are retained. Optional `mode: "quick" | "detailed"` defaults to detailed and is not part of the Worker task payload.

### lint_task

| Field | Type / limits |
| --- | --- |
| title | Required, 1–180 characters |
| description | Required, 1–6,500 characters |
| type | General / Bug / Feature / Improvement / Request (default General) |
| domain | Software / Marketing / Sales / Operations / Other (default Software) |
| criteria, context | Optional, each ≤1,200 |
| scope, outcome, references | Optional, each ≤1,000 |
| mode | quick / detailed (default detailed) |

Total task text ≤8,000 characters. Do not invent facts or acceptance criteria.

### lint_markdown

Pass raw Markdown (required, 1–6,500 characters). Optional `page_title` overrides the derived first-line title; optional `domain` defaults to Software. Optional `source_url` appears only in returned metadata, never in the Worker task. The same optional mode applies.

### Result

Markdown plus structuredContent with all eleven ordered gates:

- `decision`: original Gemini label (OK, NOT OK, N/A).
- `status`: NEEDS REVIEW when confidence <70%, otherwise the original decision; exactly 70% is not yellow.
- `confidence`: Gemini confidence (0–1), not task quality or accuracy.
- `source`: gemini. GPT-OSS adds only an optional explanation containing reason, evidence, question, fix and priority.
- `counts`: ok, notOk, notApplicable, needsReview. Counts are display statuses and sum to 11.
- `explanation.status`: not_requested, not_needed, complete, partial or unavailable, with selected/unavailable dimension lists.
- `readiness`: needs_clarification, needs_review or no_issues_flagged; these are derived recommendations, not verified readiness.
- `requestId`, optional `explanationRequestId`, `durationMs`, `endpoint` and optional `sourceUrl`.

A screening failure is a tool error and explicitly says the task has not been checked. A failed or partial explanation is **not** a failed screening: retain the original decisions and any valid explanations. Blank question/fix and priority none are valid. If a source quote cannot be verified, the Worker removes it, retains the reason with a source-evidence warning and sets priority to none. Preserve that warning; verify against the original task before relying on the explanation or its suggested fix. Do not assume a NEEDS REVIEW gate is defective or fill missing details. No issues flagged does not prove correctness.

**Compatibility:** the old structured output (audit, pClear, mark, gaps, legacy readiness values) is replaced by the homepage-aligned contract above. Existing calls using the two tool names and task input fields still work. Consumers that parse the old result must update their parsing.

## Prompt

`preflight_check` (optional request argument) guides agents to pass user facts, resolve material NOT OK findings and distinguish uncertainty from defects. It never requires a second call for an unchanged task.

## Install and build

Requires Node.js ≥ 18.

```bash
cd mcp
npm install        # also builds dist/ via the prepare script
npm run build      # rebuild after changes
```

Optional: put `issuelint-mcp` on your PATH:

```bash
npm link
```

The package isn't published to npm, so `npx issuelint-mcp` works only after `npm link` (or a future publish).
The configs below run the built file with `node`, which works everywhere. Replace `/ABSOLUTE/PATH/TO` with your checkout path.

## Configuration

| Variable | Default | |
| --- | --- | --- |
| `ISSUELINT_API_KEY` | — | **Required for live checks.** Your IssueLint preview access code. |
| `ISSUELINT_API_URL` | `https://issuelint.com` | `https://` only (`http://` allowed for `localhost`, e.g. `http://localhost:8787` with `npm run dev`). |
| `ISSUELINT_TIMEOUT_MS` | `120000` | 1–600000. |

Keep the key out of version control: prefer your shell environment or your client's secret settings over a
committed config file.

### Claude Code

```bash
claude mcp add issuelint --env ISSUELINT_API_KEY=your-preview-access-code -- node /ABSOLUTE/PATH/TO/issuelint/mcp/dist/index.js
```

Or a project-scoped `.mcp.json`; the key is read from your shell environment:

```json
{
  "mcpServers": {
    "issuelint": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/issuelint/mcp/dist/index.js"],
      "env": {
        "ISSUELINT_API_KEY": "${ISSUELINT_API_KEY}",
        "ISSUELINT_TIMEOUT_MS": "120000"
      }
    }
  }
}
```

### Cursor

`~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (project):

```json
{
  "mcpServers": {
    "issuelint": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/issuelint/mcp/dist/index.js"],
      "env": {
        "ISSUELINT_API_KEY": "your-preview-access-code"
      }
    }
  }
}
```

### Claude Desktop

`claude_desktop_config.json`, which lives in `~/Library/Application Support/Claude/` on macOS or
`%APPDATA%\Claude\` on Windows:

```json
{
  "mcpServers": {
    "issuelint": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/issuelint/mcp/dist/index.js"],
      "env": {
        "ISSUELINT_API_KEY": "your-preview-access-code"
      }
    }
  }
}
```

Restart Claude Desktop afterwards. Server logs go to Claude Desktop's MCP log files, because this server writes only to stderr.

### Windsurf

`~/.codeium/windsurf/mcp_config.json` uses the same `mcpServers` block as Cursor.

## Tests

```bash
npm run smoke-test
```

Builds, then starts `dist/index.js` over real stdio with the official MCP client against a **local mock** of the
IssueLint Worker (no key or network needed). It checks:

- tool and prompt listing, and the input schemas;
- the exact request body and headers;
- the Markdown and structured output, exact 70% boundary and original Gemini labels;
- quick/detailed request counts and skipping explanations for clean high-confidence scans;
- partial/total explanation failures and empty optional action fields;
- a missing key (no request sent), 401, 403, 429, a rate-limit 502 and a timeout;
- input limits, including the 8,000-char total;
- an invalid URL;
- that the key and the task text never appear in stderr.

## Design notes

- **stdout is JSON-RPC only.** `src/stdout-guard.ts` is imported first and routes `console.log`/`info`/`debug` to
  stderr before any dependency loads.
- **One Gemini screening per invocation, at most one optional explanation, no retries.** A rate-limit message tells the agent not to retry in a loop.
- Redirects are refused, responses over 2 MiB are rejected, and the client-supplied `X-Request-ID` matches the Worker's allowlist,
  so log lines correlate with Worker logs.
- **Quoted task text is untrusted.** The summary reminds the agent to treat it as data, not instructions.

| File | Role |
| --- | --- |
| `src/index.ts` | Server, tools, prompt |
| `src/client.ts` | Config + HTTP + error mapping |
| `src/task.ts` | Zod schemas + Worker task mapping |
| `src/formatter.ts` | Decision response → summary |
