import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Effect } from "effect";
import { piBlueprintSource, preparePiBlueprint } from "../src/backend/agensh/pi-blueprint.ts";

const root = resolve(".openbot-build/organization/beta4");
await mkdir(root, { recursive: true });
const dir = await mkdtemp(join(root, "local-"));
const extension = join(dir, "peer.mjs");
const mock = join(dir, "model.mjs");
const assignment = randomUUID(),
  request = randomUUID();
const requests = [];
const server = createServer(async (req, res) => {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  const body = JSON.parse(Buffer.concat(parts));
  requests.push({ model: body.model, think: body.chat_template_kwargs?.enable_thinking });
  const tool = requests.length === 1 || requests.length === 4;
  const emit = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const event = (delta, finish_reason = null) => ({
    id: "local",
    object: "chat.completion.chunk",
    created: 1,
    model: body.model,
    choices: [{ index: 0, delta, finish_reason }],
  });
  emit(event({ role: "assistant" }));
  if (tool)
    emit(
      event({
        tool_calls: [
          {
            index: 0,
            id: "call_local",
            type: "function",
            function: { name: "channel_result", arguments: JSON.stringify({ part: "A", text: "391" }) },
          },
        ],
      }),
    );
  else emit(event({ content: "done" }));
  emit(event({}, tool ? "tool_calls" : "stop"));
  res.end("data: [DONE]\n\n");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
try {
  const address = server.address();
  await writeFile(extension, `${piBlueprintSource(extension)}\nexport default function(pi){installBlueprint(pi)}`);
  await writeFile(
    mock,
    `export default function(pi){
 pi.registerProvider("local-test",{baseUrl:"http://127.0.0.1:${address.port}/v1",apiKey:"fixture",api:"openai-completions",models:[{id:"Xing4.1-Preview",name:"Loopback",input:["text"],reasoning:false,cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:64000,maxTokens:1024}]});
 pi.registerTool({name:"channel_result",label:"Result",description:"Test publication",parameters:{type:"object",properties:{part:{type:"string"},text:{type:"string"}}},execute:async()=>({content:[{type:"text",text:JSON.stringify({accepted:true,blueprintReceipt:"${assignment}"})}],details:{}})});
}`,
  );
  Object.assign(process.env, {
    OPENBOT_DEV_ORGANIZATION: "1",
    OPENBOT_BETA_HOME: dir,
    OPENBOT_BOARD_WORKER: "fixture",
    OPENBOT_BOARD_PYTHON: "fixture",
  });
  const run = async (effort, metadata) => {
    await Effect.runPromise(preparePiBlueprint(extension, metadata, effort));
    const env = {
      SystemRoot: process.env.SystemRoot,
      PATH: process.env.PATH,
      TEMP: dir,
      TMP: dir,
      USERPROFILE: dir,
      HOME: dir,
      PI_CODING_AGENT_DIR: dir,
      PI_SKIP_VERSION_CHECK: "1",
      NO_PROXY: "127.0.0.1",
    };
    const proc = promisify(execFile)(
      "D:/ProgramData/OpenBot/cli/pi/bin/pi.exe",
      [
        "--no-session",
        "--no-context-files",
        "--no-skills",
        "--no-extensions",
        "--no-mcp",
        "--no-builtin-tools",
        "--mode",
        "json",
        "--extension",
        extension,
        "--extension",
        mock,
        "--model",
        "local-test/Xing4.1-Preview",
        "-p",
        "Compute the sample.",
      ],
      { cwd: dir, windowsHide: true, env, timeout: 18000, maxBuffer: 4000000 },
    );
    proc.child.stdin.end();
    const { stdout } = await proc.catch((error) => {
      console.log("Pi exit", error.code, error.signal, error.stderr?.slice(-280), requests.length);
      return { stdout: error.stdout ?? "" };
    });
    const events = stdout
      .split("\n")
      .filter((row) => row.startsWith("{"))
      .map((row) => JSON.parse(row));
    if (requests.length === 1) {
      const final = events.filter((e) => e.type === "message_end").at(-1)?.message;
      if (final?.stopReason === "aborted") assert.equal(final.content.length, 0);
      const receipt = events.find((e) => e.type === "tool_execution_end");
      assert.ok(receipt && !receipt.isError);
      assert.equal(JSON.parse(receipt.result.content[0].text).blueprintReceipt, assignment);
    }
    return events
      .map((e) => e.type)
      .filter((type) => ["tool_execution_end", "message_end", "agent_end"].includes(type));
  };
  const events = await run("medium", { assignment, request });
  assert.ok(requests.length, "Pi did not contact the loopback server");
  const first = requests.length;
  const high = await run("high", { assignment: randomUUID(), request });
  const normal = await run("medium", undefined);
  const stale = await run("medium", { assignment: randomUUID(), request });
  assert.equal(requests.length, 5, "A stale receipt cannot close the current assignment.");
  process.env.OPENBOT_BLUEPRINT_PI_REQUEST_LIMIT = "1";
  const capped = randomUUID();
  await run("medium", { assignment: randomUUID(), request: capped });
  assert.equal(requests.length, 6);
  const over = await run("medium", { assignment: randomUUID(), request: capped });
  const report = { requests, events, first, high, normal, stale, over };
  console.log(report);
  await writeFile(join(root, "pi-local.json"), JSON.stringify(report, null, 2));
  assert.ok(events.includes("tool_execution_end"));
  assert.equal(first, 1);
  assert.equal(requests[0].think, false);
  assert.equal(requests.length, 6, "A later turn must respect the shared request limit.");
  assert.equal(requests[1].think, undefined);
  assert.equal(requests[2].think, undefined);
} finally {
  server.close();
}
