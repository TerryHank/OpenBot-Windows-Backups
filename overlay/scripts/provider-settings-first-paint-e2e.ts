import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { type Browser, chromium } from "playwright-core";
import { build, preview } from "vite";

const project = resolve(import.meta.dirname, "..");
const folder = join(project, ".openbot-build/provider-settings-first-paint");
await mkdir(folder, { recursive: true });
await writeFile(
  join(folder, "index.html"),
  '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="/fixture.tsx"></script></body></html>',
);
await writeFile(
  join(folder, "fixture.tsx"),
  `
import { createSignal } from "solid-js";
import { render } from "@solidjs/web";
import { ProviderSettingsPage } from "@openbot/ui/features/settings/ProviderSettingsPage";
import { TextProvider } from "@openbot/ui/text";
import { createSettingsGeneralStore } from "../../src/renderer/src/features/settings/stores/general-store";
import {selectProviderSnapshotAccount} from "../../src/renderer/src/features/settings/stores/provider-settings-snapshot";
import type { AgentProviderId, AgentProviderState, AgentStatus } from "@openbot/contracts/ipc";

function Fixture() {
  const providers = ["codex", "opencode", "pi"] as const;
  const [stage, setStage] = createSignal<AgentProviderState>("available");
  const [opened, setOpened] = createSignal(false);
  const query = new URL(location.href).searchParams;
  function Panel() {
    const store = createSettingsGeneralStore({
      rememberLocalProviders: !query.has("remote"),
      get agentStatus(): AgentStatus {
        return {
          phase: stage() === "available" ? "ready" : "starting",
          auth: { kind: "unknown" },
          cliVersion: null,
          message: null,
          capabilities: { chat: "unavailable", browser: "ready", computerUse: "unavailable" },
          providers: providers.map((id: AgentProviderId) => ({
            id, state: stage(), email: stage() === "available" ? "fixture@example.invalid" : null, version: null, message: null,
          })),
        };
      },
    });
    return <ProviderSettingsPage options={store.providerOptions()} rememberedProviders={store.rememberedProviders()} />;
  }
  return <TextProvider locale="en">
    <button onClick={() => {
      performance.mark("providers-clicked");
      setStage(query.has("warm") ? "checking" : "available");
      setOpened(true);
    }}>Open providers</button>
    <button onClick={() => setStage("sign-in-required")}>Require sign-in</button>
    {opened() ? <Panel /> : null}
  </TextProvider>;
}
await selectProviderSnapshotAccount(new URL(location.href).searchParams.get("account") ?? "fixture@example.invalid");
render(() => <Fixture />, document.getElementById("root")!);
`,
);
const config = { configFile: false as const, root: folder, resolve: { dedupe: ["solid-js", "@solidjs/web"] } };
await build({ ...config, plugins: [solid({ performanceTracks: false })], logLevel: "warn" });
const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 }, logLevel: "warn" });
const address = server.httpServer.address();
assert.ok(address && typeof address !== "string");
const url = `http://127.0.0.1:${address.port}`;
let browser: Browser | undefined;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ locale: "en-US", viewport: { width: 1280, height: 900 } });
  await page.goto(url);
  await page.getByRole("button", { name: "Open providers" }).click();
  await page.getByText("fixture@example.invalid").first().waitFor();
  assert.ok(await page.evaluate(() => Object.values(localStorage).every((entry) => !entry.includes("@"))));
  const connected = page.getByRole("region", { name: "Connected", exact: true });
  const chat = connected.getByRole("button", { name: /ChatGPT/ });
  const search = page.getByRole("searchbox", { name: "Search providers" });
  const samples: number[] = [];
  for (let index = 0; index < 10; index++) {
    await page.goto(`${url}/?warm`);
    await page.getByRole("button", { name: "Open providers" }).click();
    await chat.waitFor();
    await connected.getByText("Checking", { exact: true }).first().waitFor({ timeout: 3000 });
    assert.equal(await page.getByText("fixture@example.invalid").count(), 0);
    samples.push(
      await chat.evaluate(
        () => performance.now() - (performance.getEntriesByName("providers-clicked")[0]?.startTime ?? 0),
      ),
    );
  }
  await search.fill("OpenCode");
  assert.equal(await chat.count(), 0);
  assert.equal(await connected.getByRole("button", { name: /OpenCode/ }).count(), 1);
  await search.fill("");
  await page.goto(`${url}/?warm&remote`);
  await page.getByRole("button", { name: "Open providers" }).click();
  assert.equal(await chat.count(), 0);
  await page.goto(`${url}/?warm`);
  await page.getByRole("button", { name: "Open providers" }).click();
  await chat.waitFor();
  await page.getByRole("button", { name: "Require sign-in" }).click();
  await chat.waitFor({ state: "detached" });
  await page.reload();
  await page.getByRole("button", { name: "Open providers" }).click();
  assert.equal(await chat.count(), 0);
  await page.goto(url);
  await page.getByRole("button", { name: "Open providers" }).click();
  await chat.waitFor();
  await page.goto(`${url}/?warm&account=another`);
  await page.getByRole("button", { name: "Open providers" }).click();
  assert.equal(await chat.count(), 0);
  const sorted = samples.toSorted((left, right) => left - right);
  await writeFile(
    join(folder, "report.json"),
    JSON.stringify(
      {
        samples,
        medianMs: sorted[5],
        maximumMs: sorted.at(-1),
        searchableBeforeLiveCheck: true,
        remoteScopeIsolated: true,
        signOutClearsSnapshot: true,
        accountIsolated: true,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await new Promise<void>((done) => server.httpServer.close(() => done()));
}
