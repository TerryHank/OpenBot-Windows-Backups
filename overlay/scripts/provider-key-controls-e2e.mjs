import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const root = resolve(import.meta.dirname, "../.openbot-build/profile-path/key-controls");
await mkdir(root, { recursive: true });
await writeFile(
  join(root, "index.html"),
  '<!doctype html><html><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>',
);
await writeFile(
  join(root, "fixture.tsx"),
  `
import {render} from "@solidjs/web";
import {TextProvider} from "@openbot/ui/text";
import {OpenCodeKeyDialog} from "@openbot/ui/features/settings/OpenCodeKeyDialog";
import {CustomProviderDialog} from "@openbot/ui/features/custom-providers/CustomProviderDialog";
const saved=[];
const api={
 getProviderApiKeyState:async provider=>({status:"saved",provider}),
 presentLocalProviderKey:async req=>{saved.push(req.action);return req.action==="show"?"fixture-stored-original-token":null},
 setProviderApiKey:async()=>{throw Error("unexpected write")},
 clearProviderApiKey:async()=>{throw Error("unexpected removal")}
};
window.fixture=saved;
const remote=location.search.includes("remote");
const draft={providerId:"test",displayName:"Demo",baseUrl:"http://127.0.0.1:9/v1",apiKey:"",headers:[],models:[{id:"model",name:"Test"}]};
render(()=><TextProvider locale="en">
{location.search.includes("custom")?<CustomProviderDialog open={true} draft={draft} providerIdLocked apiKeyKept onStoredKey={remote?undefined:async action=>{saved.push(action);return action==="show"?"fixture-stored-original-token":null}} onCancel={()=>{}} onSubmit={()=>{throw Error("unexpected submission")}}/>:<OpenCodeKeyDialog provider="opencode" api={{...api,onHost:remote}} onClose={()=>{}}/>}
</TextProvider>,document.getElementById("root"));
`,
);
const options = { root, configFile: false, resolve: { dedupe: ["solid-js", "@solidjs/web"] }, logLevel: "warn" };
await build({ ...options, plugins: [solid({ performanceTracks: false })] });
const server = await preview({ ...options, preview: { host: "127.0.0.1", port: 0 } });
const url = `http://127.0.0.1:${server.httpServer.address().port}`;
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.match = text === "fixture-only-test";
        },
      },
    });
  });
  const cases = [];
  for (const surface of ["custom", "builtin"]) {
    for (const mode of ["local", "remote"]) {
      await page.goto(`${url}/?${surface}&${mode}`);
      const field = page.locator(".provider-key-input input").first();
      await field.waitFor();
      const controls = field.locator("..").locator("button");
      if (mode === "local") {
        await controls.nth(0).click();
        const unmasked = page.locator(".provider-key-input input");
        assert.equal(await unmasked.inputValue(), "fixture-stored-original-token");
        assert.equal(await unmasked.getAttribute("type"), "text");
        await controls.nth(1).click();
        assert.deepEqual(await page.evaluate(() => window.fixture), ["show", "copy"]);
        await controls.nth(0).click();
        assert.equal(await unmasked.getAttribute("type"), "password");
      } else {
        assert.equal(await controls.first().isDisabled(), true);
      }
      assert.equal(await field.inputValue(), "");
      const handle = await field.elementHandle();
      await field.fill("fixture-only-test");
      const group = page.locator(".provider-key-input");
      await group.getByRole("button").first().click();
      assert.equal(await handle.getAttribute("type"), "text");
      await group.getByRole("button").last().click();
      await page.waitForFunction(() => window.match);
      await group.getByRole("button").first().click();
      assert.equal(await handle.getAttribute("type"), "password");
      assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes("fixture-only-test")), false);
      cases.push({ surface, mode, passed: true });
    }
  }
  assert.deepEqual(errors, []);
  await writeFile(join(root, "report.json"), JSON.stringify(cases, null, 2));
} finally {
  await browser?.close();
  await new Promise((done) => server.httpServer.close(done));
}
