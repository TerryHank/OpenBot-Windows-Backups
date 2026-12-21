import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { redactText } from "@openbot/logging";
import { boardFile } from "../src/backend/agensh/board.ts";
import { connectChannelE2e } from "./channel-e2e-support.ts";
import { gateway } from "./channel-gateway-e2e.mjs";

const root = resolve(".openbot-build/organization/beta7");
await mkdir(root, { recursive: true });
const original = JSON.parse(await readFile(join(root, "../beta2/beta2.json"), "utf8"));
const { channelId, plan } = original;
assert.equal(channelId, "cddd7d6f-3fa7-46ae-b736-88e0478a702c");
const ids = ["builder", "launch", "research"];
const provider = "xingtrial";
const model = "Xing4.1-Preview";
const target = `${provider}/${model}`;
const session = await connectChannelE2e("teleai-capped");
const { page, instance } = session;
assert.equal(instance.instanceId, "16431");
assert.equal(instance.profile, "OpenBot Dev 16431");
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

const read = () => page.evaluate((id) => window.openbot.agent.readChannel({ channelId: id }), channelId);
const initial = await read();
const old = new Set(initial.tasks.map((t) => t.id));
const source = initial.messages.find((m) => m.id === original.requestMessageId && m.author.kind === "member");
const data = {
  channelId,
  source: original.requestMessageId,
  operationId: randomUUID(),
  originals,
  transitions: [],
  restored: false,
};
const save = () => writeFile(join(root, "run.json"), JSON.stringify(data, null, 2));
let proxy;
try {
  assert.ok(
    source &&
      initial.channel.isolated &&
      initial.channel.members
        .map((m) => m.agentId)
        .sort()
        .join() === ids.join(),
  );
  assert.ok(initial.tasks.length === 9 && initial.tasks.every((t) => t.state === "completed"));
  assert.ok(
    originals.length === 3 &&
      originals.every((a) => a.provider === "opencode" && a.model === "opencode/big-pickle" && !a.pending),
  );
  assert.ok(
    await page.evaluate(
      async (ids) =>
        (await Promise.all(ids.map((id) => window.openbot.agent.listQueue(id)))).every((q) =>
          q.deliveries.every((d) => !["running", "starting", "queued"].includes(d.status)),
        ),
      ids,
    ),
  );
  assert.ok(
    !(await page.evaluate(
      async (id) => (await window.openbot.customProviders.list()).some((p) => p.id === id),
      provider,
    )),
  );
  await ready(originals[0].model);
  assert.ok(
    !(await access(join(root, "requests.json")).then(
      () => true,
      () => false,
    )),
  );
  if (!process.argv.includes("--live")) {
    console.log("Preflight passed without a model call");
  } else {
    assert.ok(process.stdin.isTTY);
    process.stdin.setRawMode(true);
    process.stdin.setEncoding("utf8");
    console.log("READY");
    let key = "";
    for await (const chunk of process.stdin) {
      if (chunk.includes("\u0003")) throw Error("Cancelled");
      key += chunk.replace(/[\r\n]/g, "");
      if (/[\r\n]/.test(chunk)) break;
    }
    assert.ok(key.length > 0);
    proxy = await gateway(root, key);
    key = "";
    await save();
    await page.evaluate(
      async ({ id, url, model, identity }) => {
        await window.openbot.customProviders.save({
          id,
          name: "Xing trial",
          baseUrl: url,
          apiKey: identity,
          headers: [],
          harness: "pi",
          models: [{ id: model, name: model, reasoningEfforts: ["max"] }],
        });
      },
      { id: provider, url: proxy.url, identity: proxy.identity, model },
    );
    saved = true;
    await ready(target);
    for (const agentId of ids) await update({ agentId, provider: "pi", model: target });
    data.trial = await profiles();
    assert.ok(data.trial.every((a) => a.provider === "pi" && a.model === target && !a.pending));
    data.start = Date.now();
    await save();
    created = true;
    await command({
      type: "send",
      operationId: data.operationId,
      channelId,
      text: source.message.text,
      blueprint: plan,
      recipientAgentId: null,
      replyToMessageId: null,
      attachmentDraftIds: [],
    });
    for (;;) {
      const pageData = await read();
      const tasks = pageData.tasks.filter((t) => !old.has(t.id));
      const now = Date.now();
      const state = Object.fromEntries(tasks.map((t) => [t.ownerAgentId, t.state]));
      data.requestId ??= tasks[0]?.requestMessageId;
      if (JSON.stringify(state) !== JSON.stringify(data.transitions.at(-1)?.state)) {
        data.transitions.push({ at: now - data.start, state });
        console.log(now - data.start, state);
        await save();
      }
      if (
        (tasks.length === 3 && tasks.every((t) => t.state === "completed")) ||
        (tasks.some((t) => ["failed", "paused", "cancelled"].includes(t.state)) &&
          !tasks.some((t) => t.state === "running")) ||
        now - data.start >= 220000
      ) {
        data.elapsedMs = now - data.start;
        data.tasks = tasks.map((t) => ({
          id: t.id,
          agent: t.ownerAgentId,
          state: t.state,
          inputs: t.dependencies,
          error: t.error ? redactText(t.error).slice(0, 130) : null,
        }));
        data.answers = pageData.messages
          .filter(
            (m) =>
              m.author.kind === "agent" &&
              !m.superseded &&
              m.message.status === "completed" &&
              m.message.author === "assistant" &&
              m.message.itemType !== "commentary" &&
              tasks.some((t) => t.id === m.taskId),
          )
          .map((m) => ({ agent: m.author.id, id: m.id, text: redactText(m.message.text).slice(0, 400) }));
        data.samePrompt = pageData.messages.find((m) => m.id === data.requestId)?.message.text === source.message.text;
        break;
      }
      await new Promise((done) => setTimeout(done, 160));
    }
  }
} finally {
  try {
    if (proxy) await proxy.close();
    if (created) {
      const fresh = (await read()).tasks.filter(
        (t) => !old.has(t.id) && ["queued", "waiting", "running"].includes(t.state),
      );
      for (const task of fresh)
        await command({ type: "stop", channelId, operationId: randomUUID(), taskId: task.id, recipientAgentId: null });
    }
    if (saved) {
      for (const a of await profiles()) {
        if (a.provider !== "pi" || a.model !== target) continue;
        await ready(originals[0].model);
        const { pending: _pending, ...orig } = originals.find((o) => o.agentId === a.agentId);
        await update(orig);
      }
      assert.deepEqual(await profiles(), originals);
      await page.evaluate(async (id) => {
        await window.openbot.customProviders.delete({ id });
      }, provider);
      data.restored = await page.evaluate(
        async (id) => !(await window.openbot.customProviders.list()).some((p) => p.id === id),
        provider,
      );
      await save();
    }
  } finally {
    await session.close();
  }
}
if (data.requestId) {
  const db = new DatabaseSync(boardFile(resolve(root, "../test-profile/home"), channelId, data.requestId), {
    readOnly: true,
  });
  try {
    data.evidence = db
      .prepare(
        "SELECT author,kind,stamp,CASE WHEN label IN ('a','b','check') THEN label END AS part,content FROM notes WHERE kind IN ('CLAIM','FACT') ORDER BY id",
      )
      .all()
      .map(({ content, ...rest }) => ({ ...rest, codes: content.match(/\b[A-Z]{4}\b/g) ?? [] }));
  } finally {
    db.close();
  }
  const attempts = JSON.parse(await readFile(join(root, "requests.json"), "utf8"));
  data.attempts = attempts.length;
  await save();
  console.log({
    elapsedMs: data.elapsedMs,
    attempts: data.attempts,
    restored: data.restored,
    states: data.tasks.map((t) => t.state),
  });
  assert.ok(
    data.attempts <= 6 &&
      data.restored &&
      data.samePrompt &&
      data.tasks.length === 3 &&
      data.tasks.every((t) => t.state === "completed"),
  );
}
