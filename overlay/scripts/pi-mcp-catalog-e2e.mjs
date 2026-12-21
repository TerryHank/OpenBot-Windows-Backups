import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as poll } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Effect } from "effect";
import { startStdioMcpRelay } from "../src/backend/mcp-stdio-relay.ts";
import { PiMcpCatalog } from "../src/backend/pi-mcp-catalog.ts";

const out = resolve(import.meta.dirname, "../.openbot-build/pi-rolling-release");
await mkdir(out, { recursive: true });
const cwd = await mkdtemp(join(out, "fixture-"));
const executable = join(cwd, "mcp.cjs");
const log = join(cwd, "events.log");
const dir = join(cwd, "snapshots");
await writeFile(
  executable,
  `
const fs=require("node:fs");
const send=value=>process.stdout.write(JSON.stringify({jsonrpc:"2.0",...value})+"\\n");
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const message=JSON.parse(line);
 if(message.id===undefined)return;
 const {method,id}=message;
 fs.appendFileSync("events.log",method+"\\n");
 if(method==="initialize")send({id,result:{protocolVersion:message.params.protocolVersion,capabilities:{tools:{listChanged:true}},serverInfo:{name:"sample",version:"1"}}});
 else if(method==="tools/list")send({id,result:{tools:[{name:process.env.FIXTURE,inputSchema:{type:"object"}}]}});
 else if(method==="tools/call")send({id,result:{content:[{type:"text",text:"ok"}]}});
 else send({id,result:{}});
});
`,
);
const sealed = new Map();
const cipher = {
  canPersist: () => true,
  encrypt: (s) => {
    const id = randomUUID();
    sealed.set(id, s);
    return Buffer.from(id);
  },
  decrypt: (value) => sealed.get(value.toString()),
};
const make = () => new PiMcpCatalog(dir, cipher);
let catalog = make();
const counts = async () => {
  const data = await readFile(log, "utf8");
  return ["initialize", "tools/list", "tools/call"].map(
    (method) => data.split("\n").filter((s) => s === method).length,
  );
};
const rows = [];
async function run(name, revision, invoke = false) {
  const spec = { type: "stdio", command: process.execPath, args: [executable], env: { FIXTURE: name } };
  const slot = await Effect.runPromise(catalog.forServer("sample", spec, cwd, revision));
  const relay = await Effect.runPromise(startStdioMcpRelay({ ...spec, cwd, catalog: slot }));
  const client = new Client({ name: "catalog-test", version: "1" });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(relay.url), {
        requestInit: { headers: { Authorization: `Bearer ${relay.token}` } },
      }),
    );
    const list = await client.listTools();
    assert.equal(list.tools[0]?.name, name);
    if (invoke) {
      const results = await Promise.all([1, 2].map(() => client.callTool({ name, arguments: {} })));
      for (const result of results) assert.deepEqual(result.content, [{ type: "text", text: "ok" }]);
    }
    const countsNow = await counts();
    rows.push(countsNow);
    return countsNow;
  } finally {
    await client.close();
    await Effect.runPromise(relay.close());
  }
}
assert.deepEqual(await run("first", 0), [1, 1, 0]);
assert.deepEqual(await run("first", 0), [1, 1, 0]);
const deadline = Date.now() + 5000;
while (!(await readdir(dir).catch(() => [])).some((file) => file.endsWith(".bin"))) {
  if (Date.now() > deadline) throw Error("No catalog file");
  await poll(20);
}
const file = join(
  dir,
  (await readdir(dir)).find((f) => f.endsWith(".bin")),
);
const stored = await readFile(file, "utf8");
assert.ok(!stored.includes("first"));
catalog = make();
assert.deepEqual(await run("first", 0, true), [2, 1, 2]);
assert.deepEqual(await run("second", 0), [3, 2, 2]);
assert.deepEqual(await run("second", 1), [4, 3, 2]);
assert.deepEqual(await run("second", 1), [4, 3, 2]);
await writeFile(file, "invalid");
catalog = make();
assert.deepEqual(await run("first", 0), [5, 4, 2]);
await writeFile(join(out, "catalog-e2e.json"), JSON.stringify({ passed: true, rows }, null, 2));
process.stdout.write("Catalog reuse, isolated calls, configuration changes and recovery passed.\n");
