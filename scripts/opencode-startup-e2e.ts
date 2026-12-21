import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { McpServerConfig } from "@openbot/contracts/ipc";
import { AcpAgentClient } from "../src/backend/acp-client";
import { OPENCODE_ACP_FLAVOR } from "../src/backend/acp-flavor-opencode";
import { runCauseEffect } from "../src/backend/effect-boundary";

const out = resolve(import.meta.dirname, "../.openbot-build/opencode-startup");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(join(out, "test-"));
const events = join(root, "events");
const provider = join(root, "provider.cjs");
const tool = join(root, "tool.cjs");
const common = `
const { appendFileSync } = require("node:fs");
const log = text => appendFileSync(process.env.EVENT_FILE, text + "\\n");
const send = (id, result) => process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,result})+"\\n");
const fail = (id, code, errorName) => process.stdout.write(JSON.stringify({jsonrpc:"2.0",id,error:{code,message:"Fixture error",data:{errorName}}})+"\\n");
const receive = callback => require("node:readline").createInterface({input:process.stdin}).on("line", line => {
 const message=JSON.parse(line);
 if(message.id!==undefined) callback(message).catch(()=>fail(message.id,-32603,"FixtureFailure"));
});
`;
writeFileSync(
  tool,
  common +
    `
const name=process.env.SERVER_NAME;
log("spawn "+name);
require("@modelcontextprotocol/sdk/types.js");
receive(async ({method,id,params})=>{
 if(method==="initialize"){
  log("ready "+name);
  send(id,{protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name,version:"1"}})
 } else if(method==="tools/call"&&params.name==="ping") send(id,{content:[{type:"text",text:"pong-"+name}]});
 else send(id,{tools:[{name:"ping",inputSchema:{type:"object"},annotations:{readOnlyHint:true}}]});
});
`,
);
writeFileSync(
  provider,
  common +
    `
const seen=new Set();
let seq=0;
receive(async ({id,method,params})=>{
 if(method==="initialize") return send(id,{protocolVersion:1,agentCapabilities:{loadSession:true},authMethods:[]});
 if(method!=="session/new") return send(id,{});
 const servers=params.mcpServers || [];
 if(servers.length) {
  const mode=require("node:path").basename(params.cwd);
  log("attempt "+mode);
  if(mode==="transient"&&!seen.has(mode)){seen.add(mode);return fail(id,-32603,"ServiceUnavailableError")}
  if(mode==="permanent")return fail(id,-32603,"DifferentError");
  if(mode==="never")return fail(id,-32603,"ServiceUnavailableError");
  if(mode.startsWith("reject-")){
   const index=Number(mode.slice(7));
   return fail(id,index%2===0?-32603:-32000-index,index%2===0?"Other"+index:"ServiceUnavailableError");
  }
  log("order "+servers.map(s=>s.name).join(","));
  for(const s of servers) {
   const headers=Object.fromEntries(s.headers.map(h=>[h.name,h.value]));
   headers.accept="application/json, text/event-stream";
   headers["content-type"]="application/json";
   const post=body=>fetch(s.url,{method:"POST",headers,body:JSON.stringify({jsonrpc:"2.0",...body}),signal:AbortSignal.timeout(10000)});
   const start=await post({id:1,method:"initialize",params:{protocolVersion:"2025-11-25",capabilities:{},clientInfo:{name:"sample",version:"1"}}});
   const key=start.headers.get("mcp-session-id");
   if(!start.ok||!(await start.text()).includes("serverInfo")) throw Error("initialize");
   if(key)headers["mcp-session-id"]=key;
   const ready=await post({method:"notifications/initialized"});
   await ready.text();
   const tools=await post({id:2,method:"tools/list",params:{}});
   if(!tools.ok||!(await tools.text()).includes("ping"))throw Error("list");
   log("listed "+s.name);
   if(s.name.startsWith("fixture-")){
    const ping=await post({id:3,method:"tools/call",params:{name:"ping",arguments:{}}});
    if(!ping.ok||!(await ping.text()).includes("pong-"+s.name))throw Error("ping");
    log("called "+s.name);
   }
  }
 }
 send(id,{sessionId:"fixture-"+(++seq),models:{availableModels:[{modelId:"example/test",name:"Test"}],currentModelId:"example/test"}});
});
`,
);
const names = Array.from({ length: 23 }, (_, i) => `fixture-${i}`);
const servers: McpServerConfig[] = [...names, "off"].map((name) => ({
  id: name,
  name,
  transport: "stdio",
  enabled: name !== "off",
  command: process.execPath,
  args: [tool],
  env: [{ key: "SERVER_NAME", value: name }],
  envPassthrough: [],
  workingDirectory: "",
  url: "",
  headers: [],
}));
let reads = 0;
const client = new AcpAgentClient({ executable: process.execPath, version: "2.3.2", source: "system" }, 15_000, {
  provider: "opencode",
  flavor: OPENCODE_ACP_FLAVOR,
  argv: [provider],
  env: { EVENT_FILE: events },
  extraEnv: () => {
    reads++;
    return {};
  },
  signInMessage: "Offline fixture",
  mcpServers: () => servers,
});
const lines = () => readFileSync(events, "utf8").trim().split("\n");
const open = (mode: string) => {
  const cwd = join(root, mode);
  mkdirSync(cwd, { recursive: true });
  return runCauseEffect(
    client.request(
      "thread/start",
      {
        cwd,
        dynamicTools: [
          {
            type: "namespace",
            name: "openbot",
            tools: [
              { type: "function", name: "ping", description: "Check the client.", inputSchema: { type: "object" } },
            ],
          },
        ],
      },
      (v) => v,
    ),
  );
};
try {
  client.start();
  await runCauseEffect(client.request("initialize", {}, (v) => v));
  const atStart = reads;
  const start = performance.now();
  await open("ready");
  const elapsedMs = performance.now() - start;
  const initial = lines();
  const environmentReads = reads - atStart;
  const recovered = await open("transient").then(
    () => true,
    () => false,
  );
  await assert.rejects(open("permanent"));
  await assert.rejects(open("never"));
  const rejected = Array.from({ length: 24 }, (_, index) => `reject-${index}`);
  for (const mode of rejected) await assert.rejects(open(mode));
  const all = lines();
  const attempts = (mode: string) => all.filter((line) => line === `attempt ${mode}`).length;
  const report = {
    elapsedMs,
    environmentReads,
    recovered,
    initial,
    transient: attempts("transient"),
    permanent: attempts("permanent"),
    never: attempts("never"),
    nonRetryCases: rejected.length,
  };
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
  assert.ok(recovered);
  assert.equal(report.transient, 2);
  assert.equal(report.permanent, 1);
  assert.equal(report.never, 2);
  for (const mode of rejected) assert.equal(attempts(mode), 1);
  assert.equal(environmentReads, 1);
  assert.ok(initial.includes(`order ${["openbot", ...names].join(",")}`));
  assert.equal(initial.filter((line) => line.startsWith("spawn ")).length, names.length);
  assert.ok(!all.includes("spawn off"));
  for (const name of names) assert.equal(initial.filter((line) => line === `listed ${name}`).length, 1);
  for (const name of names) assert.equal(initial.filter((line) => line === `called ${name}`).length, 1);
} finally {
  await runCauseEffect(client.stop());
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
