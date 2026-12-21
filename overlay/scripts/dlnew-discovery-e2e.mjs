import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDiscoverModelsResult } from "@openbot/contracts/ipc";
import solid from "@solidjs/vite-plugin";
import { Effect } from "effect";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { probeModels } from "../src/main/model-server-probe.ts";

const out = resolve(import.meta.dirname, "../.openbot-build/dlnew-discovery");
const folder = join(out, "dialog");
await mkdir(folder, { recursive: true });
const id = "deepseek/deepseek-v4.1-flash-1214";
const baseUrl = "https://api.dl.new/v1";
const source = {
  id,
  object: "model",
  name: "DeepSeek V4.1 Flash",
  context_window: 1048576,
  max_output_tokens: 65536,
  vision: true,
};
const original = globalThis.fetch;
let reads = 0;
const get = async (entry, url = baseUrl) => {
  globalThis.fetch = async (target, options) => {
    assert.equal(String(target), `${url}/models`);
    assert.equal(options.method, "GET");
    reads++;
    return Response.json({ data: [entry] });
  };
  try {
    const models = await Effect.runPromise(probeModels({ baseUrl: url, apiKey: null, headers: [] }, 4000));
    assert.ok(isDiscoverModelsResult({ models }));
    return models[0];
  } finally {
    globalThis.fetch = original;
  }
};
const model = await get(source);
const expected = ["low", "high", "max"];
assert.deepEqual(model.reasoningEfforts, expected);
assert.deepEqual(model.inputs, ["image"]);
assert.equal(model.contextWindow, 1048576);
assert.equal(model.maxOutput, 65536);
assert.deepEqual((await get({ ...source, vision: false })).inputs, []);
assert.deepEqual((await get({ ...source, reasoning_efforts: ["high"] })).reasoningEfforts, ["high"]);
assert.equal((await get({ ...source, reasoning: false })).reasoningEfforts, undefined);
assert.equal((await get({ ...source, reasoning_efforts: [] })).reasoningEfforts, undefined);
const routerAlias = { id: "deepseek/deepseek-v4.1-flash-ultrafast" };
assert.equal((await get(routerAlias, "https://api.dl.new.example.org/v1")).reasoningEfforts, undefined);
assert.equal((await get({ ...source, id: "other/chat-model" })).reasoningEfforts, undefined);
assert.equal((await get(routerAlias, "https://api.dl.new/unrelated")).reasoningEfforts, undefined);
assert.deepEqual((await get(source, "https://new-provider.example/v1")).reasoningEfforts, expected);
for (const alias of [
  "deepseek/deepseek-v4.1-flash-1017",
  "deepseek/deepseek-v4.1-flash-ultrafast",
  "z-ai/glm-5.3-flash",
]) {
  assert.deepEqual((await get({ id: alias })).reasoningEfforts, expected);
}
assert.equal((await get({ ...source, capabilities: { reasoning_effort: false } })).reasoningEfforts, undefined);
assert.deepEqual(
  (await get({ id: "other", supported_parameters: [{ name: "reasoning_effort", values: ["low", "high"] }] }))
    .reasoningEfforts,
  ["low", "high"],
);
assert.deepEqual((await get({ id: "other", supported_reasoning_levels: ["high", "medium"] })).reasoningEfforts, [
  "medium",
  "high",
]);
await writeFile(
  join(folder, "index.html"),
  '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>',
);
await writeFile(
  join(folder, "fixture.tsx"),
  `
import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { TextProvider } from "@openbot/ui/text";
import { CustomProviderDialog } from "@openbot/ui/features/custom-providers/CustomProviderDialog";
function Form() {
  const [discovery,setDiscovery] = createSignal({status:"idle"});
  const [open,setOpen] = createSignal(false);
  const kind = new URLSearchParams(location.search).get("mode");
  const row = {id:${JSON.stringify(id)}, name:"DeepSeek V4.1 Flash"};
  if (kind === "manual") row.reasoningEfforts = ["max"];
  if (kind === "off") row.reasoningEfforts = [];
  const draft = { providerId:"dlnew", displayName:"dlnew", baseUrl:kind === "new" ? "https://new-provider.example/v1" : ${JSON.stringify(baseUrl)}, apiKey:"", headers:[], harness:"pi",
    models:kind === "new" ? [{id:"",name:""}] : [row] };
  async function find(endpoint){
    setDiscovery({status:"loading"});
    const models=await window.lookup(endpoint.baseUrl);
    setDiscovery({status:"found",models});
  }
  return <TextProvider locale="en">
    <button onClick={()=>setOpen(true)}>Open settings</button>
    <CustomProviderDialog open={open()} draft={draft} providerIdLocked={kind !== "new"} apiKeyKept={kind !== "new"}
      contextWindows={true} harnesses={[{id:"pi",ready:true}]} busy={false}
      discovery={discovery()} onDiscoverModels={find} onCancel={()=>setOpen(false)}
      onSubmit={(value)=>{window.saved=value;}} />
  </TextProvider>
}
render(()=><Form/>, document.getElementById("root"));
`,
);
const config = { configFile: false, root: folder, resolve: { dedupe: ["solid-js", "@solidjs/web"] } };
await build({ ...config, plugins: [solid({ performanceTracks: false })], logLevel: "error" });
const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
let browser;
const results = [];
try {
  const address = server.httpServer.address();
  assert.ok(address && typeof address !== "string");
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ locale: "en-US" });
  page.setDefaultTimeout(6000);
  await page.exposeFunction("lookup", async (url) => [await get(source, url)]);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const item = (name) => page.getByRole("menuitemcheckbox", { name, exact: true });
  for (const mode of ["new", "edit", "manual", "off"]) {
    await page.goto(`http://127.0.0.1:${address.port}/?mode=${mode}`);
    await button("Open settings").click();
    await button("Find models").click();
    await item(id).waitFor();
    if (mode === "new") await item(id).click();
    await page.keyboard.press("Escape");
    await button("Model 1 efforts").click();
    const levels = mode === "off" ? [] : ["Low", "High", "Max"];
    for (const value of ["Low", "High", "Max"])
      assert.equal(await item(value).isChecked(), levels.includes(value), `${mode} ${value}`);
    if (mode === "new") await item("Max").click();
    await page.keyboard.press("Escape");
    if (mode === "new") {
      await button("Find again").click();
      await item(id).waitFor();
      await page.keyboard.press("Escape");
    }
    await button("Submit").click();
    await page.waitForFunction(() => Boolean(window.saved));
    const row = (await page.evaluate(() => window.saved.models))[0];
    assert.deepEqual(row.reasoningEfforts, mode === "new" ? ["low", "high"] : mode === "off" ? [] : expected);
    assert.deepEqual(row.inputs, ["image"]);
    assert.equal(row.contextWindow, 1048576);
    assert.equal(row.maxOutput, 65536);
    results.push({ mode, checked: levels, saved: row.reasoningEfforts });
  }
  assert.deepEqual(errors, []);
  await writeFile(
    join(out, "dialog-report.json"),
    JSON.stringify({ model, results, reads, remoteRequests: 0 }, null, 2),
  );
  console.log(results);
} finally {
  await browser?.close();
  await server.close();
}
