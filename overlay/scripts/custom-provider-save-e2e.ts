import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SaveCustomProviderInput } from "@openbot/contracts/ipc";
import solid from "@solidjs/vite-plugin";
import { Effect } from "effect";
import { type Browser, chromium } from "playwright-core";
import { build, preview } from "vite";
import type { CustomProviderChanges } from "../src/main/custom-provider-changes";

export async function checkSaveDialog(changes: CustomProviderChanges) {
  const folder = resolve(import.meta.dirname, "../.openbot-build/custom-provider-save");
  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "index.html"),
    '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>',
  );
  await writeFile(
    join(folder, "fixture.tsx"),
    `
import {render} from "@solidjs/web";
import {TextProvider} from "@openbot/ui/text";
import {CustomProviderDialog} from "@openbot/ui/features/custom-providers/CustomProviderDialog";
import {createCustomProviderHostState} from "../../src/renderer/src/features/custom-providers/custom-provider-host-state";
import {createCustomProvidersStore} from "../../src/renderer/src/features/custom-providers/stores/custom-providers-store";
function Fixture(){
 const list=Promise.withResolvers();
 let reads=0;
 const store=createCustomProvidersStore(()=>({
   list(){reads++;return list.promise},
   save:window.saveFixture
 }));
 const host=createCustomProviderHostState({onAdd:store.saveCustomProvider});
 const draft={providerId:"samplefixture",displayName:"Sample",baseUrl:"http://127.0.0.1:9/v1",apiKey:"",models:[{id:"sample",name:"Sample"}],headers:[]};
 window.exerciseReads=async ()=>{
  const loads=Array.from({length:12},()=>store.refreshCustomProviders());
  await Promise.resolve();
  list.reject(new Error("Unavailable"));
  await Promise.allSettled(loads);
  return {reads,failed:store.customProvidersFailed(),count:store.customProviders().length};
 };
 window.saveState=()=>({open:host.state.open,error:!!host.state.submitError,count:store.customProviders().length,failed:store.customProvidersFailed()});
 return <TextProvider locale="en">
  <button onClick={host.openForm}>New endpoint</button>
  <CustomProviderDialog open={host.state.open} draft={draft} busy={host.state.saving} submitError={host.state.submitError}
    onSubmit={value=>void host.submit(value)} onCancel={host.closeForm}/>
  <output>{host.state.note}</output>
 </TextProvider>;
}
render(()=><Fixture/>,document.querySelector("#root"));
`,
  );
  const config = { configFile: false as const, root: folder, resolve: { dedupe: ["solid-js", "@solidjs/web"] } };
  await build({ ...config, plugins: [solid({ performanceTracks: false })], logLevel: "warn" });
  const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 }, logLevel: "warn" });
  let browser: Browser | undefined;
  try {
    const address = server.httpServer.address();
    assert.ok(address && typeof address !== "string");
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const page = await browser.newPage({ locale: "en-US" });
    page.setDefaultTimeout(4000);
    let submitted = 0;
    await page.exposeFunction("saveFixture", async (input: SaveCustomProviderInput) => {
      assert.equal(input.id, "samplefixture");
      assert.equal(input.baseUrl, "http://127.0.0.1:9/v1");
      assert.equal(input.apiKey, null);
      const id = `fixture${Math.min(10, ++submitted)}`;
      return Effect.runPromise(changes.save({ ...input, id, harness: "opencode" }));
    });
    const samples = [];
    await page.goto(`http://127.0.0.1:${address.port}`);
    const open = page.getByRole("button", { name: "New endpoint" });
    const submit = page.getByRole("button", { name: "Submit", exact: true });
    for (let i = 0; i < 10; i++) {
      await open.click();
      await submit.waitFor();
      await submit.evaluate((b) => {
        performance.mark("save");
        if (!(b instanceof HTMLButtonElement)) throw new Error("Missing submit button");
        b.click();
      });
      await page.waitForFunction("!window.saveState().open || window.saveState().error");
      assert.equal(await page.evaluate("window.saveState().error"), false);
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      const ms = await page.evaluate(
        () => performance.now() - (performance.getEntriesByName("save").at(-1)?.startTime ?? 0),
      );
      assert.ok(changes.list().some((row) => row.id === `fixture${i + 1}`));
      samples.push(ms);
    }
    const state = await page.evaluate("window.exerciseReads()");
    assert.deepEqual(state, { reads: 1, failed: true, count: changes.list().length });
    await open.click();
    await submit.click();
    await page.waitForFunction("window.saveState().error");
    assert.equal(await page.evaluate("window.saveState().open"), true);
    assert.equal(submitted, 11);
    await writeFile(
      join(folder, "report.json"),
      JSON.stringify(
        { clickToCloseMs: samples, keptAfterFailedRead: state, rejectedDuplicateStaysOpen: true },
        null,
        2,
      ),
    );
  } finally {
    await browser?.close();
    await new Promise<void>((done) => server.httpServer.close(() => done()));
  }
}
