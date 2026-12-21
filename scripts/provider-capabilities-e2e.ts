import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { isDiscoverModelsResult } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { probeModels } from "../src/main/model-server-probe";

const out = resolve(import.meta.dirname, "../.openbot-build/provider-capabilities");
await mkdir(out, { recursive: true });
const entries = [
  { id: "direct", reasoning_efforts: ["max", "high", "low", "high", "unknown"] },
  { id: "nested", reasoning: { supported_efforts: ["medium", "minimal", "none"] } },
  {
    id: "vendor",
    capabilities: {
      effort: { supported: true, low: { supported: true }, max: { supported: false }, high: { supported: true } },
      image_input: { supported: true },
      pdf_input: { supported: true },
    },
    max_input_tokens: 65536,
    max_output_tokens: 4096,
  },
  { id: "schema", parameters: { properties: { reasoning_effort: { enum: ["high", "low"] } } } },
  {
    id: "schema-nested",
    request_schema: { properties: { reasoning: { properties: { effort: { enum: ["xhigh", "high"] } } } } },
  },
  { id: "map", thinkingLevelMap: { off: null, low: "low", xhigh: "high", max: null } },
  { id: "explicit-off", reasoning: false, reasoning_efforts: ["max"] },
  { id: "unknown", supported_parameters: ["tools", "reasoning"], reasoning: true },
  { id: "gpt-5.2" },
  {
    id: "openrouter",
    context_length: 128000,
    top_provider: { max_completion_tokens: 4096 },
    architecture: { input_modalities: ["text", "image", "file"] },
  },
  { id: "text", context_window: 32768, max_output_tokens: 65536, input_modalities: ["text"] },
  {
    id: "objects",
    supportedReasoningEfforts: [{ reasoningEffort: "low" }, { id: "high", supported: false }, { value: "MEDIUM" }],
  },
  { id: "malformed", reasoning_efforts: [null, {}, false, "future"], capabilities: null },
  { id: "direct", reasoning_efforts: ["none"] },
  { id: "   " },
];
let reads = 0;
const server = createServer((request, response) => {
  reads++;
  if (request.method !== "GET" || request.url !== "/v1/models" || request.headers.authorization !== "Bearer fixture") {
    response.writeHead(403).end();
    return;
  }
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify({ data: entries }));
});
await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
try {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const models = await Effect.runPromise(
    probeModels({ baseUrl: `http://127.0.0.1:${address.port}/v1/`, apiKey: "fixture", headers: [] }, 5000),
  );
  assert.equal(reads, 1);
  assert.ok(isDiscoverModelsResult({ models }));
  assert.equal(models.length, 13);
  const byId = new Map(models.map((model) => [model.id, model]));
  assert.deepEqual(byId.get("direct")?.reasoningEfforts, ["low", "high", "max"]);
  assert.deepEqual(byId.get("nested")?.reasoningEfforts, ["none", "minimal", "medium"]);
  assert.deepEqual(byId.get("vendor"), {
    id: "vendor",
    reasoningEfforts: ["low", "high"],
    inputs: ["image", "pdf"],
    contextWindow: 65536,
    maxOutput: 4096,
  });
  assert.deepEqual(byId.get("schema")?.reasoningEfforts, ["low", "high"]);
  assert.deepEqual(byId.get("schema-nested")?.reasoningEfforts, ["high", "xhigh"]);
  assert.deepEqual(byId.get("map")?.reasoningEfforts, ["low", "high"]);
  for (const id of ["explicit-off", "unknown", "malformed"]) assert.deepEqual(byId.get(id), { id });
  assert.ok(byId.get("gpt-5.2")?.reasoningEfforts?.includes("xhigh"));
  assert.ok(!byId.get("gpt-5.2")?.reasoningEfforts?.includes("max"));
  assert.deepEqual(byId.get("openrouter"), {
    id: "openrouter",
    contextWindow: 128000,
    maxOutput: 4096,
    inputs: ["image", "pdf"],
  });
  assert.deepEqual(byId.get("text"), { id: "text", contextWindow: 32768, inputs: [] });
  assert.deepEqual(byId.get("objects")?.reasoningEfforts, ["low", "medium"]);
  await writeFile(resolve(out, "discovery.json"), JSON.stringify({ reads, entries, models }, null, 2));
  process.stdout.write(`Verified ${models.length} discovered models with ${reads} model-list request.\n`);
} finally {
  server.close();
}
