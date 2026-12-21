import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { DEFAULT_PROVIDER_DETECTION_SETTINGS } from "@openbot/contracts/ipc";
import solid from "@solidjs/vite-plugin";
import { Effect } from "effect";
import { chromium } from "playwright-core";
import { build, preview } from "vite";
import { parseDiscoverModels } from "../src/main/ipc/provider-detection-inputs.ts";
import { createProviderDetection } from "../src/main/provider-detection.ts";

const output = resolve(".openbot-build/model-details");
const folder = join(output, "dialog");
await mkdir(folder, { recursive: true });
const calls = [];
const model = "private-router/unseen-v2";
let reads = 0;
const errors = [];
const api = createServer(async (req, res) => {
  const send = (status, value) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
  };
  try {
    if (req.method === "GET" && req.url === "/v1/models") {
      reads++;
      send(200, {
        data: [
          {
            id: model,
            capabilities: { reasoning: { levels: ["low", "medium"] } },
            limits: { context_window: "131,072", max_output_tokens: "8192" },
            input_modalities: ["text", "image", "pdf"],
          },
          {
            id: "other",
            reasoning: true,
            inputTokenLimit: 65536,
            outputTokenLimit: 4096,
            modalities: { input: ["text"] },
          },
          { id: "glm-5.3-flash" },
          { id: "sparse", context_length: 2048, max_completion_tokens: 32768, metadata: { supports_vision: true } },
          {
            id: "implicit",
            architecture: { modality: "text+image->text" },
            max_input_tokens: "64000",
            output_token_limit: 1024,
          },
        ],
      });
      return;
    }
    calls.push(req.method);
    send(405, {});
  } catch (error) {
    errors.push(error.message);
    send(500, {});
  }
});
await new Promise((resolve) => api.listen(0, "127.0.0.1", resolve));
const endpoint = `http://127.0.0.1:${api.address().port}/v1`;
const service = await Effect.runPromise(
  createProviderDetection({
    customProviders: { configs: () => [{ id: "fixture", baseUrl: endpoint, apiKey: "fixture", headers: [] }] },
    customAgents: { configs: () => [] },
    settings: { get: () => DEFAULT_PROVIDER_DETECTION_SETTINGS },
  }),
);
const input = { baseUrl: endpoint, apiKey: null, headers: [], savedProviderId: "fixture" };
const find = async () => Effect.runPromise(service.discoverModels(parseDiscoverModels(input)));
let server, browser;
try {
  const { models } = await find();
  assert.deepEqual(models[0].reasoningEfforts, ["low", "medium"]);
  assert.equal(models[0].effortHint, undefined);
  assert.equal(models[1].reasoningEfforts, undefined);
  assert.equal(models[2].effortHint, true);
  assert.deepEqual(models[0].inputs, ["image", "pdf"]);
  assert.deepEqual(models[1].inputs, []);
  assert.equal(models[3].maxOutput, undefined);
  assert.deepEqual(models[3].inputs, ["image"]);
  assert.deepEqual(models[4].inputs, ["image"]);
  assert.equal(models[4].contextWindow, 64000);
  assert.equal(models[4].maxOutput, 1024);
  assert.equal(calls.length, 0);
  await writeFile(
    join(folder, "index.html"),
    '<html><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>',
  );
  await writeFile(
    join(folder, "fixture.tsx"),
    `
import {render} from "@solidjs/web";
import {createSignal} from "solid-js";
import { TextProvider } from "@openbot/ui/text";
import {CustomProviderDialog} from "@openbot/ui/features/custom-providers/CustomProviderDialog";
import "@openbot/brand/tokens.css";
import "@openbot/ui/styles.css";
import "@openbot/ui/features/custom-providers/custom-providers.css";
function Fixture(){
 const [open,setOpen]=createSignal(false);
 const [discovery,setDiscovery]=createSignal({status:"idle"});
 const fresh=location.search==="?new";
 const harness=location.search==="?pdf"?"opencode":"pi";
 const draft={providerId:"fixture",displayName:"Fixture",apiKey:fresh?"fixture":"",baseUrl:window.endpoint,headers:[],harness,
 models:fresh?[{id:"",name:""}]:[window.model,"other","glm-5.3-flash"].map(id=>({id,name:id,reasoningEfforts:["max"],contextWindow:"32768",maxOutput:"2048",inputs:id==="other"?["image"]:[]}))};
 return <TextProvider locale={location.search==="?zh"?"zh":"en"}>
 <button onClick={()=>setOpen(true)}>Edit</button>
 <CustomProviderDialog open={open()} draft={draft} providerIdLocked={!fresh}
 apiKeyKept={!fresh} contextWindows={true} harnesses={[{id:harness,ready:true}]} busy={false}
 discovery={discovery()} onDiscoverModels={async()=>{setDiscovery({status:"loading"});setDiscovery({status:"found",...await window.findModels()});}}
 onCancel={()=>setOpen(false)} onSubmit={value=>{window.saved=value;}}/>
 </TextProvider>
}
render(()=><Fixture/>,document.getElementById("root"));
`,
  );
  const config = { root: folder, configFile: false, resolve: { dedupe: ["solid-js", "@solidjs/web"] } };
  await build({ ...config, plugins: [solid({ dev: false })], logLevel: "error" });
  server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1420, height: 950 } });
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript((data) => Object.assign(window, data), { endpoint, model });
  await page.exposeFunction("findModels", find);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const edit = async (search = "") => {
    await page.goto(server.resolvedUrls.local[0] + search);
    await button("Edit").click();
  };
  const check = async (expected, number = 1) => {
    await button(`Model ${number} efforts`).click();
    await page.getByRole("menuitemcheckbox", { name: "Max", exact: true }).waitFor();
    assert.deepEqual(
      (await page.getByRole("menuitemcheckbox", { checked: true }).allTextContents()).map((x) => x.trim()),
      expected,
    );
    await page.keyboard.press("Escape");
  };
  const assertLimits = async (index, context, output) => {
    for (const [label, value] of [
      ["context window", context],
      ["max output", output],
    ]) {
      const field = page.getByLabel(`Model ${index} ${label}`, { exact: true });
      assert.equal(Number((await field.inputValue()).replaceAll(",", "")), value);
    }
  };
  const assertInputs = async (index, inputs) => {
    await button(`Model ${index} accepts`).click();
    await page.getByRole("menuitemcheckbox", { name: "Images", exact: true }).waitFor();
    assert.deepEqual(
      (await page.getByRole("menuitemcheckbox", { checked: true }).allTextContents()).map((item) => item.trim()),
      inputs,
    );
    await page.keyboard.press("Escape");
  };
  await edit("?new");
  await button("Find models").click();
  await page.getByRole("menuitemcheckbox", { name: model, exact: true }).click();
  await page.keyboard.press("Escape");
  await check(["Low", "Medium"]);
  await assertLimits(1, 131072, 8192);
  await assertInputs(1, ["Images"]);
  const count = reads;
  await edit();
  await page.getByLabel("Model 1 context window", { exact: true }).click();
  await page.getByLabel("Model 1 max output", { exact: true }).click();
  await button("Find models").click();
  await page.getByRole("menuitemcheckbox", { name: model, exact: true }).waitFor();
  await page.keyboard.press("Escape");
  assert.equal(reads, count + 1);
  await check(["Low", "Medium"]);
  await check([], 2);
  await assertLimits(1, 131072, 8192);
  await assertLimits(2, 65536, 4096);
  await assertInputs(1, ["Images"]);
  await assertInputs(2, []);
  await check(["Low", "High", "Max"], 3);
  assert.equal(await page.getByText(/Test levels|No levels declared|Suggested · untested|Declared by API/).count(), 0);
  assert.equal(await page.evaluate(() => Boolean(window.saved)), false);
  await button("Submit").click();
  await page.waitForFunction(() => Boolean(window.saved));
  assert.deepEqual(await page.evaluate(() => window.saved.models.map((row) => row.reasoningEfforts ?? [])), [
    ["low", "medium"],
    [],
    ["low", "high", "max"],
  ]);
  const saved = await page.evaluate(() => window.saved.models);
  assert.equal(saved[0].contextWindow, 131072);
  assert.equal(saved[0].maxOutput, 8192);
  assert.deepEqual(saved[0].inputs, ["image"]);
  assert.deepEqual(saved[1].inputs, []);
  await edit("?pdf");
  await button("Find models").click();
  await page.getByRole("menuitemcheckbox", { name: model, exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await assertInputs(1, ["Images", "PDF"]);
  for (const [label, value] of [
    ["Model 1 context window", "98304"],
    ["Model 1 max output", "3072"],
  ]) {
    const field = page.getByLabel(label, { exact: true });
    await field.click();
    await field.press("ControlOrMeta+a");
    await field.pressSequentially(value);
    assert.equal(await field.inputValue(), value);
  }
  await button("Model 1 accepts").click();
  await page.getByRole("menuitemcheckbox", { name: "PDF", exact: true }).click();
  await page.keyboard.press("Escape");
  await button("Find again").click();
  await page.getByRole("menuitemcheckbox", { name: model, exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await assertLimits(1, 98304, 3072);
  await assertInputs(1, ["Images"]);
  await button("Submit").click();
  await page.waitForFunction(() => !!window.saved);
  const custom = await page.evaluate(() => window.saved.models[0]);
  assert.deepEqual(custom.inputs, ["image"]);
  assert.equal(custom.contextWindow, 98304);
  assert.equal(custom.maxOutput, 3072);
  assert.ok(!Object.keys(custom).some((key) => key.endsWith("Edited")));
  await edit("?zh");
  await button("获取模型").click();
  await page.getByRole("menuitemcheckbox", { name: model, exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await button("再次获取").waitFor();
  assert.equal(await page.getByText(/实测档位|未实测|接口未声明档位|接口声明|开始实测/).count(), 0);
  await page.getByRole("menuitemcheckbox", { name: model, exact: true }).waitFor({ state: "hidden" });
  await page.screenshot({ path: join(output, "auto-levels.png") });
  assert.deepEqual(errors, []);
  assert.deepEqual(calls, []);
  const report = {
    oneReadForAll: true,
    tokenLimits: true,
    modalities: true,
    manualEditsKept: true,
    newProvider: true,
    clearedStaleMax: true,
    manualSaveOnly: true,
    trialControls: 0,
    completionRequests: calls.length,
  };
  await writeFile(join(output, "ui.json"), JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  await browser?.close();
  await server?.close();
  await Effect.runPromise(service.close());
  api.closeAllConnections();
  api.close();
}
