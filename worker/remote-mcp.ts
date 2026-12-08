/** Private, stateless Streamable HTTP MCP adapter. No network loopback or session storage. */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createIssueLintServer } from "../mcp/src/server.ts";
import { TaskInputError } from "../mcp/src/task.ts";
import { parseScan, selectedGates, emptyExplanations, parseExplanations, buildReview, formatReview } from "../mcp/src/formatter.ts";
import { parseTask, ValidationError, type Task } from "./schema.ts";

type Path = "/api/quick-scan" | "/api/explain-scan";
export type InvokeReview = (path: Path, task: Task, requestId: string, headers?: Record<string,string>) => Promise<Response>;

function failed(message: string): CallToolResult {
  return {isError:true,content:[{type:"text",text:`IssueLint check failed: ${message}\n\nThe task has NOT been checked. Do not treat it as passing.`}]};
}

async function readResult(response: Response): Promise<unknown> {
  if(!response.ok) throw new Error("Review request failed");
  return response.json();
}

/** Authentication, Origin and body bounds are enforced by the Worker before this function. */
export async function handleRemoteMcp(request: Request, body: unknown, requestId: string, invoke: InvokeReview): Promise<Response> {
  const server=createIssueLintServer(async (_tool, build, mode, sourceUrl)=>{
    let task:Task;
    try { task=parseTask(build()); }
    catch(cause){
      if(cause instanceof TaskInputError || cause instanceof ValidationError) return failed("Invalid task or input limits exceeded.");
      return failed("Could not prepare the task.");
    }
    const started=Date.now();
    let scan;
    try{
      const response=await invoke("/api/quick-scan",task,requestId);
      if(!response.ok) return failed(`Quick Scan returned HTTP ${response.status} (request ${requestId}).`);
      scan=parseScan(await readResult(response));
    }catch{return failed(`Quick Scan unavailable or invalid (request ${requestId}).`);}
    let explanation=emptyExplanations(scan,mode==="quick"?"not_requested":"not_needed");
    let explanationRequestId:string|undefined;
    if(mode==="detailed"&&selectedGates(scan).length){
      explanationRequestId=crypto.randomUUID();
      try{
        const result=await invoke("/api/explain-scan",task,explanationRequestId,{
          "X-Scan-Assessments":scan.gates.map(g=>g.assessment).join(","),
          "X-Scan-Confidence":scan.gates.map(g=>g.confidence).join(","),
        });
        explanation=parseExplanations(await readResult(result),scan);
      }catch{
        explanation=emptyExplanations(scan,"unavailable");
      }
    }
    const review=buildReview(scan,explanation,mode), durationMs=Date.now()-started;
    const markdown=formatReview(review,{title:task.title,requestId,durationMs,sourceUrl});
    return {content:[{type:"text",text:markdown}],structuredContent:{
      ...review,requestId,durationMs,endpoint:new URL("/api/quick-scan",request.url).href,
      ...(explanationRequestId?{explanationRequestId}:{}),...(sourceUrl?{sourceUrl}:{}),
    }};
  });
  // Fresh server and transport per HTTP request. JSON responses do not need persistent SSE sessions.
  const transport=new WebStandardStreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  await server.connect(transport);
  try { return await transport.handleRequest(request,{parsedBody:body}); }
  finally { await server.close(); }
}
