import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { isDiscoverModelsResult, PROVIDER_DETECTION_LIMITS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { probeModels } from "../src/main/model-server-probe.ts";

const root = resolve(import.meta.dirname, "../.openbot-build/universal-provider-discovery");
await mkdir(root, { recursive: true });
const catalog = JSON.parse(
  await readFile(resolve(import.meta.dirname, "../src/main/provider-model-hints.json"), "utf8"),
);
const queries = [];
const read = async (baseUrl, data) => {
  const saved = globalThis.fetch;
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/models`;
  const previous = queries.length;
  globalThis.fetch = async (target, init) => {
    assert.equal(init.method, "GET");
    assert.equal(String(target), String(url));
    queries.push(url.hostname);
    return Response.json({ data });
  };
  try {
    const models = await Effect.runPromise(probeModels({ baseUrl, apiKey: null, headers: [] }, 5000));
    assert.equal(queries.length, previous + 1);
    assert.ok(isDiscoverModelsResult({ models }));
    assert.equal(models.length, data.length);
    return models;
  } finally {
    globalThis.fetch = saved;
  }
};
const hosts = [
  "https://a-new-router.example/v1",
  "https://gateway.example/api/compat/v2/",
  "http://127.0.0.1:11434/v1",
  "https://another.example/custom",
  "https://api.dl.new/v1",
  "https://api.qnaigc.com/v1",
  "https://oathbreaker.ai/v1",
  "https://integrate.api.nvidia.com/v1",
];
const rows = [
  { id: "deepseek/deepseek-v4.1-flash-1214" },
  { id: "test/GLM-5.3-Flash" },
  { id: "newvendor/kimi-k3.1-pro" },
  { id: "newvendor/qwen3.8-max" },
  { id: "unknown/never-seen", reasoning: true },
  { id: "opaque-alias", base_model: "moonshotai/kimi-k3.1-pro" },
  { id: "new-model", metadata: { supported_reasoning_efforts: ["medium", "low"] } },
  { id: "novel", parameters: { properties: { reasoning_effort: { allowed_values: ["xhigh", "high"] } } } },
  { id: "another", capabilities: { reasoning: { levels: [{ name: "high" }, { name: "max", supported: false }] } } },
  { id: "other", thinking_levels: "low,high" },
];
const expected = [
  ["low", "high", "max"],
  ["low", "high", "max"],
  ["low", "high", "max"],
  ["low", "medium", "xhigh"],
  undefined,
  ["low", "high", "max"],
  ["low", "medium"],
  ["high", "xhigh"],
  ["high"],
  ["low", "high"],
];
for (const host of hosts) {
  const models = await read(host, rows);
  assert.deepEqual(
    models.map((x) => x.reasoningEfforts),
    expected,
    host,
  );
}
const control = "https://new.example/v1";
const id = "z-ai/glm-5.3-flash";
for (const override of [
  { reasoning: false },
  { reasoning: { supported: false } },
  { reasoning_efforts: [] },
  { capabilities: { effort: false } },
  { supported_parameters: ["tools", "temperature"] },
  { reasoning_efforts: ["nonstandard"] },
  { thinkingLevelMap: { max: null } },
  { capabilities: { reasoning: { supported: false } } },
  { reasoning_effort: { supported: false } },
  { supportsReasoningEffort: false },
]) {
  const [result] = await read(control, [{ id, ...override }]);
  assert.equal(result.reasoningEfforts, undefined);
}
const [override] = await read(control, [
  { id, reasoning_efforts: ["low"], context_window: 32000, max_output_tokens: 8000, vision: false },
]);
assert.deepEqual(override, { id, reasoningEfforts: ["low"], inputs: [], contextWindow: 32000, maxOutput: 8000 });
const [scnet] = await read("https://api.scnet.cn/api/llm/v1", [rows[0]]);
assert.deepEqual(scnet.reasoningEfforts, ["high", "max"]);
const [none] = await read(control, [{ id: "__proto__" }]);
assert.deepEqual(none, { id: "__proto__" });
const ids = Object.keys(catalog.models);
const batch = Math.min(PROVIDER_DETECTION_LIMITS.models, 250);
let recognized = 0;
for (let i = 0; i < ids.length; i += batch) {
  const models = await read(
    control,
    ids.slice(i, i + batch).map((key) => ({ id: key })),
  );
  recognized += models.filter((entry) => entry.reasoningEfforts?.length).length;
}
const result = {
  hosts: hosts.length,
  casesPerHost: rows.length,
  negativeAndOverrideChecks: 13,
  records: catalog.records,
  ids: ids.length,
  recognized,
  listRequests: queries.length,
  externalRequests: 0,
};
await writeFile(resolve(root, "universal.json"), JSON.stringify(result, null, 2));
console.log(result);
