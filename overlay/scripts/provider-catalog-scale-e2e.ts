import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { ModelCatalog } from "../src/backend/agent/model-catalog";
import type { AgentClient } from "../src/backend/agent-client";
import type { ResponseDecoder } from "../src/backend/protocol";

const directory = resolve(import.meta.dirname, "../.openbot-build/speed-target");
await mkdir(directory, { recursive: true });
let random = 765432;
const next = (n: number) => {
  random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
  return random % n;
};
const names = ["Alpha", "Code", "Opus", "中文", "v", "No version", "Mix", "AI"];
const inputs = Array.from({ length: 4096 }, (_, index) => {
  const model = `${index % 5 ? "provider" : "opencode"}/m-${index}${index % 7 ? "" : "-free"}`;
  const title = names[next(names.length)];
  const displayName = title === "No version" ? title : `${title} ${next(40)}.${next(20)}.${next(10)} ${next(100)}B`;
  return { model, displayName };
});
class Provider extends EventEmitter implements AgentClient {
  readonly provider = "opencode";
  readonly running = true;
  count = 0;
  start() {}
  stop = () => Effect.void;
  notify() {}
  respond() {}
  respondError() {}
  request<T>(method: string, _params: unknown, decode: ResponseDecoder<T>) {
    assert.equal(method, "model/list");
    return Effect.sync(() => decode({ data: inputs.slice(0, this.count) }));
  }
}
const provider = new Provider();
const catalog = new ModelCatalog({
  client: (id) => (id === "opencode" ? provider : undefined),
  isSignedOut: () => false,
  requestTimeoutMs: 5000,
  recordProviderError: () => assert.fail("Unexpected read failure"),
  startSettingsChanged: () => Effect.void,
});
const report = [];
for (const count of [26, 256, 1024, 4096]) {
  provider.count = count;
  const elapsed = [];
  let signature = "";
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    const result = await Effect.runPromise(catalog.refresh(new Set(["opencode"])));
    if (i) elapsed.push(performance.now() - start);
    assert.ok(result.fresh.has("opencode"));
    const models = catalog.list().filter((model) => model.provider === "opencode");
    assert.equal(models.length, count);
    const hash = createHash("sha256").update(JSON.stringify(models)).digest("hex");
    if (i) assert.equal(signature, hash);
    signature = hash;
  }
  report.push({ count, signature, elapsed, mean: elapsed.reduce((sum, time) => sum + time, 0) / elapsed.length });
}
await writeFile(join(directory, "scale.json"), JSON.stringify(report, null, 2));
