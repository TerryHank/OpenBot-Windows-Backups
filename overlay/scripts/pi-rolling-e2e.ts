import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { resolvePiCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";

const out = resolve(import.meta.dirname, "../.openbot-build/pi-rolling");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, "local-"));
const agent = join(root, "agent");
const cwd = join(root, "work");
await mkdir(agent);
await mkdir(cwd);
await writeFile(join(agent, "auth.json"), "{}");
await writeFile(join(agent, "settings.json"), "{}");
process.env.PI_CODING_AGENT_DIR = agent;
process.env.PI_SKIP_VERSION_CHECK = "1";
const events: string[] = [];
const old: ServerResponse[] = [];
const waiting: ServerResponse[] = [];
let ready = () => {};
const started = new Promise<void>((resolveReady) => {
  ready = resolveReady;
});
function send(response: ServerResponse, tag: string) {
  const emit = (delta: { role?: string; content?: string }, finish: string | null) =>
    response.write(
      `data: ${JSON.stringify({ id: "chatcmpl-test", object: "chat.completion.chunk", created: 0, model: tag, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`,
    );
  response.writeHead(200, { "content-type": "text/event-stream" });
  emit({ role: "assistant", content: `reply-${tag}` }, null);
  emit({}, "stop");
  response.end("data: [DONE]\n\n");
}
const server = createServer((req, res) => {
  let data = "";
  req.setEncoding("utf8");
  req.on("data", (part) => {
    data += part;
  });
  req.on("end", () => {
    const tag = req.url?.split("/")[1];
    const payload = JSON.parse(data);
    if (
      (tag !== "old" && tag !== "new") ||
      payload.model !== tag ||
      req.headers.authorization !== `Bearer fixture-${tag}`
    ) {
      res.writeHead(400).end();
      events.push("mismatch");
      return;
    }
    events.push(`request-${tag}`);
    if (tag === "new") {
      if (waiting.length === 2) send(res, tag);
      else {
        waiting.push(res);
        if (waiting.length === 2) for (const connection of waiting) send(connection, tag);
      }
      return;
    }
    old.push(res);
    if (old.length === 2) ready();
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address !== "string");
let generation = "old";
const cli = await runCauseEffect(resolvePiCli({ bundledExecutable: process.env.PI_CLI }));
const client = requireProviderDriver("pi").createClient(cli, 60000, {
  apiKey: () => null,
  customProviders: () => [
    {
      id: "lab",
      name: "Lab",
      harness: "pi",
      baseUrl: `http://127.0.0.1:${address.port}/${generation}/v1`,
      apiKey: `fixture-${generation}`,
      headers: [],
      models: [{ id: generation, name: generation, contextWindow: 131072, maxOutput: 12000 }],
    },
  ],
  mcpServers: () => [],
  providerStateDirectory: join(root, "state"),
});
const open = () => startThread(client, { cwd, model: `lab/${generation}` });
const run = async (id: string, tag: string) => {
  const result = await runTurn(client, id, { text: "Local test", model: `lab/${tag}`, timeoutMs: 90000 });
  assert.equal(result.status, "completed", result.error ?? "turn failed");
  assert.equal(result.reply, `reply-${tag}`);
  events.push(`reply-${tag}`);
};
try {
  client.start();
  const sessions = await Promise.all([open(), open()]);
  const active = Promise.all(sessions.map((id) => run(id, "old")));
  active.catch(() => undefined);
  const deadline = AbortSignal.timeout(45000);
  await Promise.race([
    started,
    active.then(() => {
      throw Error("Old turns finished early");
    }),
    once(deadline, "abort").then(() => {
      throw Error("Missing old requests");
    }),
  ]);
  generation = "new";
  assert.ok(client.rotateConfiguration);
  client.rotateConfiguration();
  const fresh = await Promise.all([open(), open()]);
  await Promise.all(fresh.map((id) => run(id, "new")));
  assert.equal(old.length, 2);
  assert.ok(old.every((response) => !response.destroyed && !response.writableEnded));
  events.push("release-old");
  for (const response of old) send(response, "old");
  await active;
  const [original] = sessions;
  assert.ok(original);
  await run(original, "new");
  assert.deepEqual(events.slice(0, 6), [
    "request-old",
    "request-old",
    "request-new",
    "request-new",
    "reply-new",
    "reply-new",
  ]);
  assert.equal(events.filter((e) => e === "request-new").length, 3);
  assert.ok(!events.includes("mismatch"));
  const report = { version: cli.version, events, passed: true };
  await writeFile(join(out, "real-pi.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  server.close();
  server.closeAllConnections();
  await stopClients([client]);
}
