import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Deferred, Effect, Fiber } from "effect";
import { ModelCatalog } from "../src/backend/agent/model-catalog";
import type { AgentClient, AgentProvider } from "../src/backend/agent-client";
import type { ResponseDecoder } from "../src/backend/protocol";

class FixtureClient extends EventEmitter implements AgentClient {
  readonly running = true;
  readonly requested = Deferred.makeUnsafe<void>();
  readonly response = Deferred.makeUnsafe<void>();
  reads = 0;

  constructor(
    readonly provider: AgentProvider,
    readonly model: string,
  ) {
    super();
  }

  start() {}
  stop = () => Effect.void;
  notify() {}
  respond() {}
  respondError() {}

  request<T>(method: string, _params: unknown, decode: ResponseDecoder<T>) {
    assert.equal(method, "model/list");
    return Effect.gen({ self: this }, function* () {
      this.reads++;
      yield* Deferred.succeed(this.requested, undefined);
      yield* Deferred.await(this.response);
      return decode({ data: [{ model: this.model, displayName: this.model }] });
    });
  }
}

const run = Effect.fn("ProviderCatalogProgress.check")(function* () {
  const changes: string[][] = [];
  const next = Deferred.makeUnsafe<void>();
  const slow = new FixtureClient("pi", "sample/slow");
  const fast = new FixtureClient("opencode", "sample/fast");
  const replacement = new FixtureClient("pi", "sample/replacement");
  let pi = slow;
  const catalog = new ModelCatalog({
    client: (provider) => (provider === "pi" ? pi : provider === "opencode" ? fast : undefined),
    isSignedOut: () => false,
    requestTimeoutMs: 150_000,
    recordProviderError: () => assert.fail("The fixture reported a provider error."),
    startSettingsChanged: () => Effect.void,
    modelsChanged: () => {
      changes.push(catalog.list().map(({ id }) => id));
      if (catalog.lists("opencode", fast.model)) Deferred.doneUnsafe(next, Effect.void);
    },
  });
  const first = yield* Effect.forkChild(catalog.refresh());
  yield* Deferred.await(slow.requested);
  yield* Deferred.await(fast.requested);
  const second = yield* Effect.forkChild(catalog.refresh(), { startImmediately: true });
  const start = performance.now();
  yield* Deferred.succeed(fast.response, undefined);
  yield* Deferred.await(next).pipe(Effect.timeout(5000));
  const fastPublishedMs = performance.now() - start;
  assert.ok(catalog.lists("opencode", fast.model));
  assert.ok(!catalog.lists("pi", slow.model));
  assert.equal(fast.reads, 1);
  assert.equal(slow.reads, 1);
  pi = replacement;
  const retry = yield* Effect.forkChild(catalog.relist("pi"), { startImmediately: true });
  yield* Deferred.await(replacement.requested);
  const concurrent = yield* Effect.forkChild(catalog.relist("pi"), { startImmediately: true });
  yield* Deferred.succeed(replacement.response, undefined);
  yield* Fiber.join(retry);
  yield* Fiber.join(concurrent);
  assert.equal(replacement.reads, 1);
  assert.ok(catalog.lists("pi", replacement.model));
  yield* Deferred.succeed(slow.response, undefined);
  yield* Fiber.join(first);
  yield* Fiber.join(second);
  assert.ok(!catalog.lists("pi", slow.model));
  assert.ok(catalog.lists("pi", replacement.model));
  const emitted = changes.length;
  yield* catalog.refresh();
  assert.equal(changes.length, emitted);
  assert.equal(replacement.reads, 2);
  return {
    fastPublishedMs,
    overlappedReads: 1,
    overlappedRelists: 1,
    staleResponseIgnored: true,
    unchangedResultSilent: true,
  };
});

const out = resolve(import.meta.dirname, "../.openbot-build/provider-catalog-progress");
const results = [];
for (let sample = 0; sample < 10; sample++) results.push(await Effect.runPromise(run()));
await mkdir(out, { recursive: true });
await writeFile(join(out, "report.json"), JSON.stringify({ ok: true, samples: results }, null, 2));
