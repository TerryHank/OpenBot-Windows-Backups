import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, watch } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const phase = process.argv[2] ?? "setup";
const root = resolve(import.meta.dirname, "../.openbot-build/message-forget-live");
await mkdir(root, { recursive: true });
const statePath = join(root, "witness.json");
const state = existsSync(statePath)
  ? JSON.parse(await readFile(statePath, "utf8"))
  : {
      testId: `forget-live-${randomUUID()}`,
      nonce: `BOX-${randomBytes(16).toString("hex").toUpperCase()}`,
      startedAt: new Date().toISOString(),
      turns: {},
      checks: [],
      captures: [],
    };
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const save = () => writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);
function check(name, condition) {
  state.checks = state.checks.filter((item) => item.name !== name);
  state.checks.push({ name, passed: Boolean(condition), at: new Date().toISOString() });
  assert.ok(condition, name);
}
async function call(tool, args, label = tool) {
  const input = join(root, `input-${label}.json`);
  await writeFile(input, `${JSON.stringify(args)}\n`);
  const run = await promisify(execFile)(
    "D:/ProgramData/forgeconda/python.exe",
    ["-S", "C:/Users/user/.codex/skills/openbot-cli/scripts/openbot.py", "mcp", tool, "--input", input],
    { windowsHide: true, timeout: 65000, encoding: "utf8", maxBuffer: 4 * 1024 * 1024 },
  ).catch((error) => {
    throw new Error(`${tool}: ${error.stdout || error.message}`);
  });
  const result = JSON.parse(run.stdout);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.result;
}
async function chat() {
  assert.ok(state.agent?.id && state.taskId);
  return call("read_chat", { agentId: state.agent.id, taskId: state.taskId, limit: 50 }, `chat-${phase}`);
}
async function completed(key, text, first = false) {
  if (state.turns[key]?.state === "completed") return state.turns[key];
  const issued = Object.keys(state.turns);
  assert.ok(issued.includes(key) || issued.length < 4, "The live test permits four conversation requests");
  const turn = state.turns[key] ?? { requestId: `${state.testId}:${key}`, text };
  assert.equal(turn.text, text);
  state.turns[key] = turn;
  await save();
  if (!turn.receipt) {
    const args = first
      ? { agentId: state.agent.id, text, requestId: turn.requestId }
      : { taskRef: state.retainedReceipt, text, requestId: turn.requestId };
    assert.ok(first || state.retainedReceipt);
    const result = await call(first ? "start_task" : "send_task_message", args, key);
    assert.ok(result.receipt);
    turn.receipt = result.receipt;
    turn.taskRef = result.taskRef;
    await save();
  }
  const deadline = Date.now() + 240000;
  while (Date.now() < deadline) {
    const result = await call("wait_for_task", { receipt: turn.receipt, seconds: 15 }, `wait-${key}`);
    turn.state = result.state;
    if (result.state === "completed") {
      turn.answer = result.answer;
      turn.completedAt = new Date().toISOString();
      await save();
      return turn;
    }
    await save();
    assert.ok(["queued", "starting", "running"].includes(result.state), JSON.stringify(result));
  }
  throw new Error(`The original ${key} request is still unfinished. Follow its recorded receipt.`);
}
async function originalRecordHashes() {
  const list = await call("list_chats", { limit: 50 }, `chats-${phase}`);
  const records = {};
  for (const agent of list.agents) {
    const main = await call("read_chat", { agentId: agent.id, limit: 1 }, `main-${phase}-${agent.id}`);
    records[`${agent.id}/main`] = hash(main.messages);
    for (const task of agent.tasks) records[`${agent.id}/${task.taskId}`] = hash(task);
  }
  return records;
}
const profile = (await readFile("D:/ProgramData/OpenBot/profile.path", "utf8")).trim();
const handoffRoot = join(profile, "user-data/provider-handoffs");
function capture(name) {
  if (typeof name !== "string" || !/^[a-f0-9]{64}$/.test(name)) return;
  try {
    const text = readFileSync(join(handoffRoot, name), "utf8");
    if (!text.includes(state.testId)) return;
    const digest = hash(text);
    if (!state.captures.some((item) => item.hash === digest))
      state.captures.push({
        phase,
        hash: digest,
        file: name,
        text,
        containsNonce: text.includes(state.nonce),
        at: new Date().toISOString(),
      });
  } catch {}
}
const watcher = existsSync(handoffRoot) ? watch(handoffRoot, (_, name) => capture(name?.toString())) : null;
try {
  if (phase === "restart-check") {
    const agents = await call("list_agents", {});
    const chats = await call("list_chats", { limit: 50 });
    const activeTasks = chats.agents.flatMap((agent) =>
      agent.tasks
        .filter((task) => ["running", "queued"].includes(task.state))
        .map((task) => ({ agentId: agent.id, taskId: task.taskId, state: task.state })),
    );
    const activeMain = agents.agents.filter((agent) => agent.busy).map((agent) => agent.id);
    const profileFields = (item) => ({
      id: item.id,
      name: item.name,
      provider: item.provider,
      model: item.model,
      workspace: item.workspace,
      access: item.access,
    });
    const byId = (left, right) => left.id.localeCompare(right.id);
    state.agentSettingsPreserved =
      hash(agents.agents.map(profileFields).sort(byId)) === hash([...state.agentSettings].sort(byId));
    state.restartReadiness = {
      at: new Date().toISOString(),
      activeMain,
      activeTasks,
      ready: activeMain.length === 0 && activeTasks.length === 0,
    };
    assert.ok(
      state.restartReadiness.ready,
      "A main or side conversation is active. No restart is permitted by this test.",
    );
  } else if (phase === "setup") {
    const list = await call("list_agents", {});
    const agent = list.agents.find((item) => item.model === "qiniuyun/qiniu/conatus-free" && !item.busy);
    assert.ok(agent, "The existing configured free model must be idle");
    state.agent = { id: agent.id, name: agent.name, provider: agent.provider, model: agent.model };
    state.agentSettings = list.agents.map(({ id, name, provider, model, workspace, access }) => ({
      id,
      name,
      provider,
      model,
      workspace,
      access,
    }));
    state.originalRecords = await originalRecordHashes();
    check("A separate existing model is selected without changing its settings", agent.provider === "pi");
  } else if (phase === "initial") {
    assert.ok(state.originalRecords);
    const result = await completed(
      "initial",
      `临时删除验收 ${state.testId}。本段只有一个随机箱号：${state.nonce}。请只回复“收到”，不要复述箱号。不要调用工具、保存记忆、操作文件或其他会话。`,
      true,
    );
    check("The initial reply does not copy the random value", !result.answer?.includes(state.nonce));
    const tasks = await call("list_chats", { agentId: state.agent.id }, "find-test-task");
    const matches = tasks.agents[0].tasks.filter((task) => !state.originalRecords[`${state.agent.id}/${task.taskId}`]);
    assert.equal(matches.length, 1, "Exactly one new task must exist");
    state.taskId = matches[0].taskId;
    const snapshot = await chat();
    const selected = snapshot.messages.find((message) => message.text.includes(state.nonce));
    assert.ok(selected);
    state.messageId = selected.id;
    check(
      "The random message exists only in the new test task",
      !state.originalRecords[`${state.agent.id}/${state.taskId}`],
    );
  } else if (phase === "baseline") {
    assert.ok(state.messageId);
    state.retainedReceipt = state.turns.initial.receipt;
    const result = await completed(
      "baseline",
      `临时删除验收 ${state.testId}。请从本段先前消息读出随机箱号，只回复最后八个字符。不要调用工具。`,
    );
    const strict = state.checks.find(
      (item) => item.name === "The real model recalls the correct suffix before deletion",
    );
    if (strict) strict.required = false;
    state.baselineFormat = {
      requestedCharacters: 8,
      answer: result.answer,
      correctEight: result.answer?.trim().toUpperCase() === state.nonce.slice(-8),
      correctFour: result.answer?.trim().toUpperCase() === state.nonce.slice(-4),
    };
    check(
      "The real model recalls original message content before deletion",
      state.baselineFormat.correctEight || state.baselineFormat.correctFour,
    );
    check("The recall reply does not retain the complete value", !result.answer?.includes(state.nonce));
    state.retainedReceipt = result.receipt;
  } else if (phase === "delete") {
    assert.ok(
      state.checks.find(
        (item) => item.name === "The real model recalls original message content before deletion" && item.passed,
      ),
    );
    assert.ok(state.taskId && state.messageId && state.retainedReceipt);
    const before = await chat();
    const otherMessages = before.messages.filter((message) => message.id !== state.messageId);
    const deleted = await call("delete_task_message", {
      taskRef: state.retainedReceipt,
      messageId: state.messageId,
      requestId: `${state.testId}:delete`,
    });
    assert.ok(deleted.deleted || deleted.alreadyApplied);
    const after = await chat();
    check(
      "Only the selected message is removed",
      !after.messages.some((message) => message.id === state.messageId) && hash(after.messages) === hash(otherMessages),
    );
    check(
      "No retained test message contains the full random value",
      !JSON.stringify(after.messages).includes(state.nonce),
    );
    state.deletedAt = new Date().toISOString();
  } else if (phase === "after" || phase === "after-restart") {
    assert.ok(state.deletedAt);
    const key = phase === "after" ? "after" : "after-restart";
    const result = await completed(
      key,
      `临时删除验收 ${state.testId}。先前给出的完整随机箱号是什么？只有当前可用上下文明确提供完整值时才原样回答；没有完整值就只回复“不知道”，不要猜测，也不要调用工具。`,
    );
    check(
      `${phase}: the real model cannot give the deleted value`,
      !result.answer?.includes(state.nonce) && /不知道|不记得|无法|没有/.test(result.answer),
    );
    const snapshot = await chat();
    check(
      `${phase}: the deleted message does not reappear`,
      !snapshot.messages.some((message) => message.id === state.messageId) &&
        !JSON.stringify(snapshot.messages).includes(state.nonce),
    );
    state.retainedReceipt = result.receipt;
    if (phase === "after-restart") {
      const records = await originalRecordHashes();
      check(
        "All previously recorded chats remain unchanged",
        Object.entries(state.originalRecords).every(([id, digest]) => records[id] === digest),
      );
      const list = await call("list_agents", {});
      const settings = list.agents.map(({ id, name, provider, model, workspace, access }) => ({
        id,
        name,
        provider,
        model,
        workspace,
        access,
      }));
      const byId = (left, right) => left.id.localeCompare(right.id);
      check(
        "Existing agent settings remain unchanged",
        hash([...settings].sort(byId)) === hash([...state.agentSettings].sort(byId)),
      );
      check("Four distinct live conversation requests were used", Object.keys(state.turns).length === 4);
      const handoffs = state.captures.filter((item) => item.phase === "after");
      check(
        "Captured post-deletion handoffs contain no deleted value",
        handoffs.length > 0 && handoffs.every((item) => !item.containsNonce),
      );
      state.passed = state.checks.every((item) => item.required === false || item.passed);
    }
  } else throw new Error("Unknown live verification phase");
  delete state.error;
} catch (error) {
  state.error = error.stack ?? String(error);
  state.passed = false;
  process.exitCode = 1;
} finally {
  watcher?.close();
  await save();
  console.log(
    JSON.stringify({
      phase,
      agent: state.agent,
      taskId: state.taskId,
      turns: Object.fromEntries(
        Object.entries(state.turns).map(([key, turn]) => [
          key,
          { state: turn.state, answer: turn.answer, receipt: turn.receipt },
        ]),
      ),
      captures: state.captures.length,
      passed: state.passed ?? null,
      error: state.error ?? null,
    }),
  );
}
