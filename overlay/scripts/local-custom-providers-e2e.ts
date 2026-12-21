import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { app, BrowserWindow, protocol } from "electron";
import { CustomProviderStore } from "../src/main/custom-provider-store";
import { customProviderIpcHandlers } from "../src/main/ipc/custom-provider-handlers";
import { parseUpdateCustomProvider } from "../src/main/ipc/custom-provider-inputs";
import { registerIpcGroup } from "../src/main/ipc/define-ipc-group";
import { decodeCustomProviders } from "../src/preload/app-decoding";

const [preloadArgument, reportArgument] = process.argv.slice(2);
assert.ok(preloadArgument && reportArgument);
const preload = resolve(preloadArgument);
const report = resolve(reportArgument);
const output = resolve(report, "..");
mkdirSync(output, { recursive: true });
const fixture = mkdtempSync(join(output, "profile-"));
app.setPath("userData", fixture);
app.on("window-all-closed", () => undefined);
protocol.registerSchemesAsPrivileged([{ scheme: "openbot-app", privileges: { standard: true, secure: true } }]);

void check().then(
  () => app.exit(0),
  (error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    app.exit(1);
  },
);

async function check() {
  const ids = ["endpoint-one", "endpoint-two", "endpoint-three", "endpoint-four", "cherrycs:amd"];
  const endpoint = { baseUrl: "http://127.0.0.1:1/v1", models: [{ id: "test-model", name: "Test model" }] };
  const secret = Buffer.from(JSON.stringify({ apiKey: "fixture-key" })).toString("base64");
  const providerPath = join(fixture, "providers.json");
  const providers = ids.map((id) => ({ id, name: id, ...endpoint, secret, harness: "pi" }));
  let win: BrowserWindow | undefined;
  try {
    await app.whenReady();
    await writeFile(providerPath, JSON.stringify({ version: 1, providers }));
    const store = new CustomProviderStore({
      path: providerPath,
      cipher: { canPersist: () => true, encrypt: (value) => Buffer.from(value), decrypt: (value) => value.toString() },
    });
    await Effect.runPromise(store.load());
    assert.deepEqual(
      store.list().map((row) => row.id),
      ids,
    );
    assert.throws(() => decodeCustomProviders(store.list()), /Invalid custom provider list response/);
    assert.throws(() => parseUpdateCustomProvider(providers[4]));
    const result = <E>(operation: Effect.Effect<ReturnType<typeof store.list>, E>) =>
      Effect.map(operation, (providers) => ({ providers, restart: "not-running" as const })).pipe(Effect.orDie);
    const handlers = customProviderIpcHandlers({
      list: () => store.list(),
      save: (input) => result(store.save(input)),
      update: (input) => result(store.update(input)),
      remove: (id) => result(store.remove(id)),
      peerUpdate: () => Effect.die(new Error("Unexpected peer update.")),
      peerHarnessUpdate: () => Effect.die(new Error("Unexpected peer update.")),
    });
    registerIpcGroup("customProviders", handlers.customProviders);

    protocol.handle(
      "openbot-app",
      () =>
        new Response("<!doctype html><title>Provider recovery check</title>", {
          headers: { "Content-Type": "text/html;charset=utf-8" },
        }),
    );
    win = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: true, contextIsolation: true } });
    await win.loadURL("openbot-app://app/");
    assert.deepEqual(await win.webContents.executeJavaScript("window.openbot.customProviders.list()"), store.list());

    const update = { id: "cherrycs:amd", name: "Cherry Cloud", ...endpoint, harness: "pi" };
    await win.webContents.executeJavaScript(`window.openbot.customProviders.update(${JSON.stringify(update)})`);
    assert.equal(store.list().find((row) => row.id === update.id)?.name, update.name);
    assert.equal(JSON.parse(await readFile(providerPath, "utf8")).providers[4].secret, secret);
    for (const invalidId of [update.id, "other:amd"]) {
      const input = { ...update, id: invalidId, apiKey: "", headers: [] };
      await assert.rejects(
        win.webContents.executeJavaScript(`window.openbot.customProviders.save(${JSON.stringify(input)})`),
      );
    }
    const validInput = { ...update, id: "replacement", apiKey: "", headers: [] };
    await win.webContents.executeJavaScript(`window.openbot.customProviders.save(${JSON.stringify(validInput)})`);
    for (const id of [validInput.id, update.id]) {
      await win.webContents.executeJavaScript(`window.openbot.customProviders.delete(${JSON.stringify({ id })})`);
    }
    assert.deepEqual(
      store.list().map((row) => row.id),
      ids.slice(0, 4),
    );
    await writeFile(
      report,
      JSON.stringify({ passed: true, restoredProviders: ids.length, legacyEdit: true, strictNewIds: true }),
    );
  } finally {
    win?.destroy();
  }
}
