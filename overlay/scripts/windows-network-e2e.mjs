import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { build } from "esbuild";
import { APP_BEHAVIOR_PREFERENCE_FILE, AppBehaviorService } from "../src/main/app-behavior-service.ts";
import { parseAppBehaviorPreferenceChange } from "../src/main/ipc/app-inputs.ts";
import { windowsToolProxy } from "../src/main/windows-network.ts";
import { decodeAppBehaviorPreference } from "../src/preload/app-decoding.ts";

const out = resolve(import.meta.dirname, "../.openbot-build/proxy-choice");
await mkdir(out, { recursive: true });
const profile = await mkdtemp(join(out, "fixture-"));
process.env.OPENBOT_LOCAL_ROOT = profile;
const path = join(profile, APP_BEHAVIOR_PREFERENCE_FILE);
const load = async () => {
  const service = new AppBehaviorService({
    path,
    loginItem: null,
    offersBackground: true,
    menuBar: false,
    offersKeepAwake: true,
    offersQuitGuard: true,
    offersGpuChoice: true,
    useGpuAtStart: () => true,
  });
  await Effect.runPromise(service.load());
  return service;
};
const current = async (service) => decodeAppBehaviorPreference(await Effect.runPromise(service.get()));
const save = async (service, input) =>
  decodeAppBehaviorPreference(await Effect.runPromise(service.set(parseAppBehaviorPreferenceChange(input))));
const service = await load();
assert.equal((await current(service)).useSystemProxy, false);
assert.throws(() => parseAppBehaviorPreferenceChange({ useSystemProxy: "on" }));
assert.throws(() => parseAppBehaviorPreferenceChange({ useSystemProxy: 1 }));
const enabled = await save(service, { useSystemProxy: true, keepAwake: true });
assert.equal(enabled.useSystemProxy, true);
assert.equal(enabled.useSystemProxyAtStart, false);
await save(service, { useGpu: false });
const again = await load();
assert.equal((await current(again)).useSystemProxyAtStart, true);
const win = `ProxyEnable    REG_DWORD    0x1
ProxyServer    REG_SZ    127.0.0.1:7897
ProxyOverride    REG_SZ    localhost;*.example.com;<local>`;
assert.equal(windowsToolProxy(win)?.https, "http://127.0.0.1:7897");
assert.ok(windowsToolProxy(win)?.noProxy.includes("*.example.com"));
assert.equal(windowsToolProxy(win.replace("0x1", "0x0")), undefined);
assert.equal(windowsToolProxy(win.replace("7897", "99999")), undefined);
assert.equal(windowsToolProxy(win.replace("127.0.0.1", "user:password@127.0.0.1")), undefined);
assert.equal(
  windowsToolProxy(win.replace("127.0.0.1:7897", "http=localhost:3001;https=localhost:3002"))?.https,
  "http://localhost:3002",
);
assert.equal(windowsToolProxy([win, "AutoConfigURL REG_SZ https://example.com/proxy.pac"].join("\n")), undefined);
const disabled = await save(again, { useSystemProxy: false });
assert.equal(disabled.useSystemProxy, false);
assert.equal(disabled.useSystemProxyAtStart, true);
const after = await current(await load());
assert.equal(after.useGpu, false);
assert.equal(after.keepAwake, true);
assert.equal(after.useSystemProxyAtStart, false);
const executable = resolve("node_modules/electron/dist/electron.exe");
const fixture = join(out, "network-probe.mjs");
await build({
  entryPoints: ["scripts/windows-network-probe.mjs"],
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["electron", "undici", "effect"],
  outfile: fixture,
});
const reports = [];
const env = {
  ...process.env,
  HTTP_PROXY: "http://127.0.0.1:1",
  HTTPS_PROXY: "http://127.0.0.1:1",
  ALL_PROXY: "http://127.0.0.1:1",
  NO_PROXY: "",
};
delete env.ELECTRON_RUN_AS_NODE;
for (const mode of ["direct", "system", "direct"]) {
  await save(again, { useSystemProxy: mode === "system" });
  const r = spawnSync(
    executable,
    [fixture, `--user-data-dir=${profile}`, "--proxy-server=http://127.0.0.1:1", `--network-case=${mode}`],
    {
      windowsHide: true,
      encoding: "utf8",
      timeout: 30000,
      env,
    },
  );
  assert.equal(r.status, 0, r.stderr.slice(-800));
  const line = r.stdout.split(/\r?\n/).find((line) => line.startsWith("NETWORK_RESULT "));
  assert.ok(line, r.stdout.slice(-300));
  const result = JSON.parse(line.slice(15));
  assert.equal(result.mode, mode);
  assert.equal(result.direct, mode === "direct");
  assert.ok(result.childMatches && result.loopback);
  if (mode === "direct") assert.ok(!result.toolProxy && result.browserDirect);
  reports.push(result);
}
await writeFile(join(out, "network-e2e.json"), JSON.stringify({ preferences: true, registry: true, reports }, null, 2));
console.log(reports);
