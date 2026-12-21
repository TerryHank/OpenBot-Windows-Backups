import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { resolvePiCli } from "../src/backend/cli";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { requireProviderDriver } from "../src/backend/provider-drivers";
import { runTurn, startThread, stopClients } from "./provider-fakes/host";

const out = resolve(import.meta.dirname, "../.openbot-build/connection-fixes");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, "endpoint-"));
const agent = join(root, "agent");
const cwd = join(root, "work");
await mkdir(agent);
await mkdir(cwd);
process.env.PI_CODING_AGENT_DIR = agent;
process.env.PI_SKIP_VERSION_CHECK = "1";
await writeFile(join(agent, "auth.json"), "{}");
await writeFile(join(agent, "settings.json"), "{}");
const picture = join(cwd, "sample.png");
await writeFile(
  picture,
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"),
);
const events: Array<{ model: string; images: number; file: boolean; connection: string | undefined }> = [];
const outcomes: Record<string, string | null> = {};
function send(res: ServerResponse, model: string) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const packet = (content: string) =>
    "data: " +
    JSON.stringify({
      id: "chatcmpl-e2e",
      object: "chat.completion.chunk",
      created: 0,
      model,
      choices: [
        { index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: content ? null : "stop" },
      ],
    }) +
    "\n\n";
  if (model === "broken") {
    res.write(packet("partial"), () => res.socket?.destroy());
    return;
  }
  res.end(`${packet("ok")}${packet("")}data: [DONE]\n\n`);
}
const server = createServer((req, res) => {
  let data = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => {
    data += chunk;
  });
  req.on("end", () => {
    const model = JSON.parse(data).model;
    const images = (data.match(/"type"\s*:\s*"image_url"/gu) ?? []).length;
    events.push({ model, images, file: data.includes("sample.png"), connection: req.headers.connection });
    if (model === "reset" && events.filter((r) => r.model === model).length === 1) {
      req.socket.destroy();
      return;
    }
    if (model === "text" && images) {
      res
        .writeHead(400)
        .end(JSON.stringify({ error: { message: "The request contains an unsupported field: image_url." } }));
      return;
    }
    send(res, model);
  });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert.ok(address && typeof address !== "string");
const cli = await runCauseEffect(resolvePiCli({ bundledExecutable: process.env.PI_CLI }));
const client = requireProviderDriver("pi").createClient(cli, 60000, {
  apiKey: () => null,
  customProviders: () => [
    {
      id: "lab",
      name: "Lab",
      harness: "pi",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      apiKey: "fixture",
      headers: [],
      models: ["vision", "text", "reset", "broken"].map((id) => ({
        id,
        name: id,
        inputs: id === "vision" ? ["image"] : [],
        contextWindow: 131072,
        maxOutput: 12000,
      })),
    },
  ],
  mcpServers: () => [],
  providerStateDirectory: join(root, "state"),
});
try {
  client.start();
  const id = await startThread(client, { cwd, model: "lab/vision" });
  for (const model of ["vision", "text", "reset", "broken"]) {
    const result = await runTurn(client, id, {
      model: `lab/${model}`,
      text: "Local fixture",
      images: ["vision", "text"].includes(model) ? [picture] : [],
      timeoutMs: 60000,
    });
    outcomes[model] = result.status;
  }
  assert.equal(outcomes.vision, "completed");
  assert.equal(events.find((e) => e.model === "vision")?.images, 1);
  assert.equal(outcomes.text, "completed");
  assert.equal(events.find((e) => e.model === "text")?.images, 0);
  assert.equal(events.find((e) => e.model === "text")?.file, true);
  assert.equal(outcomes.reset, "completed");
  assert.equal(events.filter((e) => e.model === "reset").length, 2);
  assert.equal(events.filter((e) => e.model === "reset").at(-1)?.connection, "close");
  assert.equal(outcomes.broken, "failed");
  assert.equal(events.filter((e) => e.model === "broken").length, 1);
} finally {
  server.close();
  server.closeAllConnections();
  await stopClients([client]);
  const report = JSON.stringify({ pi: cli.version, events, outcomes }, null, 2);
  await writeFile(join(out, "endpoint-test.json"), report);
  process.stdout.write(report);
}
