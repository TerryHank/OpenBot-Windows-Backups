import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { AGENT_PROVIDERS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";

const out = resolve(import.meta.dirname, "../.openbot-build/session-settings-offline");
mkdirSync(out, { recursive: true });
const childFolder = process.env.OPENBOT_OFFLINE_E2E_FOLDER;
if (!childFolder) {
  const folder = mkdtempSync(join(out, "test-"));
  try {
    const runtime =
      typeof Bun === "undefined"
        ? ["--import", "tsx"]
        : ["--preload", join(import.meta.dirname, "team-api-routes-e2e-electron.mjs")];
    const child = spawnSync(process.execPath, [...runtime, import.meta.filename], {
      stdio: "inherit",
      windowsHide: true,
      env: { ...process.env, OPENBOT_OFFLINE_E2E_FOLDER: basename(folder) },
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0);
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  process.exit(0);
}
assert.match(childFolder, /^test-[a-zA-Z0-9_-]+$/);
const root = join(out, childFolder);
const data = join(root, "user-data");
const home = join(root, "home");
mkdirSync(home);
process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = join(home, "absent-cli");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const unused = () => Effect.die(new Error("Unexpected browser request."));
const browser: AgentBrowserHost = {
  listTabs: () => [],
  toolCanUseTab: () => false,
  beginTakeover: unused,
  endTakeover: () => {},
  resolveUploadTarget: unused,
  handleDynamicTool: unused,
  userControlTabFor: () => null,
  awaitUserControlRelease: unused,
  onChanged: () => () => {},
  onControlChanged: () => () => {},
  onDocumentChanged: () => () => {},
  clearControls: () => {},
  endControl: () => {},
  close: () => Effect.void,
  clearAgentSession: () => Effect.void,
  shareTab: () => undefined,
  unshareThread: () => undefined,
  agentTab: () => null,
};
const database = new OpenBotDatabase(data);
const store = new AgentStore(data, home, database);
const mailbox = new MailboxStore(data, store.sharedRoot, database);
const service = new AgentService({ store, mailbox, browser, offProviders: AGENT_PROVIDERS });
const providers = ["codex", "pi", "inception", "deepseek", "openrouter", "muse", "claude"] as const;
try {
  await runCauseEffect(service.initialize());
  const agent = await runCauseEffect(
    store.createAgent({ name: "Offline", description: "", avatarSeed: "offline", avatarHue: null }),
  );
  const read = (id: string) => runCauseEffect(service.readAgentSessionSettings(id));
  const times = [];
  for (const provider of providers) {
    await runCauseEffect(store.updateAgent({ agentId: agent.id, provider }));
    const start = performance.now();
    const settings = await read(agent.id);
    times.push({ provider, ms: performance.now() - start });
    assert.deepEqual(settings, {
      agentId: agent.id,
      providerIdentity: provider,
      options: [],
      overrides: {},
      pending: false,
    });
  }
  await assert.rejects(read("missing-agent"));
  for (const provider of ["opencode", "grok"] as const) {
    await runCauseEffect(store.updateAgent({ agentId: agent.id, provider }));
    await assert.rejects(read(agent.id));
  }
  writeFileSync(join(out, "report.json"), JSON.stringify({ passed: true, times }, null, 2));
} finally {
  await runCauseEffect(service.stop());
  database.close();
}
