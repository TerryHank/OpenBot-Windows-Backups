import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { boardRequest } from "../src/backend/agensh/board.ts";
import { closeBoardProcess } from "../src/backend/agensh/board-process.ts";

const root = resolve(".openbot-build/organization/beta7");
await mkdir(root, { recursive: true });
const channelId = randomUUID();
const checks = [];
try {
  for (const scenario of [
    "complete",
    "large",
    "marginal",
    "missing",
    "unknown",
    "released",
    "reassigned",
    "exact",
    "dependent",
  ]) {
    const requestMessageId = randomUUID();
    let count = 0;
    const request = (agent, action, input = {}, judge, op = randomUUID(), generation = agent) =>
      Effect.runPromise(
        boardRequest(
          {
            id: agent,
            channelId,
            requestMessageId,
            ownerAgentId: agent,
            blueprint: true,
            dependencies: agent === "review" && scenario === "dependent" ? ["owner"] : [],
          },
          agent,
          generation,
          op,
          action,
          input,
          {},
          { judge },
        ),
      );
    for (const agent of ["owner", "review"]) assert.ok((await request(agent, "start")).accepted);
    const first = await request("owner", "write", {
      type: "CLAIM",
      label: "login",
      content: "Refresh the expired session",
    });
    assert.ok(first.accepted && first.label);
    if (scenario === "dependent") {
      assert.ok((await request("owner", "publish", { label: "login", content: "Checked renewal" })).accepted);
      assert.ok((await request("owner", "finish", { state: "completed" })).accepted);
    }
    const judge = (prompt) =>
      Effect.promise(async () => {
        count++;
        assert.ok(prompt.includes(first.label) && prompt.includes("Refresh the expired session"));
        if (scenario === "released") assert.ok((await request("owner", "retire")).accepted);
        if (scenario === "reassigned")
          assert.ok((await request("review", "start", {}, undefined, randomUUID(), "next")).accepted);
        if (scenario === "missing") return "No valid decision";
        if (scenario === "unknown") return "VERDICT: complete G99999";
        const verdict = scenario === "large" || scenario === "marginal" ? scenario : "complete";
        return `VERDICT: ${verdict} ${first.label}`;
      });
    const operation = randomUUID();
    const input = {
      type: "CLAIM",
      label: "token",
      content:
        scenario === "exact"
          ? "Refresh the expired session"
          : scenario === "marginal"
            ? "Test renewal independently"
            : "Renew the login",
    };
    const repeat = () => request("review", "write", input, judge, operation);
    const result = await repeat();
    const blocked = ["large", "complete", "exact", "reassigned"].includes(scenario);
    assert.equal(result.accepted, !blocked, scenario);
    if (["large", "complete"].includes(scenario)) {
      assert.equal(result.overlap, scenario);
      assert.deepEqual(await repeat(), result);
    }
    assert.equal(count, ["exact", "dependent"].includes(scenario) ? 0 : 1);
    checks.push({ scenario, accepted: result.accepted, simulatedJudgments: count });
  }
  await writeFile(join(root, "arbitration.json"), JSON.stringify(checks, null, 2));
  console.log(checks);
} finally {
  await Effect.runPromise(closeBoardProcess());
}
