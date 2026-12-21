import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LOCAL_GENERAL_CHAT_ID } from "@openbot/contracts/team-protocol/general-chat-v1";
import { Effect } from "effect";
import { AutomationServer } from "../src/main/automation-server.ts";
import { McpAccess } from "../src/main/openbot-mcp-access.ts";
import { OpenBotMcpTools } from "../src/main/openbot-mcp-tools.ts";

const out = resolve(import.meta.dirname, "../.openbot-build/general-dispatch");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, "test-"));
const id = LOCAL_GENERAL_CHAT_ID;
const agent = { id, name: "总对话", threadId: "main-thread", allowAutomation: false, access: "full" };
const other = { id: "ordinary", name: id, threadId: "ordinary-thread", allowAutomation: true, access: "full" };
const listAgents = () => [agent, other];
const rows = new Map();
const deliveries = new Map();
const sendMessage = (input, sender, timezone, chrome, privileged) =>
  Effect.sync(() => {
    if (sender) {
      assert.equal(privileged, false);
      assert.equal(chrome, false);
      assert.equal(timezone, undefined);
    }
    assert.equal(input.taskId, undefined);
    const key = input.clientMessageId;
    if (rows.has(key)) return rows.get(key);
    const messageId = randomUUID();
    const delivery = {
      id: randomUUID(),
      recipientAgentId: input.agentId,
      turnId: randomUUID(),
      messageId,
      status: "completed",
      createdAt: new Date().toISOString(),
    };
    deliveries.set(delivery.id, { delivery, sender });
    const receipt = { deliveries: [delivery], messageId };
    rows.set(key, receipt);
    return receipt;
  });
const turnAnswer = () => "local-ok";
const automation = new AutomationServer({
  root: join(root, "automation"),
  listAgents,
  agentDefaults: () => ({ allowAutomation: false, automationRunsPerHour: 25 }),
  listRoutines: () => [],
  sendMessage,
  turnAnswer,
  delivery: (key) => deliveries.get(key)?.delivery ?? null,
});
const agents = { listAgents, sendMessage };
const mailbox = {
  getDelivery: (key) => deliveries.get(key),
  taskIdForDelivery: () => null,
  senderMember: (mid) => [...deliveries.values()].find((r) => r.delivery.messageId === mid)?.sender,
  deliveriesForMember: () => [],
};
const access = new McpAccess(join(root, "mcp"), { agents, actions: () => ({ agents }), mailbox, turnAnswer });
const tools = new OpenBotMcpTools(access);
const clients = [];
async function connect(overrides = {}) {
  const grant = {
    name: "codex-workspaces",
    agentIds: [],
    actions: ["chats", "tasks"],
    resourceIds: [],
    localWorkspaces: true,
    runsPerHour: 10,
    expiresAt: null,
    ...overrides,
  };
  const server = tools.server(grant, `mcp:${grant.name}`, () => Effect.succeed(true));
  const [left, right] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "fixture", version: "1" });
  await server.connect(right);
  await client.connect(left);
  clients.push(client);
  return (name, args) => client.callTool({ name, arguments: args });
}
const run = promisify(execFile);
const cli = resolve(import.meta.dirname, "../resources/cli/openbot-cli.mjs");
async function invoke(cmd, args, code = 0) {
  const r = await run(cmd, args, {
    env: { ...process.env, OPENBOT_AUTOMATION_DIR: join(root, "automation"), OPENBOT_CLI_PATH: cli },
    windowsHide: true,
  }).catch((error) => error);
  assert.equal(r.code ?? 0, code, r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}
const command = (args, code) => invoke(process.execPath, [cli, ...args, "--json"], code);
const verify = async () => {
  await Effect.runPromise(automation.sync());
  const send = await connect();
  const input = { text: "local", requestId: "dispatch-main" };
  const chat = "send_chat_message";
  const denied = (r) => assert.equal(r.isError, true);
  await command(["run", "for general"], 5);
  denied(await send(chat, input));
  assert.equal(rows.size, 0);
  agent.allowAutomation = true;
  const check = await command(["general"]);
  assert.equal(check.agent.id, id);
  const receipt = await command(["run", "local", "--id", "once", "--wait"]);
  assert.equal(receipt.agent.id, id);
  assert.equal(receipt.answer, "local-ok");
  assert.equal((await command(["status", receipt.deliveryId])).agent.id, id);
  assert.equal((await command(["run", "ordinary", "local"])).agent.id, other.id);
  const answer = (await send(chat, input)).structuredContent;
  assert.equal(answer?.agentId, id);
  assert.ok(answer.receipt);
  const again = await send(chat, { ...input, agentId: id });
  assert.equal(again.structuredContent?.receipt, answer.receipt);
  assert.equal(rows.size, 3);
  denied(await send(chat, { ...input, text: "modified" }));
  assert.equal((await send("get_task_result", { receipt: answer.receipt })).structuredContent?.answer, "local-ok");
  denied(await send("get_task_result", { receipt: receipt.deliveryId }));
  denied(await send("start_task", { ...input, agentId: id }));
  denied(await send(chat, { ...input, agentId: `${id}-${"0".repeat(32)}` }));
  const posted = await send(chat, { ...input, requestId: "explicit", agentId: other.id });
  assert.equal(posted.structuredContent?.deliveries[0].recipientAgentId, other.id);
  for (const overrides of [
    { name: "other" },
    { localWorkspaces: false, remote: true },
    { localWorkspaces: false, peerHostId: "test" },
    { runsPerHour: 0 },
  ]) {
    const untrusted = await connect(overrides);
    denied(await untrusted(chat, { ...input, agentId: id, requestId: randomUUID() }));
  }
  assert.equal(rows.size, 4);
  const script = process.env.GENERAL_SKILL_TEST;
  if (script) {
    const task = join(root, "task.txt");
    await writeFile(task, "Local test");
    const call = (args) => invoke("python", [script, "--state-dir", join(root, "jobs"), ...args]);
    const add = ["submit", "--workspace", root, "--task-file", task, "--job-id", "one"];
    const first = await call(add);
    assert.equal(first.agent.id, id);
    assert.equal((await call(add)).deliveryId, first.deliveryId);
    assert.equal((await call(["status", "--job-id", "one"])).answer, "local-ok");
    assert.equal((await call([...add.slice(0, -1), "two", "--agent", "ordinary"])).agent.id, other.id);
    assert.equal(rows.size, 6);
  }
  agent.allowAutomation = false;
  denied(await send(chat, { ...input, agentId: id, requestId: "after-revoke" }));
  denied(await send("get_task_result", { receipt: answer.receipt }));
  await command(["general"], 5);
  const explicit = await connect({ resourceIds: [id] });
  const localChat = await explicit(chat, { text: "grant test", requestId: "owner-linked" });
  assert.equal(localChat.structuredContent?.agentId, id);
  assert.equal(
    (await explicit("get_task_result", { receipt: localChat.structuredContent.receipt })).structuredContent?.answer,
    "local-ok",
  );
  const remote = await connect({ resourceIds: [id], localWorkspaces: false, remote: true });
  denied(await remote(chat, { ...input, agentId: id }));
  denied(await send(chat, { ...input, requestId: "after-explicit-revocation" }));
  await writeFile(
    join(out, "routing.json"),
    JSON.stringify(
      {
        target: id,
        defaultCli: true,
        skill: !!script,
        defaultMcp: true,
        permissionRequired: true,
        scopedGeneralChat: true,
        explicitRecipient: true,
        duplicateSuppressed: true,
        remoteDenied: true,
        receiptChecked: true,
        revocation: true,
        modelCalls: 0,
      },
      null,
      2,
    ),
  );
};
try {
  await verify();
} finally {
  for (const client of clients) await client.close();
  await Effect.runPromise(automation.stop());
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
