import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { blueprint } from "../src/renderer/src/features/organization/organization-graph.ts";
import { connectChannelE2e } from "./channel-e2e-support.ts";

const output = resolve(".openbot-build/organization/beta7");
await mkdir(output, { recursive: true });
const session = await connectChannelE2e("blueprint-loopback");
const { page, instance } = session;
assert.equal(instance.instanceId, "16431");
assert.equal(instance.profile, "OpenBot Dev 16431");
const ids = ["research", "builder", "launch"];
const channelId = randomUUID();
const provider = "channel-bench";
const model = "Xing4.1-Preview";
const requests = [];
let notifyPair, paired;
let pendingPair;
let codeA, codeB;
const record = { channelId, requests, states: [], restored: false, complete: false, rounds: [] };
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const body = JSON.parse(Buffer.concat(chunks));
  const context = (body.input ?? body.messages)
    .flatMap((m) => (typeof m.content === "string" ? [m.content] : (m.content ?? []).map((item) => item.text ?? "")))
    .join("\n");
  const id = ids.find((id) => context.includes(`"agentId":"${id}","task":`));
  const tools = body.tools?.map((t) => t.function?.name ?? t.name) ?? [];
  const direct = tools.find((name) => name.endsWith("__channel_result"));
  const call = tools.find((name) => name.endsWith("__tool_call"));
  const name = direct ?? call;
  const hasA = context.includes(codeA),
    hasB = context.includes(codeB);
  const repeat = requests.some((item) => item.id === id);
  requests.push({
    id,
    hasA,
    hasB,
    repeat,
    direct: !!direct,
    call: !!call,
    route: req.url,
    effort: body.reasoning?.effort,
    at: Date.now(),
  });
  if (id === "builder" || id === "research") {
    if (requests.some((r) => r.id === "builder") && requests.some((r) => r.id === "research")) notifyPair(true);
    const timer = setTimeout(() => notifyPair(false), 15000);
    paired = await pendingPair;
    clearTimeout(timer);
  }
  const emit = (delta, finish_reason = null) =>
    res.write(
      `data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
    );
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const input =
    id === "research"
      ? { part: "B", text: `B 589 ${codeB}` }
      : id === "builder"
        ? { part: "A", text: `A 391 ${codeA}` }
        : { part: "CHECK", text: hasA && hasB ? `980 ${codeA} ${codeB}` : "Incomplete" };
  if (req.url === "/v1/responses") {
    let sequence = 0;
    const send = (type, data) =>
      res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...data })}\n\n`);
    const response = {
      id: `resp_${randomUUID()}`,
      object: "response",
      model: body.model,
      status: "in_progress",
      created_at: Math.floor(Date.now() / 1000),
      output: [],
    };
    send("response.created", { response });
    const item = {
      id: `fc_${randomUUID()}`,
      type: "function_call",
      call_id: `call_${randomUUID()}`,
      name,
      arguments: "",
      status: "in_progress",
    };
    if (!repeat && id && name) {
      send("response.output_item.added", { output_index: 0, item });
      const inner = { [id === "research" ? "tool" : "name"]: "openbot.channel_result", arguments: input };
      const wrapped = id === "launch" ? inner : { arguments: inner };
      item.arguments = JSON.stringify(direct ? input : wrapped);
      send("response.function_call_arguments.delta", { item_id: item.id, output_index: 0, delta: item.arguments });
      send("response.function_call_arguments.done", { item_id: item.id, output_index: 0, arguments: item.arguments });
      item.status = "completed";
      send("response.output_item.done", { output_index: 0, item });
      response.output.push(item);
    }
    send("response.completed", {
      response: {
        ...response,
        status: "completed",
        usage: {
          input_tokens: 420,
          output_tokens: 45,
          total_tokens: 465,
          output_tokens_details: { reasoning_tokens: 0 },
        },
      },
    });
    res.end();
    return;
  }
  emit({ role: "assistant" });
  if (id && name && !repeat) {
    emit({
      tool_calls: [
        {
          index: 0,
          id: `call_${id}_${randomUUID()}`,
          type: "function",
          function: {
            name,
            arguments: JSON.stringify(direct ? input : { name: "openbot.channel_result", arguments: input }),
          },
        },
      ],
    });
    emit({}, "tool_calls");
  } else {
    emit({ content: "Loopback ended." });
    emit({}, "stop");
  }
  res.end("data: [DONE]\n\n");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const command = (input) => page.evaluate((input) => window.openbot.agent.channelCommand(input), input);
const update = async (input) => {
  const deadline = Date.now() + 45000;
  for (;;) {
    try {
      await page.evaluate(async (input) => {
        await window.openbot.agent.updateAgent(input);
      }, input);
      return;
    } catch (error) {
      if (
        Date.now() > deadline ||
        !/(?:Pi|OpenCode) (?:listed no models|is not connected|is still starting)/.test(error.message)
      )
        throw error;
      if (
        (await profiles()).some(
          (a) => a.agentId === input.agentId && a.model === input.model && a.provider === input.provider,
        )
      )
        return;
      await new Promise((done) => setTimeout(done, 1200));
      await ready(input.model);
    }
  }
};
const profiles = () =>
  page.evaluate(
    async (ids) =>
      (await window.openbot.agent.listAgents())
        .filter((a) => ids.includes(a.id))
        .map(({ id, provider, model, reasoningEffort, pendingRuntime }) => ({
          agentId: id,
          provider,
          model,
          reasoningEffort,
          pending: Boolean(pendingRuntime),
        }))
        .sort((a, b) => a.agentId.localeCompare(b.agentId)),
    ids,
  );
let saved = false,
  created = false;
const originals = await profiles();
const ready = async (model) =>
  page.waitForFunction(
    async (model) => {
      const api = window.openbot.agent;
      const provider = model.startsWith("opencode/") ? "opencode" : "pi";
      const state = (await api.getStatus()).providers?.find((p) => p.id === provider);
      return (
        state?.state === "available" &&
        state.connectionState !== "connecting" &&
        (await api.listModels()).some((entry) => entry.id === model)
      );
    },
    model,
    { polling: 500, timeout: 60000 },
  );
try {
  assert.ok(
    originals.length === 3 &&
      originals.every((a) => !a.pending && a.model === "opencode/big-pickle" && a.provider === "opencode"),
  );
  await ready("opencode/big-pickle");
  assert.ok(
    await page.evaluate(
      async (ids) =>
        (await Promise.all(ids.map((id) => window.openbot.agent.listQueue(id)))).every((q) =>
          q.deliveries.every((d) => !["running", "starting", "queued"].includes(d.status)),
        ),
      ids,
    ),
  );
  const url = `http://127.0.0.1:${server.address().port}/v1`;
  await page.evaluate(
    async ({ provider, url, model }) => {
      const endpoints = window.openbot.customProviders;
      const old = (await endpoints.list()).find((e) => e.id === provider);
      if (old) {
        if (old.name !== "Local fixture" || !old.baseUrl.startsWith("http://127.0.0.1:") || old.hasApiKey)
          throw Error("Existing provider");
        await endpoints.update({
          id: provider,
          name: old.name,
          baseUrl: url,
          headers: [],
          harness: "pi",
          models: [{ id: model, name: model }],
        });
        return;
      }
      await endpoints.save({
        id: provider,
        name: "Local fixture",
        baseUrl: url,
        apiKey: "local-test-only",
        headers: [],
        harness: "pi",
        models: [{ id: model, name: model }],
      });
    },
    { provider, url, model },
  );
  saved = true;
  const target = `${provider}/${model}`;
  await ready(target);
  for (const agentId of ids) await update({ agentId, provider: "pi", model: target });
  assert.ok((await profiles()).every((a) => a.model === target && !a.pending));
  await command({
    type: "save",
    operationId: randomUUID(),
    channelId,
    draft: {
      name: "蓝图 7 · 本机模拟验收",
      title: "",
      instructions: "",
      members: ids.map((agentId) => ({ agentId })),
      leadAgentId: null,
      isolated: true,
    },
  });
  created = true;
  const plan = blueprint({
    nodes: ids.map((id) => ({ id, agentId: id, x: 0, y: 0 })),
    edges: [
      { kind: "flow", from: "builder", to: "launch" },
      { kind: "flow", from: "research", to: "launch" },
    ],
  });
  const previous = new Set();
  const original = JSON.parse(await readFile(join(output, "../beta2/beta2.json"), "utf8"));
  assert.equal(original.channelId, "cddd7d6f-3fa7-46ae-b736-88e0478a702c");
  const prompt = await page.evaluate(
    async ({ channelId, messageId }) => {
      const channel = await window.openbot.agent.readChannel({ channelId });
      return channel.messages.find((m) => m.id === messageId && m.author.kind === "member")?.message.text;
    },
    { channelId: original.channelId, messageId: original.requestMessageId },
  );
  assert.ok(prompt);
  for (let i = 0; i < (process.argv.includes("--warm") ? 11 : 1); i++) {
    codeA = randomUUID().slice(0, 8);
    codeB = randomUUID().slice(0, 8);
    pendingPair = new Promise((done) => {
      notifyPair = done;
    });
    requests.length = 0;
    record.states = [];
    record.complete = false;
    record.start = Date.now();
    await command({
      type: "send",
      operationId: randomUUID(),
      channelId,
      text: prompt,
      blueprint: plan,
      recipientAgentId: null,
      replyToMessageId: null,
      attachmentDraftIds: [],
    });
    for (;;) {
      const view = await page.evaluate((channelId) => window.openbot.agent.readChannel({ channelId }), channelId);
      const tasks = view.tasks.filter((t) => !previous.has(t.id));
      const state = Object.fromEntries(tasks.map((t) => [t.ownerAgentId, t.state]));
      if (JSON.stringify(state) !== JSON.stringify(record.states.at(-1)?.state)) {
        record.states.push({ ms: Date.now() - record.start, state });
        console.log(state);
      }
      if (tasks.length === 3 && tasks.every((t) => t.state === "completed")) {
        record.elapsedMs = Date.now() - record.start;
        record.results = view.messages
          .filter((m) => m.id.startsWith("channel-result-") && tasks.some((t) => t.id === m.taskId))
          .map((m) => [m.author.id, m.message.text]);
        record.complete = true;
        for (const task of tasks) previous.add(task.id);
        break;
      }
      if (
        Date.now() - record.start > 90000 ||
        view.tasks.some((t) => ["failed", "paused", "cancelled"].includes(t.state))
      )
        throw Error("Local fixture did not finish");
      await new Promise((done) => setTimeout(done, 150));
    }
    assert.equal(requests.length, 3);
    assert.equal(paired, true, "Both input requests must overlap");
    assert.ok(
      requests.every((r) => r.route === "/v1/responses" && r.effort === "none" && !r.repeat && r.call && !r.direct),
    );
    assert.ok(requests[2].id === "launch" && requests[2].hasA && requests[2].hasB);
    assert.equal(record.results.length, 3);
    assert.ok(record.results.some(([id, text]) => id === "launch" && text === `980 ${codeA} ${codeB}`));
    record.rounds.push({
      elapsedMs: record.elapsedMs,
      paired,
      requests: [...requests],
      results: record.results,
      states: record.states,
    });
  }
} finally {
  try {
    if (created) {
      const active = await page.evaluate(
        async (channelId) =>
          (await window.openbot.agent.readChannel({ channelId })).tasks
            .filter((t) => t.state === "running" || t.state === "queued")
            .map((t) => t.id),
        channelId,
      );
      for (const taskId of active)
        await command({ type: "stop", channelId, taskId, operationId: randomUUID(), recipientAgentId: null });
    }
    if (saved) {
      for (const current of await profiles()) {
        if (current.provider !== "pi" || current.model !== `${provider}/${model}`) continue;
        await ready("opencode/big-pickle");
        const { pending: _pending, ...original } = originals.find((o) => o.agentId === current.agentId);
        await update(original);
      }
      assert.deepEqual(await profiles(), originals);
      await page.evaluate(async (id) => {
        await window.openbot.customProviders.delete({ id });
      }, provider);
      assert.ok(
        await page.evaluate(
          async (id) => !(await window.openbot.customProviders.list()).some((entry) => entry.id === id),
          provider,
        ),
      );
      record.restored = true;
      if (created && record.complete) await command({ type: "archive", channelId, operationId: randomUUID() });
    }
  } finally {
    server.close();
    await writeFile(join(output, "desktop.json"), JSON.stringify(record, null, 2));
    await session.close();
  }
}
