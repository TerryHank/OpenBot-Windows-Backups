import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const out = resolve(import.meta.dirname, "../.openbot-build/provider-refresh");
const folder = join(out, "dialog");
await mkdir(folder, { recursive: true });
const levels = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};
const sample = {
  id: "test",
  status: 200,
  models: [
    { id: "GLM-5.3-Flash", saved: ["max"], found: { id: "GLM-5.3-Flash", reasoningEfforts: ["low", "high", "max"] } },
    { id: "unknown", saved: ["max"], found: { id: "unknown" } },
    { id: "explicit", saved: ["max"], found: { id: "explicit", reasoningEfforts: ["low", "high"] } },
    { id: "off", saved: [], found: { id: "off", reasoningEfforts: ["low", "high"] } },
    { id: "unlisted", saved: ["high"], found: null },
  ],
};
const providers = process.argv[2] ? JSON.parse(await readFile(resolve(process.argv[2]), "utf8")) : [];
const cases = [sample, ...providers.filter((item) => item.status === 200)];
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
  const draft={providerId:"fixture",displayName:"Fixture",baseUrl:"https://fixture.invalid/v1",apiKey:"",headers:[],harness:"pi",
    models:window.current.models.map(m=>({id:m.id,name:m.id,reasoningEfforts:m.saved}))};
  async function find(){
    setDiscovery({status:"loading"});
    const response=await window.lookup();
    setDiscovery(response);
  }
  return <TextProvider locale="en">
    <button onClick={()=>setOpen(true)}>Edit</button>
    <CustomProviderDialog open={open()} draft={draft} providerIdLocked={true} apiKeyKept={true} contextWindows={true}
      harnesses={[{id:"pi",ready:true}]} busy={false} discovery={discovery()} onDiscoverModels={find}
      onCancel={()=>setOpen(false)} onSubmit={(value)=>{window.saved=value;}}/>
  </TextProvider>
}
render(()=><Form/>,document.getElementById("root"));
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
  for (const provider of cases) {
    const page = await browser.newPage({ locale: "en-US", viewport: { width: 1500, height: 1100 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(
      (value) => {
        window.current = value;
      },
      { models: provider.models.map(({ id, saved }) => ({ id, saved })) },
    );
    const models = provider.models.flatMap((row) => (row.found ? [row.found] : []));
    await page.exposeFunction("lookup", async () => ({ status: "found", models }));
    await page.goto(`http://127.0.0.1:${address.port}/`);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const item = (name) => page.getByRole("menuitemcheckbox", { name, exact: true });
    await button("Edit").click();
    await button("Find models").click();
    await item(models[0].id).first().waitFor();
    await page.keyboard.press("Escape");
    const rows = [];
    for (const [i, row] of provider.models.entries()) {
      const expected = row.saved?.length === 0 || !row.found ? row.saved : row.found.reasoningEfforts;
      await button(`Model ${i + 1} efforts`).click();
      await item("Max").waitFor();
      const checked = await page.getByRole("menuitemcheckbox", { checked: true }).allTextContents();
      assert.deepEqual(
        checked.map((s) => s.trim()),
        (expected ?? []).map((level) => levels[level]),
        `${provider.id}/${row.id}`,
      );
      rows.push({ id: row.id, before: row.saved, checked: expected ?? [] });
      await page.keyboard.press("Escape");
    }
    if (provider === sample) {
      await button("Model 1 efforts").click();
      await item("Max").click();
      await page.keyboard.press("Escape");
      await button("Find again").click();
      await item(models[0].id).waitFor();
      await page.keyboard.press("Escape");
      await button("Model 1 efforts").click();
      assert.equal(await item("Max").isChecked(), false);
      await page.keyboard.press("Escape");
      await button("Submit").click();
      await page.waitForFunction(() => Boolean(window.saved));
      const value = await page.evaluate(() => window.saved.models);
      assert.deepEqual(value[0].reasoningEfforts, ["low", "high"]);
      assert.equal(value[1].reasoningEfforts, undefined);
      assert.ok(value.every((row) => !("effortEdited" in row)));
    }
    assert.deepEqual(errors, []);
    results.push({ provider: provider.id, rows, recognized: rows.filter((row) => row.checked.length).length });
    await page.close();
  }
  const report = { results, manualRefresh: true, failedEndpoints: providers.filter((p) => !p.status).map((p) => p.id) };
  await writeFile(
    join(out, providers.length ? "saved-dialog.json" : "fixture-dialog.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(results.map(({ provider, rows, recognized }) => [provider, rows.length, recognized]));
} finally {
  await browser?.close();
  await server.close();
}
