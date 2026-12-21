import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { connectChannelE2e } from "./channel-e2e-support.ts";

const root = resolve(".openbot-build/organization/beta7");
const json = async (name) => JSON.parse(await readFile(join(root, name), "utf8"));
const result = await json("run.json");
const original = await json("../beta2/beta2.json");
const baseline = await json("../beta2/teleai-timing.json");
const previous = await json("../beta6/comparison.json");
const earlier = await json("../beta5/comparison.json");
const requests = await json("requests.json");
const usage = (await readFile(join(root, "usage.jsonl"), "utf8"))
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
const session = await connectChannelE2e("peer-validation");
try {
  assert.equal(session.instance.profile, "OpenBot Dev 16431");
  const verified = await session.page.evaluate(
    async ({ ids, channel, source, repeat }) => {
      const api = window.openbot.agent;
      const view = await api.readChannel({ channelId: channel });
      const text = (id) => view.messages.find((m) => m.id === id && m.author.kind === "member")?.message.text;
      const agents = (await api.listAgents())
        .filter((a) => ids.includes(a.id))
        .map((a) => ({
          agentId: a.id,
          provider: a.provider,
          model: a.model,
          reasoningEffort: a.reasoningEffort,
          pending: !!a.pendingRuntime,
        }))
        .sort((a, b) => a.agentId.localeCompare(b.agentId));
      return {
        agents,
        latest: view.tasks
          .filter((t) => t.requestMessageId === repeat)
          .map((t) => ({ agent: t.ownerAgentId, state: t.state })),
        restored: !(await window.openbot.customProviders.list()).some((p) => p.id === "xingtrial"),
        same: !!text(source) && text(source) === text(repeat) && repeat !== source,
        completed: view.tasks.filter((t) => [source, repeat].includes(t.requestMessageId) && t.state === "completed")
          .length,
      };
    },
    {
      ids: result.originals.map((a) => a.agentId),
      channel: result.channelId,
      source: original.requestMessageId,
      repeat: result.requestId,
    },
  );
  assert.equal(original.channelId, result.channelId);
  assert.ok(verified.same && verified.restored && result.restored);
  assert.deepEqual(verified.agents, result.originals);
  assert.equal(requests.length, usage.length);
  assert.ok(requests.length <= 6 && requests.every((r) => r.status === 200));
  assert.ok(usage.every((item) => item.model === "Xing4.1-Preview" && item.status === 200));
  const local = {
    verified,
    calls: requests.length,
    input: usage.reduce((sum, r) => sum + r.usage.input_tokens, 0),
    output: usage.reduce((sum, r) => sum + r.usage.output_tokens, 0),
    reasoning: usage.every((r) => r.usage.reasoning_reported)
      ? usage.reduce((sum, r) => sum + r.usage.reasoning_tokens, 0)
      : null,
    timings: requests.map((r) => ({
      startMs: Math.round(r.start * 1000 - result.start),
      headersMs: Math.round((r.headersAt - r.start) * 1000),
    })),
    elapsedMs: result.elapsedMs,
    taskPassed: verified.completed === 6,
  };
  await writeFile(join(root, "restoration.json"), JSON.stringify(local, null, 2));
  if (process.argv.includes("--restore-only")) {
    console.log(local);
  } else {
    assert.equal(verified.completed, 6);
    const parts = new Map();
    for (const agent of ["research", "builder"]) {
      const claim = result.evidence.find((e) => e.author === agent && e.kind === "CLAIM");
      const fact = result.evidence.find((e) => e.author === agent && e.kind === "FACT");
      assert.ok(claim && fact && claim.part === fact.part && fact.codes.length === 1);
      const code = fact.codes[0];
      assert.ok(!original.receipts.some((e) => e.code === code));
      assert.ok(!Object.values(previous.parts).some((e) => e.code === code));
      assert.ok(!Object.values(earlier.parts).some((e) => e.code === code));
      const answer = result.answers.find((m) => m.agent === agent);
      const value = claim.part === "a" ? 17 * 23 : 19 * 31;
      assert.ok(answer.text.includes(String(value)) && answer.text.includes(code));
      assert.ok(result.answers.find((m) => m.agent === "launch").text.includes(code));
      parts.set(claim.part, { agent, value, code });
    }
    assert.ok(parts.has("a") && parts.has("b") && parts.get("a").code !== parts.get("b").code);
    assert.ok(result.answers.find((m) => m.agent === "launch").text.includes("980"));
    const paired = result.transitions.find((s) => s.state.builder === "running" && s.state.research === "running");
    const firstDone = result.transitions.find(
      (s) => s.state.builder === "completed" || s.state.research === "completed",
    );
    const joined = result.transitions.find((s) => s.state.launch === "running");
    assert.ok(
      paired &&
        firstDone.at > paired.at &&
        joined.state.builder === "completed" &&
        joined.state.research === "completed",
    );
    assert.deepEqual(
      result.tasks.find((t) => t.agent === "launch").inputs.sort(),
      result.tasks
        .filter((t) => t.agent !== "launch")
        .map((t) => t.id)
        .sort(),
    );
    const cost = (key) => usage.reduce((acc, item) => acc + (item.usage?.[key] ?? 0), 0);
    const audit = {
      verified,
      parts: Object.fromEntries(parts),
      elapsedMs: result.elapsedMs,
      baselineMs: baseline.elapsedMs,
      ratio: baseline.elapsedMs / result.elapsedMs,
      latencyReduction: 1 - result.elapsedMs / baseline.elapsedMs,
      requestCount: requests.length,
      previousAgentRequests: baseline.agentModelRequests,
      overlapSampleMs: firstDone.at - paired.at,
      previousMs: previous.elapsedMs,
      previousRatio: previous.elapsedMs / result.elapsedMs,
      previousReasoningTokens: previous.reasoningTokens,
      reasoningTokens: usage.every((row) => row.usage?.reasoning_reported === true) ? cost("reasoning_tokens") : null,
      outputTokens: cost("output_tokens"),
      inputTokens: cost("input_tokens"),
      cachedInput: cost("cached_input_tokens"),
    };
    await writeFile(join(root, "comparison.json"), JSON.stringify(audit, null, 2));
    console.log(audit);
  }
} finally {
  await session.close();
}
