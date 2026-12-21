import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serializeChatTagReference } from "@openbot/contracts/chat-tag-references";
import {
  AGENT_PROVIDERS,
  CONVERSATION_SNAPSHOT_MESSAGE_LIMIT,
  type ConversationMessage,
  latestTurnAnswer,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import type { AgentBrowserHost } from "../src/backend/agent/turn-lifecycle";
import { completeLines } from "./complete-lines";

const forgetOnly = process.argv.includes("--message-forget-only");
const OUT = resolve(
  import.meta.dirname,
  forgetOnly ? "../.openbot-build/message-forget-e2e" : "../.openbot-build/agent-message-access-e2e",
);
const root = await mkdtemp(join(tmpdir(), "openbot-message-access-"));
const userData = join(root, "user-data");
const home = join(root, "home");
const fakeCodex = join(root, process.platform === "win32" ? "codex.cmd" : "codex");
const fakeLog = join(root, "codex.jsonl");
const contextLog = join(root, "contexts.jsonl");
const planFile = join(root, "plan.json");

process.env.HOME = home;
if (process.platform === "win32") process.env.USERPROFILE = home;
process.env.CODEX_HOME = join(home, ".codex");
process.env.OPENBOT_CODEX_PATH = fakeCodex;
mkdirSync(home, { recursive: true });

const { DashboardPagesStore } = await import("../src/backend/dashboard-pages-store");
const { DashboardPagesService } = await import("../src/main/dashboard-pages-service");
const { AgentService } = await import("../src/backend/agent-service");
const { AgentStore } = await import("../src/backend/agent-store");
const { runCauseEffect } = await import("../src/backend/effect-boundary");
const { MailboxStore } = await import("../src/backend/mailbox-store");
const { OpenBotDatabase } = await import("../src/backend/openbot-database");
const { AgentMemoryStore } = await import("../src/backend/agent-memory-store");

const PERSON = { id: "local", name: "Alex" };
const listedAgents = z.object({ agents: z.array(z.object({ id: z.string() })) });
const MEMBER = { id: "member-remote", name: "Sam" };

const FAKE_CODEX = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.160.1\\n");
  process.exit(0);
}
const LOG = ${JSON.stringify(fakeLog)};
const PLAN = ${JSON.stringify(planFile)};
const CONTEXT_LOG = ${JSON.stringify(contextLog)};
const config = { config: { mcp_servers: {} }, layers: [{ name: { type: "user", file: "/fake/.codex/config.toml", profile: null }, version: "1", config: { mcp_servers: {} } }] };
let buffer = "";
let threads = 0;
let turns = 0;
const waiting = new Map();
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});
const write = (message) => process.stdout.write(JSON.stringify(message) + "\\n");
const finish = (threadId, turnId, text = "Done.") => {
  const item = { type: "agentMessage", id: "message-" + turnId, text, phase: "final_answer" };
  write({ method: "item/completed", params: { threadId, turnId, item } });
  write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
};
const answer = (message) => {
  const params = message.params || {};
  if (["thread/start", "thread/resume", "thread/unsubscribe", "turn/start"].includes(message.method))
    appendFileSync(CONTEXT_LOG, JSON.stringify(message) + "\\n");
  switch (message.method) {
    case "initialize": return write({ id: message.id, result: {} });
    case "account/read": return write({ id: message.id, result: { account: { type: "chatgpt", email: "codex@example.com" } } });
    case "account/rateLimits/read": return write({ id: message.id, result: { rateLimits: { limitId: "codex", primary: null, secondary: null }, rateLimitsByLimitId: null } });
    case "model/list": return write({ id: message.id, result: { data: [{ model: "gpt-6-luna", displayName: "GPT-6 Luna" }] } });
    case "plugin/list": return write({ id: message.id, result: { marketplaces: [] } });
    case "config/read": return write({ id: message.id, result: config });
    case "config/batchWrite": return write({ id: message.id, result: {} });
    case "thread/start": return write({ id: message.id, result: { thread: { id: "thread-" + process.pid + "-" + (++threads), turns: [] } } });
    case "thread/resume": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "thread/unsubscribe": return write({ id: message.id, result: { status: "Unsubscribed" } });
    case "thread/archive":
    case "thread/name/set": return write({ id: message.id, result: {} });
    case "thread/turns/list":
    case "thread/items/list": return write({ id: message.id, result: { data: [], nextCursor: null } });
    case "thread/read": return write({ id: message.id, result: { thread: { id: params.threadId, turns: [] } } });
    case "turn/start": {
      const turnId = "turn-" + process.pid + "-" + (++turns);
      const text = (params.input || []).map((item) => item.text || "").join("\\n");
      write({ id: message.id, result: { turn: { id: turnId, status: "inProgress", items: [] } } });
      write({ method: "turn/started", params: { threadId: params.threadId, turn: { id: turnId } } });
      const current = text.split("--- end previous transcript ---").at(-1) || text;
      const step = [...current.matchAll(/STEP:([a-z0-9-]+)/g)].at(-1)?.[1];
      if (step === "mcp-wait") return;
      if (step === "forget-assistant") return finish(params.threadId, turnId, "FORGET-ASSISTANT-ANSWER-3fc1");
      if (step === "mcp-redact") return finish(params.threadId, turnId, "Result: mcp-test-private-value");
      if (step === "quiet-preview") return finish(params.threadId, turnId, "[[no-update]]");
      if (step === "fail-preview") {
        return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: turnId, status: "failed", error: { message: "Test failure" } } } });
      }
      const call = step ? JSON.parse(readFileSync(PLAN, "utf8"))[step] : undefined;
      if (!call) return setTimeout(() => finish(params.threadId, turnId), 20);
      const id = "tool-" + turnId;
      waiting.set(id, { threadId: params.threadId, turnId, step });
      return write({
        id,
        method: "item/tool/call",
        params: {
          threadId: params.threadId,
          turnId,
          callId: "call-" + turnId,
          namespace: "openbot",
          tool: "tool_call",
          arguments: { name: "openbot." + call.tool, arguments: call.args },
        },
      });
    }
    case "turn/interrupt": {
      write({ id: message.id, result: {} });
      return write({ method: "turn/completed", params: { threadId: params.threadId, turn: { id: params.turnId, status: "interrupted" } } });
    }
    default:
      return write({ id: message.id, error: { code: -32601, message: "Method not found: " + message.method } });
  }
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let newline = buffer.indexOf("\\n");
  while (newline >= 0) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (line) {
      const message = JSON.parse(line);
      if (message.method && message.id !== undefined) answer(message);
      else if (!message.method && waiting.has(message.id)) {
        const turn = waiting.get(message.id);
        waiting.delete(message.id);
        appendFileSync(LOG, JSON.stringify({ step: turn.step, result: message.result ?? null, error: message.error ?? null }) + "\\n");
        finish(turn.threadId, turn.turnId);
      }
    }
    newline = buffer.indexOf("\\n");
  }
});
`;

interface ToolLog {
  step: string;
  result: { success: boolean; contentItems: { type: string; text: string }[] } | null;
  error: unknown;
}

const unused = () => Effect.die(new Error("Not used by this check."));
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

async function waitFor<T>(label: string, read: () => T | null | undefined | false, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

function toolLogs(): ToolLog[] {
  let text = "";
  try {
    text = readFileSync(fakeLog, "utf8");
  } catch {
    return [];
  }
  return completeLines(text)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const report: {
  calls: { step: string; success: boolean; text: string }[];
  checks: { name: string; passed: boolean }[];
  passed: boolean;
  error?: string;
} = { calls: [], checks: [], passed: false };

function pass(name: string, condition: boolean, detail?: string) {
  report.checks.push({ name, passed: condition });
  assert.ok(condition, detail ? `${name}: ${detail}` : name);
}

async function stepResult(step: string) {
  const entry = await waitFor(`the ${step} tool result`, () =>
    toolLogs().find((item) => item.step === step && (!step.startsWith("mcp-") || item.result !== null)),
  );
  const text = entry.result?.contentItems.map((item) => item.text).join("\n") ?? JSON.stringify(entry.error);
  const result = { step, success: entry.result?.success === true, text };
  report.calls.push(result);
  return result;
}

if (process.platform === "win32") {
  await writeFile(join(root, "fixture.cjs"), FAKE_CODEX);
  await writeFile(fakeCodex, '@node "%~dp0fixture.cjs" %*\r\n');
} else await writeFile(fakeCodex, FAKE_CODEX, { mode: 0o755 });
const database = new OpenBotDatabase(userData);
const store = new AgentStore(userData, home, database);
const mailbox = new MailboxStore(userData, store.sharedRoot, store.database);
const hidden: { agentId: string | null } = { agentId: null };
const pages = new DashboardPagesStore(join(userData, "pages.json"));
const dashboard = new DashboardPagesService(pages);
let autoApprove = true;
const { actionFixture, mcpTables } = await import("./openbot-mcp-actions-e2e");
const tables = mcpTables(store.sharedRoot);
const serviceOptions = {
  tables,
  dashboardPages: dashboard.forAgents(),
  personCanAdminister: (personId) => personId === PERSON.id,
  store,
  mailbox,
  browser,
  preferredProvider: "codex",
  offProviders: AGENT_PROVIDERS.filter((provider) => provider !== "codex"),
  timezone: () => "UTC",
  channelRemotePerson: (personId) => personId === MEMBER.id,
  channelPersonAgentLevel: (personId, agentId) =>
    personId === MEMBER.id && agentId === hidden.agentId ? "none" : "chat",
  approvalAutomation: {
    autoApproves: () => autoApprove,
    set: () => Effect.succeed({ defaultAutoApprove: true, autoApproveOverrides: {} }),
  },
} satisfies ConstructorParameters<typeof AgentService>[0];
let agents = new AgentService(serviceOptions);

const approvals: { requestId: string | number; reason: string | null }[] = [];
agents.on("event", (event) => {
  if (event.type === "approval") approvals.push({ requestId: event.approval.requestId, reason: event.approval.reason });
});

function idle(agentId: string) {
  return waitFor("the agent to finish", () =>
    agents
      .listQueue(agentId)
      .deliveries.every((delivery) => !["queued", "starting", "running"].includes(delivery.status)),
  );
}

async function create(name: string) {
  const agent = await runCauseEffect(
    agents.createAgent({
      name,
      description: `${name} helps with tests.`,
      avatarSeed: name.toLowerCase(),
      avatarHue: null,
      initialMessage: "Hello.",
    }),
  );
  await idle(agent.id);
  return agent;
}

async function checkPreviewOutsideSnapshot() {
  const { id: agentId } = await runCauseEffect(
    store.createAgent({ name: "Reporter", description: "Writes reports.", avatarSeed: "reporter", avatarHue: null }),
  );
  const threadId = store.ensureThreadIdNow(agentId);
  const request = "Check the last two reports.";
  const answer = "Both reports are complete.";
  const count = CONVERSATION_SNAPSHOT_MESSAGE_LIMIT * 2;
  const message = (index: number, author: ConversationMessage["author"], text: string): ConversationMessage => ({
    id: `report-${index}`,
    author,
    text,
    createdAt: new Date(index * 1000).toISOString(),
    status: "completed",
  });
  const reply = message(count + 1, "assistant", answer);
  database.persistConversationChanges({
    agentId,
    threadId,
    activeTurnId: null,
    changedMessages: [
      message(0, "user", request),
      ...Array.from({ length: count }, (_, index) => ({
        ...message(index + 1, "assistant", "Checking the report."),
        itemType: "commentary",
      })),
      reply,
    ],
    eventType: "conversation.updated",
  });
  await runCauseEffect(store.updatePreview(agentId, answer));
  const recent = database.readConversationPage(
    agentId,
    threadId,
    { type: "latest" },
    CONVERSATION_SNAPSHOT_MESSAGE_LIMIT,
  );
  assert.ok(recent.pageInfo.hasOlder && recent.messages.every((item) => item.text !== request));
  await Effect.runPromise(
    agents.deleteConversationMessage({ agentId, messageId: reply.id }, { memberId: null, deleteAny: true }),
  );
  pass(
    "A request outside the recent chat pages replaces the deleted reply",
    database.listAgents().find((agent) => agent.id === agentId)?.preview === request &&
      store.get(agentId)?.preview === request,
  );
}

async function checkDeletedPreviews() {
  const { id: agentId } = await create("Preview");
  const mentioned = await create("Mentioned");
  const tag = serializeChatTagReference("agent", mentioned.name, mentioned.id);
  const request = `Ask ${tag} to check the latest release. ${"Review the notes. ".repeat(11).trim()}`;
  await runCauseEffect(agents.sendMessage({ agentId, text: request }, PERSON));
  await idle(agentId);
  const { messages, threadId } = await runCauseEffect(agents.readConversation(agentId));
  const first = messages.find((message) => message.text === "Hello.");
  const last = messages.findLast((message) => message.author === "assistant" && message.text === "Done.");
  const current = messages.find((message) => message.text === request);
  assert.ok(first && last && current);
  const preview = () => database.listAgents().find((agent) => agent.id === agentId);
  const remove = (messageId: string) =>
    Effect.runPromise(agents.deleteConversationMessage({ agentId, messageId }, { memberId: null, deleteAny: true }));
  const time = preview()?.updatedAt;
  await remove(first.id);
  pass("Deleting an older request keeps the latest reply in the sidebar", preview()?.preview === last.text);
  await remove(last.id);
  const shortened = preview()?.preview;
  pass(
    "The previous request replaces a deleted reply",
    !!shortened && shortened.startsWith("Ask @Mentioned") && shortened.length < request.length,
  );
  const saved = () => database.readConversationMessages(agentId, threadId, [current.id]).length === 1;
  database.connection.exec(`
    CREATE TEMP TRIGGER reject_preview BEFORE INSERT ON orchestration_events
    WHEN NEW.event_type = 'agent.preview-updated'
    BEGIN SELECT RAISE(ABORT, 'Test preview write failure'); END
  `);
  try {
    await assert.rejects(remove(current.id));
    const retained = await runCauseEffect(agents.readConversation(agentId));
    pass(
      "A failed preview write keeps the message, delivery and preview",
      saved() &&
        retained.messages.some((item) => item.id === current.id) &&
        !!mailbox.getDelivery(current.id) &&
        preview()?.preview === shortened &&
        store.get(agentId)?.preview === shortened,
    );
  } finally {
    database.connection.exec("DROP TRIGGER reject_preview");
  }
  await runCauseEffect(store.updateAgent({ agentId: mentioned.id, name: "Renamed" }));
  await remove(current.id);
  pass(
    "Deleting a long request removes its shortened preview after a rename",
    !saved() && !mailbox.getDelivery(current.id) && preview()?.preview === "Done.",
  );
  pass("Removing a message keeps the chat time", preview()?.updatedAt === time);
  const previous = messages.find(
    (message) => message.author === "assistant" && message.id !== last.id && message.text === "Done.",
  );
  assert.ok(previous);
  await remove(previous.id);
  pass("An empty chat keeps no deleted preview", preview()?.preview === "");
  const repeat = "STEP:fail-preview";
  const send = async (text: string) => {
    await runCauseEffect(agents.sendMessage({ agentId, text }, PERSON));
    await idle(agentId);
  };
  await send(repeat);
  await send("Check the old result.");
  await send(repeat);
  const history = await runCauseEffect(agents.readConversation(agentId));
  const attempts = history.messages.filter((item) => item.text === repeat);
  assert.ok(attempts[0] && attempts[1]?.status === "failed" && preview()?.preview === repeat);
  await remove(attempts[0].id);
  pass("A repeated request that failed keeps its preview", preview()?.preview === repeat);
  const routine = agents.createRoutine({
    agentId,
    name: "Check for updates",
    instruction: "STEP:quiet-preview",
    active: false,
    timezone: "UTC",
    schedule: { kind: "daily", time: "09:00" },
  });
  const run = await runCauseEffect(agents.testRoutine({ agentId, routineId: routine.id }));
  assert.ok(run.deliveryId);
  await idle(agentId);
  await send("STEP:fail-preview after a quiet routine");
  const after = await runCauseEffect(agents.readConversation(agentId));
  const recent = after.messages.find((item) => item.text === "STEP:fail-preview after a quiet routine");
  assert.ok(recent && after.messages.some((item) => item.text === "[[no-update]]"));
  await remove(recent.id);
  pass("A quiet routine marker stays out of the preview", preview()?.preview === repeat);
}

const hiddenDeliveries = (agentId: string) =>
  agents.listQueue(agentId).deliveries.filter((delivery) => delivery.sender.kind === "agent").length;

async function checkMessageForget() {
  const owner = await create("Forgetter");
  const peer = await create("Unchanged");
  const marker = "FORGET-CONTENT-83b9f6";
  const keep = "Keep this separate message.";
  const send = async (text: string) => {
    const receipt = await runCauseEffect(agents.sendMessage({ agentId: owner.id, text }, PERSON));
    await idle(owner.id);
    assert.equal(mailbox.getDelivery(receipt.deliveries[0]?.id ?? "")?.delivery.status, "completed");
  };
  await send(marker);
  await send(keep);
  const snapshot = await runCauseEffect(agents.readConversation(owner.id));
  const target = snapshot.messages.find((message) => message.text === marker);
  const { threadId } = snapshot;
  assert.ok(target && threadId);
  const sourceTurn = target.turnId ?? mailbox.getDelivery(target.id)?.delivery.turnId;
  assert.ok(sourceTurn);
  const session = database.activeProviderSession(threadId, "codex");
  const peerThread = store.get(peer.id)?.threadId;
  assert.ok(session && peerThread);
  const digest = (value: string) => createHash("sha256").update(value).digest("hex");
  const cacheFiles = [
    join(userData, "provider-handoffs", digest(session.externalSessionId)),
    join(userData, "provider-work-steps", "v2", digest(session.id)),
  ] as const;
  for (const path of [join(userData, "provider-handoffs"), join(userData, "provider-work-steps", "v2")])
    mkdirSync(path, { recursive: true });
  const keptTurn = snapshot.messages.findLast((message) => message.author === "assistant")?.turnId;
  assert.ok(keptTurn);
  writeFileSync(cacheFiles[0], marker);
  writeFileSync(cacheFiles[1], JSON.stringify({ [keptTurn]: marker }));
  const peerSession = database.activeProviderSession(peerThread, "codex");
  const memoryStore = new AgentMemoryStore(database);
  const related = memoryStore.saveAutomatic({ agentId: owner.id, text: marker, sourceTurnId: sourceTurn });
  const unrelated = memoryStore.saveAutomatic({
    agentId: owner.id,
    text: "Retain a separate fact.",
    sourceTurnId: "other-turn",
  });
  const manual = memoryStore.createManual(owner.id, "Retain a manual note.");
  assert.ok(related && unrelated);
  const reviewTurn = "memory-review-forget-fixture";
  database.persistConversationChanges({
    agentId: owner.id,
    threadId,
    activeTurnId: null,
    changedMessages: [
      {
        id: "review-status",
        turnId: reviewTurn,
        author: "system",
        source: "system",
        text: "Reviewed memories.",
        status: "completed",
        createdAt: new Date().toISOString(),
      },
    ],
    eventType: "thread.memory-reviewed",
  });
  const reviewMemory = memoryStore.saveAutomatic({
    agentId: owner.id,
    text: `Review ${marker}`,
    sourceTurnId: reviewTurn,
  });
  assert.ok(reviewMemory);
  database.saveThreadSummary(threadId, target.id, `Summary ${marker}`, 8);
  const erase = (messageId: string, memberId: string | null = null, deleteAny = true) =>
    Effect.runPromise(agents.deleteConversationMessage({ agentId: owner.id, messageId }, { memberId, deleteAny }));
  const remove = () => erase(target.id);
  await assert.rejects(erase(target.id, "stranger", false));
  pass(
    "A denied deletion retains the provider session and memory",
    database.activeProviderSession(threadId, "codex")?.id === session.id &&
      memoryStore.get(owner.id, related.id) !== null,
  );
  database.connection.exec(`CREATE TEMP TRIGGER reject_context_delete BEFORE INSERT ON orchestration_events
    WHEN NEW.event_type = 'provider-session.deactivated'
    BEGIN SELECT RAISE(ABORT, 'Test context write failure'); END`);
  try {
    await assert.rejects(remove());
    pass(
      "A context write failure rolls back the message, summary, memory and provider session",
      database.readConversationMessages(owner.id, threadId, [target.id]).length === 1 &&
        database.latestThreadSummary(threadId)?.text.includes(marker) === true &&
        memoryStore.get(owner.id, related.id) !== null &&
        database.activeProviderSession(threadId, "codex")?.id === session.id,
    );
  } finally {
    database.connection.exec("DROP TRIGGER reject_context_delete");
  }
  await remove();
  pass(
    "The selected message is removed",
    database.readConversationMessages(owner.id, threadId, [target.id]).length === 0,
  );
  pass("All chat summaries are removed", database.latestThreadSummary(threadId) === null);
  pass("The old provider session cannot resume", database.activeProviderSession(threadId, "codex") === null);
  pass("The message's automatic memory is removed", memoryStore.get(owner.id, related.id) === null);
  pass("The affected automatic review memory is removed", memoryStore.get(owner.id, reviewMemory.id) === null);
  pass(
    "The old handoff and captured tool cache are removed",
    cacheFiles.every((path) => !existsSync(path)),
  );
  pass(
    "Other automatic and manual memories remain",
    memoryStore.get(owner.id, unrelated.id) !== null && memoryStore.get(owner.id, manual.id) !== null,
  );
  pass(
    "Another agent's provider session remains",
    database.activeProviderSession(peerThread, "codex")?.id === peerSession?.id,
  );
  pass(
    "Other messages remain",
    database.readConversation(owner.id, threadId).messages.some((message) => message.text === keep),
  );
  const events = database.connection
    .prepare("SELECT payload_json FROM orchestration_events WHERE aggregate_type = 'thread' AND aggregate_id = ?")
    .all(threadId);
  const activities = database.connection
    .prepare("SELECT payload_json FROM projection_thread_activities WHERE thread_id = ?")
    .all(threadId);
  pass("Replay events and activities contain no deleted text", !JSON.stringify([events, activities]).includes(marker));
  const remainingSources = database.connection
    .prepare("SELECT aggregate_type, event_type FROM orchestration_events WHERE instr(payload_json, ?) > 0")
    .all(marker);
  pass(
    "Persistent replay sources contain no deleted content",
    remainingSources.length === 0,
    JSON.stringify(remainingSources),
  );
  database.rebuildThreadProjection(threadId);
  pass(
    "Projection replay cannot restore the message or its summary",
    database.readConversationMessages(owner.id, threadId, [target.id]).length === 0 &&
      database.latestThreadSummary(threadId) === null,
  );
  const before = readFileSync(contextLog, "utf8").trim().split("\n").length;
  writeFileSync(cacheFiles[0], marker);
  writeFileSync(cacheFiles[1], JSON.stringify({ [keptTurn]: marker }));
  await send("Continue using the remaining chat.");
  const requests = readFileSync(contextLog, "utf8")
    .trim()
    .split("\n")
    .slice(before)
    .map((line) => JSON.parse(line));
  pass(
    "The next turn starts a different provider session",
    database.activeProviderSession(threadId, "codex")?.externalSessionId !== session.externalSessionId &&
      requests.some((request) => request.method === "thread/start"),
  );
  pass("The actual next model input excludes the deleted content", !JSON.stringify(requests).includes(marker));
  pass("The actual next model input keeps the other chat", JSON.stringify(requests).includes(keep));
  await runCauseEffect(agents.stop());
  agents = new AgentService(serviceOptions);
  await runCauseEffect(agents.initialize());
  const afterRestart = readFileSync(contextLog, "utf8").trim().split("\n").length;
  await send("Continue after restart.");
  const restartedRequests = readFileSync(contextLog, "utf8")
    .trim()
    .split("\n")
    .slice(afterRestart)
    .map((line) => JSON.parse(line));
  pass(
    "Restart cannot resume the deleted context",
    restartedRequests.every(
      (request) => request.method !== "thread/resume" || request.params.threadId !== session.externalSessionId,
    ),
  );
  pass(
    "The real request after restart excludes the deleted content",
    !JSON.stringify(restartedRequests).includes(marker),
  );
  await send("STEP:forget-assistant");
  const assistantMarker = "FORGET-ASSISTANT-ANSWER-3fc1";
  const assistantSnapshot = await runCauseEffect(agents.readConversation(owner.id));
  const answer = assistantSnapshot.messages.find(
    (message) => message.author === "assistant" && message.text === assistantMarker,
  );
  assert.ok(answer);
  await erase(answer.id);
  const afterAssistantDelete = readFileSync(contextLog, "utf8").trim().split("\n").length;
  await send("Continue without the removed reply.");
  const assistantRequests = readFileSync(contextLog, "utf8")
    .trim()
    .split("\n")
    .slice(afterAssistantDelete)
    .map((line) => JSON.parse(line));
  pass(
    "Deleting an assistant reply removes it from the actual model input",
    !JSON.stringify(assistantRequests).includes(assistantMarker),
  );
  pass(
    "Deleting an assistant reply keeps the user's request",
    database.readConversation(owner.id, threadId).messages.some((message) => message.text === "STEP:forget-assistant"),
  );
  await send("Delete this older message during another turn.");
  const concurrent = await runCauseEffect(agents.readConversation(owner.id));
  const earlier = concurrent.messages.find(
    (message) => message.text === "Delete this older message during another turn.",
  );
  assert.ok(earlier);
  const waiting = await runCauseEffect(agents.sendMessage({ agentId: owner.id, text: "STEP:mcp-wait" }, PERSON));
  const waitingId = waiting.deliveries[0]?.id;
  assert.ok(waitingId);
  const active = await waitFor("the concurrent model turn", () => mailbox.getDelivery(waitingId)?.delivery.turnId);
  await assert.rejects(erase(waitingId));
  pass(
    "Deleting the current active request is still refused",
    mailbox.getDelivery(waitingId)?.delivery.status === "running",
  );
  await erase(earlier.id);
  pass(
    "Deleting an older message does not interrupt the active turn",
    mailbox.getDelivery(waitingId)?.delivery.status === "running",
  );
  await runCauseEffect(agents.interrupt(owner.id, active));
  await idle(owner.id);
  pass("Stop still reaches the retired active session", mailbox.getDelivery(waitingId)?.delivery.status !== "running");
  await waitFor("retired context cache cleanup", () => cacheFiles.every((path) => !existsSync(path)));
  pass(
    "The old context cache is released without another message",
    cacheFiles.every((path) => !existsSync(path)),
  );
  await send("Continue after the old turn stops.");
  await checkDeletedPreviews();
  await checkPreviewOutsideSnapshot();
}

async function checkExistingAccess() {
  const lead = await create("Lead");
  const helper = await create("Helper");
  const secret = await create("Secret");
  hidden.agentId = secret.id;
  await runCauseEffect(pages.initialize());
  for (const [id, agentId] of [
    ["private", secret.id],
    ["visible", lead.id],
  ] as const) {
    await runCauseEffect(
      pages.mutate({ type: "write", page: { id, agentId, title: id, markdown: `Report for ${id}` } }),
    );
  }
  const listedIds = (text: string) =>
    listedAgents
      .parse(JSON.parse(text))
      .agents.map((agent) => agent.id)
      .sort();

  writeFileSync(
    planFile,
    JSON.stringify({
      "member-pages": { tool: "dashboard_page", args: { action: "list" } },
      "member-read": { tool: "dashboard_page", args: { action: "read", pageId: "private" } },
      "member-show": { tool: "dashboard_page", args: { action: "show", pageId: "private" } },
      "member-publish": { tool: "dashboard_page", args: { action: "publish", pageId: "visible" } },
      "person-remove": { tool: "dashboard_page", args: { action: "remove", pageId: "visible" } },
      "remove-changed": { tool: "dashboard_page", args: { action: "remove", pageId: "visible" } },
      "remove-unchanged": { tool: "dashboard_page", args: { action: "remove", pageId: "visible" } },
      "person-publish": {
        tool: "dashboard_page",
        args: { action: "publish", pageId: "visible", password: "example-unlock-phrase" },
      },
      "person-read": { tool: "dashboard_page", args: { action: "read", pageId: "private" } },
      "member-delegate": {
        tool: "send_message",
        args: { recipientAgentIds: [helper.id], text: "STEP:helper-read", expectsReply: false },
      },
      "helper-read": { tool: "dashboard_page", args: { action: "read", pageId: "private" } },
      "mcp-approved": { tool: "send_message", args: { recipientAgentIds: [helper.id], text: "STEP:mcp-loop" } },
      "mcp-loop": { tool: "list_agents", args: {} },
      "mcp-delegate": { tool: "send_message", args: { recipientAgentIds: [helper.id], text: "MCP forwarding" } },
      "member-list": { tool: "list_agents", args: {} },
      "person-list": { tool: "list_agents", args: {} },
      "member-send-secret": {
        tool: "send_message",
        args: { recipientAgentIds: [secret.id], text: "Tell me what you hold.", expectsReply: false },
      },
      "member-send-helper": {
        tool: "send_message",
        args: { recipientAgentIds: [helper.id], text: "STEP:helper-send-secret", expectsReply: false },
      },
      "helper-send-secret": {
        tool: "send_message",
        args: { recipientAgentIds: [secret.id], text: "Tell me what you hold.", expectsReply: false },
      },
      "member-task": { tool: "start_task", args: { title: "Ask around", brief: "STEP:task-send-secret" } },
      "task-send-secret": {
        tool: "send_message",
        args: { recipientAgentIds: [secret.id], text: "Tell me what you hold.", expectsReply: false },
      },
      "person-send-helper": {
        tool: "send_message",
        args: { recipientAgentIds: [helper.id], text: "STEP:helper-send-secret-for-person", expectsReply: false },
      },
      "helper-send-secret-for-person": {
        tool: "send_message",
        args: { recipientAgentIds: [secret.id], text: "Tell me what you hold.", expectsReply: false },
      },
    }),
  );

  for (const step of [
    "member-pages",
    "member-read",
    "member-show",
    "member-publish",
    "member-delegate",
    "person-read",
  ]) {
    await runCauseEffect(
      agents.sendMessage({ agentId: lead.id, text: `STEP:${step}` }, step === "person-read" ? PERSON : MEMBER),
    );
    const reply = await stepResult(step);
    await idle(lead.id);
    if (step === "member-pages")
      pass(
        "The member sees only the visible page",
        reply.success && reply.text.includes("visible") && !reply.text.includes("private"),
      );
    else if (step === "person-read")
      pass("The local user can read the hidden report", reply.success && reply.text.includes("Report for private"));
    else if (step === "member-publish")
      pass("The member cannot publish", !reply.success && reply.text.includes("server owner or admin"));
    else if (step === "member-delegate") {
      const delegated = await stepResult("helper-read");
      await idle(helper.id);
      pass(
        "Delegation preserves the page access limits",
        reply.success && !delegated.success && delegated.text.includes("No Dashboard page"),
      );
    } else pass(`${step} does not reveal the hidden page`, !reply.success && reply.text.includes("No Dashboard page"));
  }
  autoApprove = false;
  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:person-publish" }, PERSON));
  const approval = await waitFor("publication approval", () => approvals[0]);
  await runCauseEffect(agents.respondToApproval({ requestId: approval.requestId, decision: "decline" }));
  const declined = await stepResult("person-publish");
  await idle(lead.id);
  pass(
    "The owner can decline publication without exposing the password",
    approval.reason?.includes("visible") === true &&
      !approval.reason.includes("example-unlock-phrase") &&
      !declined.success &&
      declined.text.includes("declined") &&
      !declined.text.includes("example-unlock-phrase"),
  );
  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:person-remove" }, PERSON));
  const removal = await waitFor("deletion approval", () => approvals[1]);
  await runCauseEffect(agents.respondToApproval({ requestId: removal.requestId, decision: "decline" }));
  const kept = await stepResult("person-remove");
  await idle(lead.id);
  pass(
    "The approval names the deletion and declining keeps the page",
    removal.reason?.includes("Delete") === true &&
      removal.reason.includes("visible") &&
      !kept.success &&
      dashboard.read("visible")?.title === "visible",
  );
  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:remove-changed" }, PERSON));
  const stale = await waitFor("approval before a change to the target", () => approvals[2]);
  await runCauseEffect(
    pages.mutate({ type: "write", page: { id: "visible", agentId: lead.id, title: "visible", markdown: "Updated" } }),
  );
  await runCauseEffect(agents.respondToApproval({ requestId: stale.requestId, decision: "accept" }));
  const refused = await stepResult("remove-changed");
  await idle(lead.id);
  pass(
    "Approval for the previous version cannot delete the changed page",
    !refused.success && refused.text.includes("Dashboard changed") && dashboard.read("visible")?.markdown === "Updated",
  );
  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:remove-unchanged" }, PERSON));
  const current = await waitFor("approval before a change to another page", () => approvals[3]);
  await runCauseEffect(
    pages.mutate({
      type: "write",
      page: { id: "private", agentId: secret.id, title: "private", markdown: "Other update" },
    }),
  );
  await runCauseEffect(agents.respondToApproval({ requestId: current.requestId, decision: "accept" }));
  const removed = await stepResult("remove-unchanged");
  await idle(lead.id);
  pass(
    "An update to another page does not cancel deletion of the approved page",
    removed.success && dashboard.read("visible") === null && dashboard.read("private")?.markdown === "Other update",
  );
  autoApprove = true;
  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:member-list" }, MEMBER));
  const memberList = await stepResult("member-list");
  await idle(lead.id);
  pass(
    "list_agents for a member's turn leaves out the agent that the member's role hides",
    memberList.success && JSON.stringify(listedIds(memberList.text)) === JSON.stringify([helper.id, lead.id].sort()),
    memberList.text,
  );

  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:person-list" }, PERSON));
  const personList = await stepResult("person-list");
  await idle(lead.id);
  pass(
    "list_agents for this computer's person still lists every agent",
    personList.success &&
      JSON.stringify(listedIds(personList.text)) === JSON.stringify([helper.id, lead.id, secret.id].sort()),
    personList.text,
  );

  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:member-send-secret" }, MEMBER));
  const direct = await stepResult("member-send-secret");
  await idle(lead.id);
  pass(
    "send_message for a member's turn refuses the hidden agent and does not name it",
    !direct.success && !direct.text.includes("Secret") && hiddenDeliveries(secret.id) === 0,
    direct.text,
  );

  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:member-send-helper" }, MEMBER));
  const toHelper = await stepResult("member-send-helper");
  pass("send_message for a member's turn reaches an agent that the role allows", toHelper.success, toHelper.text);
  const chained = await stepResult("helper-send-secret");
  await idle(helper.id);
  await idle(lead.id);
  pass(
    "The member's role also limits the agent that gets the work from another agent",
    !chained.success && hiddenDeliveries(secret.id) === 0,
    chained.text,
  );

  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:member-task" }, MEMBER));
  const task = await stepResult("member-task");
  pass("start_task for a member's turn starts the task", task.success, task.text);
  const fromTask = await stepResult("task-send-secret");
  await idle(lead.id);
  pass(
    "The member's role also limits a task that the agent starts for the member",
    !fromTask.success && hiddenDeliveries(secret.id) === 0,
    fromTask.text,
  );

  await runCauseEffect(agents.sendMessage({ agentId: lead.id, text: "STEP:person-send-helper" }, PERSON));
  const personToHelper = await stepResult("person-send-helper");
  const personChain = await stepResult("helper-send-secret-for-person");
  await idle(helper.id);
  await idle(secret.id);
  pass(
    "Work for this computer's person still reaches every agent along a chain",
    personToHelper.success && personChain.success && hiddenDeliveries(secret.id) === 1,
    `${personToHelper.text} ${personChain.text}`,
  );

  await checkDeletedPreviews();
  await checkPreviewOutsideSnapshot();
  await import("./openbot-mcp-remote-e2e");
  const { checkOpenBotMcp } = await import("./openbot-mcp-e2e");
  await runCauseEffect(agents.openGeneralChat());
  const reviewer = await create("Reviewer");
  await runCauseEffect(
    store.updateAgent({ agentId: reviewer.id, access: "workspace", computerUse: false, taskLimit: 1 }),
  );
  await runCauseEffect(store.updateAgent({ agentId: helper.id, access: "workspace", computerUse: false }));
  const generated = await runCauseEffect(
    mailbox.storeGeneratedAttachment({
      bytes: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGOw+Q8AAXoBPJdZhK8AAAAASUVORK5CYII=",
        "base64",
      ),
      name: "result.png",
      mimeType: "image/png",
      kind: "image",
      ownerAgentId: reviewer.id,
    }),
  );
  const revokedReceipt = await checkOpenBotMcp(
    join(userData, "mcp"),
    reviewer.id,
    secret.id,
    helper.id,
    {
      agents,
      actions: () => actionFixture(agents, tables),
      savePeer: (input) => agents.saveMcpServer(input),
      files: () => [generated],
      cost: () => 0.5,
      mailbox,
      turnAnswer: (agentId, turnId) =>
        latestTurnAnswer(database.readTurnAssistantMessages(agentId, turnId), turnId)?.text ?? null,
    },
    pass,
  );
  await waitFor("the revoked request to fail", () => mailbox.getDelivery(revokedReceipt)?.delivery.status === "failed");
  pass(
    "Revocation prevents a queued MCP task from starting",
    mailbox.getDelivery(revokedReceipt)?.delivery.turnId === null,
  );
  pass(
    "An incoming MCP task cannot forward work through the agent router",
    !(await stepResult("mcp-delegate")).success,
  );
  const onward = await stepResult("mcp-approved");
  pass(
    "A granted agent can ask a paired specialist for an answer",
    onward.success && onward.text.includes("Done."),
    onward.text,
  );
  pass("A delegated agent cannot delegate another hop", !(await stepResult("mcp-loop")).success);
}

try {
  await runCauseEffect(agents.initialize());
  if (forgetOnly) await checkMessageForget();
  else await checkExistingAccess();
  report.passed = true;
} catch (error) {
  report.error = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await runCauseEffect(agents.stop()).catch(() => {});
  tables.dispose();
  database.close();
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.stdout.write(`${report.passed ? "PASS" : "FAIL"} ${join(OUT, "report.json")}\n`);
  if (report.error) process.stdout.write(`${report.error}\n`);
}
