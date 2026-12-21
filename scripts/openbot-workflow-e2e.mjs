import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { Effect } from "effect";
import electronPath from "electron";
import { build } from "esbuild";
import { _electron, chromium } from "playwright-core";
import { startStdioMcpRelay } from "../src/backend/mcp-stdio-relay.ts";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env.ts";

const label = process.argv[5];
const desktop = process.argv[6] === "--electron";
const diskFixture = desktop && process.argv[7] === "--disk-fixture";
if (desktop) assert.ok(label);
if (label) assert.match(label, /^[a-z0-9-]+$/);
const work = resolve(import.meta.dirname, label ? "../.openbot-build/speed-target" : "../.openbot-build/providers100");
const versions = { installed: resolve(process.argv[2]), candidate: resolve(process.argv[3]) };
const rounds = Number(process.argv[4] ?? 10);
assert.ok(Number.isSafeInteger(rounds) && rounds > 0);
await mkdir(work, { recursive: true });
const { outputFiles } = await build({
  stdin: {
    contents: `
import {createMockOpenBot} from "./src/renderer/src/preview/mock-openbot";
const controls=createMockOpenBot({languagePreference:{language:"en"}});
window.openbot=controls.api;
controls.onMessageSent((turn)=>{
 window.turn=turn;
 return true;
});
window.answer=(text,complete)=>{
 const {agentId,turnId,delivery}=window.turn;
 if(!complete){
 controls.emitConversationDelta({agentId,threadId:controls.readConversationSnapshot(agentId).threadId,turnId,messageId:"reply-"+turnId,delta:text,createdAt:new Date().toISOString()});
 return;
 }
 const snapshot=controls.updateConversationSnapshot(agentId,s=>{
   s.activeTurnId=complete?null:turnId;
   const id="reply-"+turnId;
   s.messages=[...s.messages.filter(m=>m.id!==id),{id,author:"assistant",source:"assistant",turnId,text,createdAt:new Date().toISOString(),status:complete?"completed":"streaming"}];
 });
 if(complete){
   controls.emitAgentEvent({type:"queue-changed",snapshot:{agentId,deliveries:[{...delivery,status:"completed"}]}});
   controls.emitAgentEvent({type:"turn-completed",agentId,threadId:snapshot.threadId,turnId,status:"completed"});
 }
};
`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  loader: { ".png": "dataurl", ".svg": "dataurl" },
  bundle: true,
  platform: "browser",
  format: "iife",
  write: false,
  define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "process.env.NODE_ENV": '"production"' },
});

async function connect(index) {
  const name = `service-${index}`;
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    signalCode: null,
    killed: false,
    kill() {
      this.killed = true;
      this.exitCode = 0;
      this.stdout.end();
      this.emit("exit", 0, null);
      return true;
    },
  });
  child.stdin.on("data", (bytes) => {
    const { method, id, params } = JSON.parse(bytes.toString());
    if (id === undefined) return;
    const result =
      method === "initialize"
        ? { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name, version: "1" } }
        : method === "tools/list"
          ? { tools: [{ name: "identity", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }
          : method === "tools/call" && params.name === "identity"
            ? { content: [{ type: "text", text: name }] }
            : null;
    assert.ok(result);
    child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  });
  const relay = await Effect.runPromise(
    startStdioMcpRelay({ command: process.execPath, args: [], cwd: work, env: {}, launchProcess: () => child }),
  );
  const headers = {
    authorization: `Bearer ${relay.token}`,
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
  };
  const close = () => Effect.runPromise(relay.close());
  const post = async (body) => {
    const response = await fetch(relay.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      signal: AbortSignal.timeout(10000),
    });
    assert.ok(response.ok);
    const session = response.headers.get("mcp-session-id");
    if (session) headers["mcp-session-id"] = session;
    return response.text();
  };
  try {
    assert.ok(
      (
        await post({
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: LATEST_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: "local", version: "1" },
          },
        })
      ).includes(name),
    );
    await post({ method: "notifications/initialized" });
    assert.ok((await post({ id: 2, method: "tools/list", params: {} })).includes("identity"));
    return {
      close,
      verify: async () => {
        const reply = await Effect.runPromise(relay.callTool("identity", {}).pipe(Effect.timeout(5000)));
        assert.deepEqual(reply?.result?.content, [{ type: "text", text: name }]);
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

const samples = [];
const hashes = {};
const secondary = process.argv[6] === "--entries";
if (secondary) assert.ok(label);
const harness = join(work, "isolated-window.cjs");
const fixtureFile = join(work, "preview-api.js");
if (diskFixture) await writeFile(fixtureFile, outputFiles[0].contents);
if (desktop)
  await writeFile(
    harness,
    `
const {app,BrowserWindow,session}=require("electron");
const root=process.env.OPENBOT_TEST_PROFILE;
app.setPath("userData",root);
app.setPath("sessionData",root);
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.whenReady().then(()=>{
 session.defaultSession.webRequest.onBeforeRequest((details,callback)=>{
   callback({cancel:!["file:","data:","blob:","about:"].includes(new URL(details.url).protocol)});
 });
 const win=new BrowserWindow({width:1350,height:900,show:false,focusable:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,offscreen:true}});
 win.webContents.setFrameRate(60);
 win.webContents.on("paint",()=>{});
 win.webContents.setWindowOpenHandler(()=>({action:"deny"}));
 win.loadURL("about:blank");
});
`,
  );
const browser = desktop ? null : await chromium.launch({ channel: "chrome", headless: true });
async function visit(version, round) {
  const root = resolve(versions[version], "out/renderer");
  const profile = desktop ? await mkdtemp(join(work, "isolated-")) : undefined;
  let startPage = pathToFileURL(join(root, "index.html")).href;
  if (diskFixture) {
    const file = join(profile, "index.html");
    const initial = await readFile(join(root, "index.html"), "utf8");
    assert.ok(initial.includes("<head>"));
    const entry = initial.replace(
      "<head>",
      `<head><base href="${pathToFileURL(root + sep).href}"><script src="${pathToFileURL(fixtureFile).href}"></script>`,
    );
    await writeFile(file, entry);
    startPage = pathToFileURL(file).href;
  }
  const launchStart = performance.now();
  const instance = desktop
    ? await _electron.launch({
        executablePath: electronPath,
        args: [harness],
        env: { ...withoutElectronRuntimeFlags(process.env), OPENBOT_TEST_PROFILE: profile },
        timeout: 20000,
      })
    : null;
  const launchMs = performance.now() - launchStart;
  const context = instance
    ? instance.context()
    : await browser.newContext({
        viewport: { width: 1350, height: 900 },
        locale: "en-US",
        reducedMotion: "reduce",
        serviceWorkers: "block",
      });
  const relays = [];
  try {
    if (!diskFixture) await context.addInitScript({ content: outputFiles[0].text });
    const page = instance ? await instance.firstWindow() : await context.newPage();
    const readyToNavigate = performance.now();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.setDefaultTimeout(10000);
    if (!instance)
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== "http://127.0.0.1:23190") return route.abort();
        const path = resolve(root, `.${url.pathname}`);
        if (!path.startsWith(root + sep)) return route.abort();
        return route.fulfill({ path }).catch(() => route.abort());
      });
    if (secondary) {
      const missing = [];
      page.on("requestfailed", (request) => {
        const url = new URL(request.url());
        if (url.pathname.startsWith("/assets/") && ["script", "stylesheet"].includes(request.resourceType()))
          missing.push(url.pathname);
      });
      for (const entry of [
        "helper.html?surface=computer-use-permission-help",
        "browser-pip-controls.html",
        "browser-pip.html",
        "browser-window.html",
        "server-setup.html",
        "team-webrtc.html",
      ]) {
        await page.goto(`http://127.0.0.1:23190/${entry}`);
        const resources = await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          return performance.getEntriesByType("resource").filter((item) => item.name.endsWith(".js")).length;
        });
        assert.ok(resources > 0);
        assert.deepEqual(missing, []);
        assert.deepEqual(errors, []);
        samples.push({ version, entry, resources });
      }
      return;
    }
    const button = (name) => page.getByRole("button", { name, exact: true }).first();
    const click = (loc) => loc.evaluate((b) => b.click());
    for (const mode of ["cold", "warm"]) {
      const started = instance && mode === "cold" ? launchStart : performance.now();
      if (mode === "cold") await page.goto(instance ? startPage : "http://127.0.0.1:23190/index.html");
      await button("Open server menu for Local").waitFor();
      const usable = performance.now();
      await button("Open server menu for Local").click();
      const menuOpened = performance.now();
      await page.getByText("Server settings", { exact: true }).first().click();
      const tab = page.getByText("Providers", { exact: true }).first();
      await tab.waitFor();
      const settingsReady = performance.now();
      await tab.evaluate((b) => {
        performance.mark("panel");
        b.click();
      });
      const search = page.getByRole("searchbox", { name: "Search providers" });
      const chat = page
        .getByRole("region", { name: "Connected", exact: true })
        .getByRole("button", { name: /ChatGPT/ })
        .first();
      await search.waitFor();
      await chat.waitFor();
      const panelMs = await search.evaluate((box) => {
        if (box.disabled) throw Error("Search unavailable");
        return performance.now() - performance.getEntriesByName("panel").at(-1).startTime;
      });
      await search.fill("ChatGPT");
      await click(chat);
      await search.waitFor({ state: "hidden" });
      await page.getByText("Delete ChatGPT", { exact: true }).first().waitFor();
      const providers = performance.now();
      await page.keyboard.press("Escape");
      if (await search.isVisible()) await page.keyboard.press("Escape");
      const agent = mode === "cold" ? "Research" : "Chief";
      await page
        .getByRole("button", { name: new RegExp(`^${agent}, `) })
        .first()
        .click();
      const input = page.locator(`[contenteditable="true"][aria-label="Message ${agent}"]`);
      await input.waitFor();
      const opened = performance.now();
      const marker = `verifyrequest${mode}${round}`;
      await input.fill(marker);
      const sent = performance.now();
      await page.keyboard.press("Enter");
      await page.waitForFunction((text) => window.turn?.text === text, marker);
      const connecting = performance.now();
      if (!relays.length) {
        const results = await Promise.allSettled(Array.from({ length: 23 }, (_, i) => connect(i)));
        for (const result of results) if (result.status === "fulfilled") relays.push(result.value);
        for (const result of results) if (result.status === "rejected") throw result.reason;
      }
      assert.equal(relays.length, 23);
      const connected = performance.now();
      const token = `First${marker}`;
      const final = `${token} complete`;
      const visibleBeforeCompletion = await page.evaluate(async (text) => {
        window.answer(text, false);
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))),
        );
        return document.body.innerText.includes(text);
      }, token);
      const streamed = performance.now();
      if (version === "candidate")
        assert.ok(visibleBeforeCompletion, "The renderer must show the reply before it ends.");
      await page.evaluate((text) => window.answer(text, true), final);
      await page.waitForFunction((text) => document.body.innerText.includes(text), token);
      const first = visibleBeforeCompletion ? streamed : performance.now();
      await page.waitForFunction((text) => document.body.innerText.includes(text), final);
      const completed = performance.now();
      await Promise.all(relays.map((relay) => relay.verify()));
      const tools = performance.now();
      await button("Search OpenBot").click();
      await page.locator('input[aria-label="Search OpenBot"]').fill(marker);
      await page.waitForFunction((text) => document.body.innerText.toLowerCase().split(text).length >= 4, marker);
      await page.keyboard.press("Escape");
      await button("Settings").click();
      await page.getByText("Link analytics to my account", { exact: true }).first().waitFor();
      const end = performance.now();
      await page.keyboard.press("Escape");
      assert.deepEqual(errors, []);
      const row = {
        version,
        round,
        mode,
        totalMs: end - started,
        startupMs: usable - started,
        ...(instance && mode === "cold"
          ? { launchMs, harnessMs: readyToNavigate - launchStart, loadMs: usable - readyToNavigate }
          : {}),
        firstMenuMs: menuOpened - started,
        panelMs,
        serverSettingsMs: settingsReady - usable,
        providersMs: providers - usable,
        chatMs: opened - providers,
        firstVisibleMs: first - sent,
        visibleBeforeCompletion,
        replyMs: completed - sent,
        connectMs: connected - connecting,
        readOnlyCalls: relays.length,
        toolCheckMs: tools - completed,
        historyAndSettingsMs: end - tools,
      };
      samples.push(row);
      console.log(version, round, mode, Math.round(row.totalMs));
    }
  } finally {
    await Promise.all(relays.map((relay) => relay.close()));
    if (instance) await instance.close();
    else await context.close();
  }
}
try {
  for (const [id, path] of Object.entries(versions))
    hashes[id] = createHash("sha256")
      .update(await readFile(join(path, "out/renderer/index.html")))
      .digest("hex");
  assert.notEqual(hashes.candidate, hashes.installed);
  if (secondary) {
    for (const version of ["installed", "candidate"]) await visit(version, 1);
    await writeFile(join(work, `${label}-entries.json`), JSON.stringify({ hashes, samples }, null, 2));
  } else {
    for (let round = 1; round <= rounds; round++) {
      for (const version of round % 2 ? ["installed", "candidate"] : ["candidate", "installed"])
        await visit(version, round);
    }
    const total = (version, mode) =>
      samples.filter((s) => s.version === version && (!mode || s.mode === mode)).reduce((sum, s) => sum + s.totalMs, 0);
    const ratios = Object.fromEntries(
      ["cold", "warm", "combined"].map((key) => {
        const mode = key === "combined" ? null : key;
        return [key, total("installed", mode) / total("candidate", mode)];
      }),
    );
    const report = {
      scope: desktop
        ? "Fresh hidden Electron process and packaged renderer from disk, local preview backend, simulated streaming, 23 local MCP fixtures. Includes harness launch and driver time. No live inference."
        : "Packaged renderers in fresh headless browser contexts, local preview data, simulated streaming and 23 loopback MCP fixtures. A frame check precedes completion. No desktop process startup or real inference.",
      diskFixture,
      hashes,
      rounds,
      ratios,
      samples,
    };
    await writeFile(
      join(work, label ? `${label}-workflow.json` : rounds >= 10 ? "workflow.json" : "trial.json"),
      JSON.stringify(report, null, 2),
    );
  }
} finally {
  await browser?.close();
}
