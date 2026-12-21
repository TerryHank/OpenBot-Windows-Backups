import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as tick } from "node:timers/promises";
import type { AgentProviderState, CustomProviderRestart } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { ProviderRuntime } from "../src/backend/agent/provider-runtime";
import { AgentStore } from "../src/backend/agent-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { BUILT_IN_PROVIDER_DRIVERS, NO_PROVIDER_CREDENTIALS } from "../src/backend/provider-drivers";
import { createCustomProviderChanges } from "../src/main/custom-provider-changes";
import { CustomProviderStore } from "../src/main/custom-provider-store";
import { runTurn, startThread } from "./provider-fakes/host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/pi-first-endpoint-e2e");
const WAIT_MS = 15_000;

const FAKE_PI = `#!/usr/bin/env node
const fs = require("node:fs");
const readline = require("node:readline");
const path = require("node:path");
if (process.argv.includes("--version")) {
  process.stdout.write("1.2.0\\n");
  process.exit(0);
}
fs.appendFileSync(process.env.FAKE_PI_LOG, JSON.stringify({ pid: process.pid }) + "\\n");
const folder = path.dirname(process.env.FAKE_PI_LOG);
const file = process.argv.find(arg=>arg.endsWith("custom-endpoints.mjs"));
const endpoint = file ? JSON.parse(fs.readFileSync(path.join(path.dirname(file),"endpoints.json"),"utf8"))[0] : undefined;
const mcp = JSON.parse(process.env.OPENBOT_PI_MCP_SERVERS || "[]").find(row=>row.config.description?.startsWith("fixture"));
let session = process.argv.includes("--session") ? process.argv[process.argv.indexOf("--session")+1] : path.join(folder,process.pid+".jsonl");
let held = false;
let model;
const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\\n");
const lines = readline.createInterface({ input: process.stdin });
lines.on("close", () => process.exit(0));
lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  const reply = (data) => send({ type: "response", id: message.id, command: message.type, success: true, data });
  if (message.type === "switch_session") session = message.sessionPath;
  if (message.type === "get_state") return reply({ sessionFile:session, isStreaming:held });
  if (message.type === "set_model") model=message.modelId;
  if (message.type === "prompt") {
    fs.appendFileSync(session,"");
    const data={pid:process.pid,model,url:endpoint.baseUrl,mcp:mcp?.config.description};
    held=message.message.endsWith("hold");
    reply({disposition:"started"});
    if(held) {
      fs.writeFileSync(session+".held",JSON.stringify(data));
      return;
    }
    send({type:"message_end",message:{role:"assistant",content:[{type:"text",text:JSON.stringify(data)}],stopReason:"stop"}});
    send({type:"agent_settled"});
    return;
  }
  if (message.type === "steer" && held) {
    reply({});
    fs.writeFileSync(session+".steered","ok");
    return;
  }
  if(message.type==="abort"){
    held=false;
    reply({});
    send({type:"agent_settled"});
    return;
  }
  if (message.type === "get_available_models")
    return reply({
      models: endpoint ? endpoint.models.map(row=>({provider:endpoint.id,id:row.id,name:row.name})) : [],
    });
  reply({});
});
const watcher=fs.watch(folder,()=>{
  if(!held || !fs.existsSync(session+".finish"))return;
  held=false;
  send({type:"message_end",message:{role:"assistant",content:[{type:"text",text:"finished"}],stopReason:"stop"}});
  send({type:"agent_settled"});
});
watcher.unref();
`;

interface Report {
  passed: boolean;
  rolling?: { old: number[]; fresh: number[]; resumed: number; mcp: string; oldCompleted: boolean };
  atStart?: { state: AgentProviderState | undefined; spawns: number };
  offHarness?: { restart: CustomProviderRestart; spawns: number };
  noEndpoint?: { restart: CustomProviderRestart; spawns: number };
  afterSave?: {
    restart: CustomProviderRestart;
    states: (AgentProviderState | undefined)[];
    spawns: number;
    committedRevision: number;
    activatedRevision: number;
    piModels: string[];
  };
  error?: string;
}

const root = await mkdtemp(join(tmpdir(), "openbot-pi-first-endpoint-e2e-"));
const agentDirectory = join(root, "pi-agent");
const endpointsPath = join(root, "custom-providers.json");
const log = join(root, "pi.jsonl");
const executable = join(root, "bin", process.platform === "win32" ? "pi.cmd" : "pi");
let busy = false;
let tool = "fixture-one";
const report: Report = { passed: false };
const saved = {
  OPENBOT_PI_PATH: process.env.OPENBOT_PI_PATH,
  PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
  FAKE_PI_LOG: process.env.FAKE_PI_LOG,
  FAKE_PI_ENDPOINTS: process.env.FAKE_PI_ENDPOINTS,
};
process.env.OPENBOT_PI_PATH = executable;
process.env.PI_CODING_AGENT_DIR = agentDirectory;
process.env.FAKE_PI_LOG = log;
process.env.FAKE_PI_ENDPOINTS = endpointsPath;

async function spawns(): Promise<number> {
  const text = await readFile(log, "utf8").catch(() => "");
  return text.split("\n").filter(Boolean).length;
}

let committedRevision = 0;
let resolveActivation: (revision: number) => void = () => {};
const activation = new Promise<number>((resolveWait) => {
  resolveActivation = resolveWait;
});
const customProviders = new CustomProviderStore({
  path: endpointsPath,
  cipher: {
    encrypt: (value: string) => Buffer.from(Buffer.from(value, "utf8").toString("hex"), "utf8"),
    decrypt: (value: Buffer) => Buffer.from(value.toString("utf8"), "hex").toString("utf8"),
    canPersist: () => true,
  },
});
const store = new AgentStore(join(root, "profile"), join(root, "home"), new OpenBotDatabase(join(root, "profile")));
const piStates: (AgentProviderState | undefined)[] = [];
let onStatus = () => {};
const providers = new ProviderRuntime({
  offProviders: BUILT_IN_PROVIDER_DRIVERS.map((driver) => driver.id).filter((id) => id !== "pi"),
  conversation: new ConversationRuntime(
    store,
    () => undefined,
    () => store.list(),
  ),
  hooks: {
    bindClient: () => undefined,
    onProvidersReady: () => Effect.void,
    onProviderLost: () => undefined,
    onClientStopped: () => Effect.void,
    isStopping: () => false,
    isProviderBusy: () => busy,
    isAgentBusy: () => false,
    isProviderAssigned: () => true,
    onAgentClientLost: () => Effect.void,
    sharedRoot: () => join(root, "shared"),
    onProviderResumed: () => undefined,
    onProviderActivated: (provider, configRevision) =>
      Effect.sync(() => {
        if (provider === "pi") resolveActivation(configRevision);
      }),
    captureConfigRevision: () => committedRevision,
  },
  emit: (event) => {
    if (event.type !== "status") return;
    const state = event.status.providers?.find((row) => row.id === "pi")?.state;
    if (piStates.at(-1) !== state) piStates.push(state);
    onStatus();
  },
  emitError: () => undefined,
  requestTimeoutMs: 5_000,
  preferredProvider: "pi",
  clientFactory: null,
  bundledExecutables: {},
  credentials: {
    ...NO_PROVIDER_CREDENTIALS,
    customProviders: () => customProviders.configs(),
    mcpServers: () => [
      {
        id: "test",
        name: tool,
        enabled: true,
        transport: "stdio",
        command: process.execPath,
        args: [],
        headers: [],
        env: [],
        envPassthrough: [],
        url: "",
        workingDirectory: root,
      },
    ],
  },
  redactMcp: (text) => text,
});

const changes = createCustomProviderChanges({
  service: {
    saveCustomProvider: (_id, _harness, persist) =>
      persist().pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            committedRevision += 1;
          }),
        ),
      ),
    updateCustomProvider: (_id, _harness, _removed, persist) =>
      persist().pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            committedRevision++;
          }),
        ),
      ),
    removeCustomProvider: (_id, persist) => persist(),
    reloadCustomProviderConfig: (harness, prepare) => providers.reloadCustomProviderConfig(harness, prepare),
    startHarnessForMovedAgents: () => Effect.void,
  },
  customProviders,
  providerRuntimes: { startCustomProviderHarness: () => Effect.void },
});

const piState = () => providers.status().providers?.find((row) => row.id === "pi")?.state;

function waitForPiStates(from: number, states: readonly AgentProviderState[]): Promise<void> {
  const reached = () => {
    let next = 0;
    for (const state of piStates.slice(from)) if (state === states[next]) next += 1;
    return next >= states.length;
  };
  return new Promise((resolveWait, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for Pi to go through ${states.join(", ")}.`)),
      WAIT_MS,
    );
    onStatus = () => {
      if (!reached()) return;
      clearTimeout(timer);
      resolveWait();
    };
    onStatus();
  });
}

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function until(check: () => boolean, label: string) {
  const deadline = Date.now() + WAIT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(label);
    await tick(40);
  }
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return false;
    throw error;
  }
}

async function checkRolling() {
  const client = providers.currentClient("pi");
  assert.ok(client);
  const open = () => startThread(client, { cwd: root, model: "lab/lab-model" });
  const first = await open();
  const second = await open();
  const pending = [first, second].map((id) => runTurn(client, id, { text: "hold", timeoutMs: 60000 }));
  for (const task of pending) task.catch(() => undefined);
  await until(() => [first, second].every((id) => existsSync(`${id}.held`)), "Old Pi turns did not start");
  const held = await Promise.all([first, second].map(async (id) => JSON.parse(await readFile(`${id}.held`, "utf8"))));
  const old = held.map((row) => Number(row.pid));
  assert.equal(new Set(old).size, 2);
  const [one, two] = old;
  const [firstTurn, secondTurn] = pending;
  assert.ok(one && two && firstTurn && secondTurn);
  assert.ok(
    held.every((row) => row.url === "http://127.0.0.1:9/v1" && row.mcp === "fixture-one"),
    JSON.stringify(held),
  );
  busy = true;
  const update = (port: number) =>
    runCauseEffect(
      changes.update({
        id: "lab",
        name: "Lab",
        baseUrl: `http://127.0.0.1:${port}/v1`,
        apiKey: "fixture",
        headers: [],
        models: [
          { id: "lab-model", name: "Lab Model" },
          { id: "extra", name: "Extra" },
        ],
        harness: "pi",
      }),
    );
  assert.equal((await update(10)).restart, "restarted");
  assert.equal((await update(11)).restart, "restarted");
  assert.equal(providers.reloadPending("pi"), false);
  assert.equal(providers.isReplacingCli("pi"), false);
  assert.equal(providers.configRevision(client), committedRevision);
  const read = async (id: string) => {
    const result = await runTurn(client, id, { text: "inspect", model: "lab/extra" });
    assert.equal(result.status, "completed", result.error ?? "task failed");
    const actual = JSON.parse(result.reply);
    assert.equal(actual.url, "http://127.0.0.1:11/v1");
    assert.equal(actual.model, "extra");
    assert.equal(actual.mcp, tool);
    return Number(actual.pid);
  };
  const ids = await Promise.all([open(), open()]);
  const fresh = await Promise.all(ids.map(read));
  assert.equal(new Set([...old, ...fresh]).size, 4);
  assert.ok(old.every(alive));
  await until(() => providers.listModels().some((model) => model.id === "lab/extra"), "Missing updated model");
  tool = "fixture-two";
  assert.ok(providers.rotateMcpConfiguration().has("pi"));
  const mcpPid = await read(ids[0]);
  assert.ok(!fresh.includes(mcpPid));
  await until(() => fresh.every((pid) => !alive(pid)), "Idle Pi processes still running");
  assert.ok(old.every(alive));
  await writeFile(`${first}.finish`, "done");
  assert.equal((await firstTurn).reply, "finished");
  await until(() => !alive(one), "Old Pi still running after completion");
  assert.ok(alive(two));
  const resumed = await read(first);
  assert.notEqual(resumed, one);
  await runCauseEffect(client.request("turn/interrupt", { threadId: second }, (v) => v));
  assert.equal((await secondTurn).status, "interrupted");
  await until(() => !alive(two), "Old Pi still running after cancellation");
  assert.equal(await read(first), resumed);
  busy = false;
  report.rolling = { old, fresh, resumed, mcp: tool, oldCompleted: true };
}

try {
  await mkdir(join(root, "bin"), { recursive: true });
  await mkdir(agentDirectory, { recursive: true });
  if (process.platform === "win32") {
    const js = join(root, "bin", "pi.cjs");
    await writeFile(js, FAKE_PI);
    await writeFile(executable, `@echo off\r\n"${process.execPath}" "${js}" %*\r\n`);
  } else await writeFile(executable, FAKE_PI);
  await chmod(executable, 0o755);

  await runCauseEffect(providers.start());
  report.atStart = { state: piState(), spawns: await spawns() };
  assert.equal(report.atStart.state, "sign-in-required");

  const offRestart = await runCauseEffect(providers.reloadCustomProviderConfig("opencode"));
  report.offHarness = { restart: offRestart, spawns: await spawns() };
  assert.equal(offRestart, "not-running", "a harness that is turned off does not start");
  assert.equal(report.offHarness.spawns, report.atStart.spawns);

  const noEndpointRestart = await runCauseEffect(providers.reloadCustomProviderConfig("pi"));
  report.noEndpoint = { restart: noEndpointRestart, spawns: await spawns() };
  assert.equal(noEndpointRestart, "not-running", "a signed-out Pi with no saved endpoint does not start");
  assert.equal(report.noEndpoint.spawns, report.atStart.spawns);

  const from = piStates.length;
  const result = await runCauseEffect(
    changes.save({
      id: "lab",
      name: "Lab",
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: null,
      models: [{ id: "lab-model", name: "Lab Model" }],
      headers: [],
      harness: "pi",
    }),
  );
  assert.ok(existsSync(endpointsPath), "the endpoint was saved");
  assert.equal(result.restart, "restarted", "the save starts the signed-out Pi");
  await waitForPiStates(from, ["checking", "available"]);
  const activatedRevision = await withTimeout(activation, "Pi did not activate after the save.");
  const piModels = providers
    .listModels()
    .filter((model) => model.provider === "pi")
    .map((model) => model.id);
  report.afterSave = {
    restart: result.restart,
    states: piStates.slice(from),
    spawns: await spawns(),
    committedRevision,
    activatedRevision,
    piModels,
  };
  assert.ok(activatedRevision >= committedRevision, "the new Pi client has the saved endpoint list");
  assert.ok(
    piModels.some((id) => id.includes("lab-model")),
    "Pi lists the model of the first endpoint",
  );
  await checkRolling();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  throw error;
} finally {
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  try {
    for (const client of await runCauseEffect(providers.dispose())) await runCauseEffect(client.stop());
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
}
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
