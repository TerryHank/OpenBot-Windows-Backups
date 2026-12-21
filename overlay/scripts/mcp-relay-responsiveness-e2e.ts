import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { setImmediate as nextTurn } from "node:timers/promises";
import { STDIO_DEFAULT_MAX_BUFFER_SIZE } from "@modelcontextprotocol/sdk/shared/stdio.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { Effect } from "effect";
import { startStdioMcpRelay } from "../src/backend/mcp-stdio-relay";

const out = resolve(import.meta.dirname, "../.openbot-build/mcp-relay-responsiveness");
const payload = "你好🦀".repeat(400_000);
const chunkBytes = 4093;
const samples: number[] = [];
const seed = 20261218;
let state = seed;
function draw(limit: number) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state % limit;
}
let preparedPayload: string | undefined;
let overflow = false;

class ServerFixture extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode = null;
  killed = false;
  kill() {
    this.killed = true;
    this.exitCode = 0;
    this.stdout.end();
    this.emit("exit", 0, null);
    return true;
  }
}

const child = new ServerFixture();
for (const fail of [false, true]) {
  const standby = new ServerFixture();
  let started = 0;
  const waiting = await Effect.runPromise(
    startStdioMcpRelay({
      command: process.execPath,
      args: [],
      env: {},
      cwd: out,
      launchProcess: () => {
        started++;
        if (fail) throw new Error("Fixture launch error");
        return standby;
      },
    }),
  );
  waiting.prepare();
  waiting.prepare();
  assert.equal(started, 1);
  assert.equal(await Effect.runPromise(waiting.callTool("sample", {})), null);
  await Effect.runPromise(waiting.close());
  waiting.prepare();
  assert.equal(started, 1);
  assert.equal(standby.killed, !fail);
}
let launches = 0;
child.stdin.on("data", (chunk: Buffer) => {
  const { id, method } = JSON.parse(chunk.toString("utf8"));
  if (method === "initialize") {
    const result = {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "fixture", version: "1" },
    };
    child.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
  }
  if (method !== "tools/call") return;
  if (overflow) {
    child.stdout.write(Buffer.alloc(STDIO_DEFAULT_MAX_BUFFER_SIZE - 1, 32));
    child.stdout.write(Buffer.from("x\n"));
    return;
  }
  const result = { content: [{ type: "text", text: preparedPayload ?? payload }] };
  const bytes = Buffer.from(`broken\n\r\n${JSON.stringify({ jsonrpc: "2.0", id, result })}\r\n`);
  if (preparedPayload !== undefined) {
    for (let offset = 0; offset < bytes.length; ) {
      const end = offset + 1 + draw(27);
      child.stdout.write(bytes.subarray(offset, end));
      offset = end;
    }
    return;
  }
  const start = performance.now();
  for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
    child.stdout.write(bytes.subarray(offset, offset + chunkBytes));
  }
  samples.push(performance.now() - start);
});
const relay = await Effect.runPromise(
  startStdioMcpRelay({
    command: process.execPath,
    args: [],
    cwd: out,
    env: {},
    launchProcess: () => {
      launches++;
      return child;
    },
  }),
);
const post = (message: unknown, headers: Record<string, string>) =>
  fetch(relay.url, {
    method: "POST",
    headers: { accept: "application/json, text/event-stream", "content-type": "application/json", ...headers },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(10_000),
  });
try {
  const auth = { authorization: `Bearer ${relay.token}` };
  const init = {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "fixture", version: "1" },
    },
  };
  assert.equal((await post(init, {})).status, 401);
  assert.equal(launches, 0);
  const response = await post(init, auth);
  assert.equal(response.status, 200);
  const session = response.headers.get("mcp-session-id");
  assert.ok(session);
  await response.text();
  const ready = await post(
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { ...auth, "mcp-session-id": session },
  );
  assert.ok(ready.ok);
  await ready.text();
  const gaps: number[] = [];
  for (let i = 0; i < 5; i++) {
    await nextTurn();
    const start = performance.now();
    const heartbeat = nextTurn().then(() => performance.now() - start);
    const answer = await Effect.runPromise(relay.callTool("sample", {}).pipe(Effect.timeout(15_000)));
    gaps.push(await heartbeat);
    assert.ok(answer && "result" in answer);
    assert.deepEqual(answer.result.content, [{ type: "text", text: payload }]);
  }
  assert.equal(launches, 1);
  assert.equal(samples.length, 5);
  const alphabet = ["汉", "Á", "🦀", "\r", "\n", "\t", "\\", " ", "x", '"', "\u0000"];
  const propertyCases = 256;
  for (let i = 0; i < propertyCases; i++) {
    preparedPayload = Array.from({ length: draw(300) }, () => alphabet[draw(alphabet.length)]).join("");
    const answer = await Effect.runPromise(relay.callTool("sample", {}).pipe(Effect.timeout(5000)));
    assert.ok(answer && "result" in answer);
    assert.deepEqual(answer.result.content, [{ type: "text", text: preparedPayload }]);
  }
  overflow = true;
  const failed = await Effect.runPromise(relay.callTool("sample", {}).pipe(Effect.timeout(5000)));
  assert.ok(failed && "error" in failed);
  const median = (values: number[]) => [...values].sort((a, b) => a - b)[2];
  const report = {
    seed,
    propertyCases,
    overflowRejected: true,
    payloadBytes: Buffer.byteLength(payload),
    chunkBytes,
    samples,
    gaps,
    medianMs: median(samples),
    medianGapMs: median(gaps),
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  await Effect.runPromise(relay.close());
}
assert.ok(child.killed);
