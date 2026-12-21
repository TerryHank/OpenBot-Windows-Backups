import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { closeBoardProcess, requestBoardProcess } from "../src/backend/agensh/board-process.ts";

const root = resolve(".openbot-build/organization/beta4");
await mkdir(root, { recursive: true });
const sandbox = await mkdtemp(join(root, "bench-"));
const worker = resolve("src/backend/agensh/board/worker.py");
const python = process.env.OPENBOT_BOARD_PYTHON;
assert.ok(python);
const run = join(sandbox, "bench.sqlite");
const agent = "check";
const generation = randomUUID();
const input = (action, args = {}) =>
  JSON.stringify({ action, agent, generation, task: "sample", operation: randomUUID(), args });
const single = (payload) =>
  new Promise((accept, reject) => {
    const child = execFile(
      python,
      ["-I", "-S", "-B", "-X", "utf8", worker, run],
      { windowsHide: true, timeout: 15000 },
      (err, text) => (err ? reject(err) : accept(text)),
    );
    child.stdin.end(payload);
  });
const warm = (payload) => requestBoardProcess(python, worker, run, payload, AbortSignal.timeout(15000));
const timed = async (method, payload) => {
  const start = performance.now();
  const out = JSON.parse(await method(payload));
  assert.ok(out.accepted);
  return { out, ms: performance.now() - start };
};
try {
  const start = await timed(warm, input("start"));
  for (let i = 0; i < 12; i++) await timed(warm, input("write", { type: "FACT", content: `Check ${i} verified` }));
  const samples = [];
  for (let i = 0; i < 10; i++) {
    const payload = input("read");
    const first = await timed(i % 2 ? warm : single, payload);
    const second = await timed(i % 2 ? single : warm, payload);
    assert.deepEqual(first.out, second.out);
    samples.push({ fresh: i % 2 ? second.ms : first.ms, reused: i % 2 ? first.ms : second.ms });
  }
  await Effect.runPromise(closeBoardProcess());
  assert.deepEqual((await timed(warm, input("read"))).out, (await timed(single, input("read"))).out);
  const median = (key) => {
    const ordered = samples.map((s) => s[key]).sort((a, b) => a - b);
    return (ordered[4] + ordered[5]) / 2;
  };
  const fresh = median("fresh"),
    reused = median("reused");
  const result = {
    samples,
    firstMs: start.ms,
    freshMedianMs: fresh,
    reusedMedianMs: reused,
    ratio: fresh / reused,
    restartVerified: true,
  };
  await writeFile(join(root, "performance.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await Effect.runPromise(closeBoardProcess());
}
