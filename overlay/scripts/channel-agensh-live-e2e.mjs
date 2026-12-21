import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { redactText } from "@openbot/logging";
import { boardFile } from "../src/backend/agensh/board.ts";
import { blueprint } from "../src/renderer/src/features/organization/organization-graph.ts";
import { connectChannelE2e } from "./channel-e2e-support.ts";

const folder = resolve(import.meta.dirname, "../.openbot-build/organization/beta2");
const run = process.argv.find((arg) => arg.startsWith("--run="))?.slice(6);
assert.ok(run && /^[a-z0-9-]+$/.test(run));
await mkdir(folder, { recursive: true });
const file = join(folder, `${run}.json`);
const record = JSON.parse(
  await readFile(file, "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return JSON.stringify({
      channelId: randomUUID(),
      createId: randomUUID(),
      sendId: randomUUID(),
      transitions: [],
      answers: [],
      overlap: false,
    });
  }),
);
const ids = ["research", "builder", "launch"];
const graph = {
  layout: "custom",
  nodes: ids.map((id) => ({
    id,
    agentId: id,
    x: id === "research" ? 350 : id === "builder" ? 650 : 500,
    y: id === "launch" ? 414 : 230,
  })),
  edges: [
    { from: ids[0], to: ids[2], kind: "flow" },
    { from: ids[1], to: ids[2], kind: "flow" },
    { from: ids[0], to: ids[1], kind: "peer" },
  ],
};
const plan = blueprint(graph);
const save = () => writeFile(file, JSON.stringify(record, null, 2));
const session = await connectChannelE2e("channel-agensh-beta2");
try {
  const { page, instance } = session;
  assert.equal(instance.instanceId, "16431");
  assert.equal(instance.profile, "OpenBot Dev 16431");
  const { channelId } = record;
  const send = (input) => page.evaluate((input) => window.openbot.agent.channelCommand(input), input);
  const agents = await page.evaluate(
    async (ids) =>
      (await window.openbot.agent.listAgents())
        .filter((agent) => ids.includes(agent.id))
        .map(({ id, provider, model }) => ({ id, provider, model })),
    ids,
  );
  assert.equal(agents.length, 3);
  if (!record.attempted)
    assert.ok(agents.every((item) => item.provider === "opencode" && item.model === "opencode/big-pickle"));
  record.agents ??= agents;
  record.plan = plan;
  const exists = await page.evaluate(
    async (channelId) => (await window.openbot.agent.listChannels()).some((item) => item.id === channelId),
    channelId,
  );
  if (!exists) {
    assert.ok(process.argv.includes("--send") && !record.attempted);
    await save();
    await send({
      type: "save",
      channelId,
      operationId: record.createId,
      draft: {
        name: `蓝图协作验收 · ${run}`,
        title: "",
        instructions: "",
        members: ids.map((agentId) => ({ agentId })),
        leadAgentId: null,
        isolated: true,
      },
    });
  }
  const read = () => page.evaluate((channelId) => window.openbot.agent.readChannel({ channelId }), channelId);
  const prior = await read();
  if (process.argv.includes("--send") || process.argv.includes("--show-graph")) {
    await page.evaluate(
      async ({ graph, channelId }) => {
        const auth = await window.openbot.auth.getState();
        if (auth.status !== "signed_in") throw Error("Test profile is not ready");
        const key = `openbot-organization-v2:${JSON.stringify([auth.user.id, "local", channelId])}`;
        if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(graph));
      },
      { graph, channelId },
    );
  }
  assert.deepEqual(prior.channel.members.map((m) => m.agentId).sort(), [...ids].sort());
  if (!record.attempted) {
    assert.ok(process.argv.includes("--send") && prior.messages.length === 0);
    record.attempted = new Date().toISOString();
    await save();
    await send({
      type: "send",
      channelId,
      operationId: record.sendId,
      blueprint: plan,
      text: "蓝图联调。只用频道和共享看板，不操作文件、网络或其他工具，不再派工。两位没有前置输入的同伴请各自从 A 和 B 中自主选一项，用 channel_board_write 的 CLAIM 认领，label 填 A 或 B，冲突就换另一项。A 算 17×23，B 算 19×31。各自临时自创一个不同的四位大写字母回执码，写入 FACT，频道结果只报所选项、算式、答案和回执码。收到两份输入的同伴只做复核，认领 CHECK，核对两项后写 FACT，在频道报两项之和及两个原始回执码。缺结果要明确说缺失，禁止编造。每位只发一条简短结果。",
      recipientAgentId: null,
      replyToMessageId: null,
      attachmentDraftIds: [],
    });
  }
  if (process.argv.includes("--resume")) {
    assert.ok(record.attempted && prior.tasks.length === 3 && !record.resumed);
    assert.deepEqual(prior.tasks.map((t) => t.id).sort(), record.transitions[0].states.map((t) => t.id).sort());
    assert.ok(prior.tasks.every((t) => t.requestMessageId === prior.tasks[0].requestMessageId));
    assert.equal(prior.tasks.find((t) => t.ownerAgentId === "launch")?.state, "queued");
    const failed = prior.tasks.filter((t) => t.state === "failed" && ids.slice(0, 2).includes(t.ownerAgentId));
    assert.equal(failed.length, 2);
    record.resumed = {
      at: new Date().toISOString(),
      agents,
      requestMessageId: prior.tasks[0].requestMessageId,
      operations: failed.map((task) => ({ taskId: task.id, operationId: randomUUID() })),
    };
    record.overlap = false;
    await save();
    for (const operation of record.resumed.operations)
      await send({ type: "resume", ...operation, channelId, recipientAgentId: null });
  }
  const deadline = Date.now() + 240000;
  for (;;) {
    const snapshot = await read();
    record.requestMessageId ??= snapshot.tasks[0]?.requestMessageId;
    const now = new Date().toISOString();
    const states = snapshot.tasks.map(({ ownerAgentId, state, id, error, dependencies, assignmentCount }) => ({
      agent: ownerAgentId,
      state,
      id,
      error: error ? redactText(error).slice(0, 220) : null,
      dependencies,
      assignmentCount,
    }));
    const live = states.filter((task) => task.state === "running");
    if (live.some((t) => t.agent === ids[0]) && live.some((t) => t.agent === ids[1])) record.overlap = true;
    const answers = snapshot.messages
      .filter(
        (m) =>
          m.author.kind === "agent" &&
          !m.superseded &&
          m.message.author === "assistant" &&
          m.message.itemType !== "commentary" &&
          m.message.status === "completed" &&
          m.message.text &&
          states.some((t) => t.id === m.taskId && t.agent === m.author.id),
      )
      .map((m) => ({
        agent: m.author.id,
        id: m.id,
        task: m.taskId,
        at: m.message.createdAt,
        text: redactText(m.message.text).slice(0, 480),
      }));
    if (
      JSON.stringify(record.transitions.at(-1)?.states) !== JSON.stringify(states) ||
      JSON.stringify(record.answers) !== JSON.stringify(answers)
    ) {
      record.transitions.push({ now, states });
      record.answers = answers;
      await save();
      console.log(
        now,
        states.map((s) => [s.agent, s.state, s.assignmentCount]),
        answers.length,
      );
    }
    if (states.length && states.every((t) => ["completed", "cancelled", "failed", "paused"].includes(t.state))) break;
    if (!live.length && states.some((t) => ["cancelled", "failed", "paused"].includes(t.state))) break;
    if (Date.now() > deadline) break;
    await new Promise((done) => setTimeout(done, 550));
  }
  const outputs = ids.map((id) =>
    record.answers
      .filter((item) => item.agent === id)
      .map((item) => item.text)
      .join(" "),
  );
  const [x, y, z] = outputs;
  const codes = (text) => text.match(/\b[A-Z]{4}\b/g)?.filter((code) => !["FACT", "TASK", "CODE"].includes(code)) ?? [];
  const facts = [];
  const received = record.transitions.filter((item) => !record.resumed || item.now >= record.resumed.at);
  const joined = received.find((step) =>
    step.states.some((t) => t.agent === "launch" && ["running", "completed"].includes(t.state)),
  );
  const upstreamReady = joined?.states.filter((t) => t.agent !== "launch" && t.state === "completed").length === 2;
  const request = prior.tasks[0]?.requestMessageId ?? record.resumed?.requestMessageId ?? record.requestMessageId;
  const start = Date.parse(record.resumed?.at ?? record.attempted) / 1000;
  const boardPath = request ? boardFile(resolve(folder, "../test-profile/home"), channelId, request) : null;
  if (boardPath) {
    const ledger = new DatabaseSync(boardPath, { readOnly: true });
    try {
      record.events = ledger
        .prepare(
          "SELECT id, author, kind, CASE WHEN lower(label) IN ('a','b','check') THEN lower(label) END AS part,stamp FROM notes WHERE stamp>=? ORDER BY id",
        )
        .all(start);
      for (const row of ledger
        .prepare("SELECT id,author,content FROM notes WHERE kind='FACT' AND stamp>=? ORDER BY id")
        .all(start)) {
        facts.push({
          id: row.id,
          agent: row.author,
          codes: codes(row.content),
          values: row.content.match(/\b(?:391|589|980)\b/g) ?? [],
        });
      }
    } finally {
      ledger.close();
    }
  }
  const claimed = (id) => (record.events ?? []).filter((e) => e.kind === "CLAIM" && e.author === id).map((e) => e.part);
  const receipts = ids.slice(0, 2).map((id, index) => {
    const claims = [...new Set(claimed(id).filter((part) => part === "a" || part === "b"))];
    if (claims.length !== 1) return null;
    const part = claims[0];
    const value = part === "a" ? "391" : "589";
    const fact = facts.find((item) => item.agent === id && item.values.includes(value) && item.codes.length === 1);
    if (!fact || !codes(outputs[index]).includes(fact.codes[0])) return null;
    return { agent: id, part, value, code: fact.codes[0], factId: fact.id };
  });
  record.receipts = receipts;
  const [left, right] = receipts;
  const distinct = Boolean(left && right && left.part !== right.part);
  record.results = {
    overlap: record.overlap,
    claims: distinct && claimed(ids[2]).includes("check"),
    postedFacts: ids.every((id) => (record.events ?? []).some((e) => e.author === id && e.kind === "FACT")),
    parts: (/\b391\b/.test(x) && /\b589\b/.test(y)) || (/\b391\b/.test(y) && /\b589\b/.test(x)),
    sum: /\b980\b/.test(z),
    upstreamReady,
    copiedBoth: Boolean(
      distinct && left.code !== right.code && codes(z).includes(left.code) && codes(z).includes(right.code),
    ),
    complete: received.at(-1)?.states.length === 3 && received.at(-1).states.every((t) => t.state === "completed"),
  };
  await save();
  console.log(record.results);
  if (!Object.values(record.results).every(Boolean)) process.exitCode = 1;
} finally {
  await session.close();
}
