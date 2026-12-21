import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Deferred, Effect, Fiber } from "effect";
import { ConversationRuntime } from "../src/backend/agent/conversation-runtime";
import { ProviderRuntime } from "../src/backend/agent/provider-runtime";
import type { AgentClient, AgentProvider } from "../src/backend/agent-client";
import { AgentStore } from "../src/backend/agent-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import type { ResponseDecoder } from "../src/backend/protocol";
import { BUILT_IN_PROVIDER_DRIVERS, NO_PROVIDER_CREDENTIALS } from "../src/backend/provider-drivers";
import { createCustomProviderChanges } from "../src/main/custom-provider-changes";
import { CustomProviderStore } from "../src/main/custom-provider-store";
import { checkSaveDialog } from "./custom-provider-save-e2e";

class FixtureClient extends EventEmitter implements AgentClient {
  readonly running = true;
  readonly initializing = Deferred.makeUnsafe<void>();
  readonly listed = Deferred.makeUnsafe<void>();
  reads = 0;
  readonly release = Deferred.makeUnsafe<void>();

  constructor(readonly provider: AgentProvider) {
    super();
  }

  start() {}
  stop = () => Effect.void;
  notify() {}
  respond() {}
  respondError() {}

  request<T>(method: string, _params: unknown, decode: ResponseDecoder<T>) {
    return Effect.gen({ self: this }, function* () {
      switch (method) {
        case "initialize":
          yield* Deferred.succeed(this.initializing, undefined);
          yield* Deferred.await(this.release);
          return decode({});
        case "account/read":
          return decode({ account: { type: this.provider } });
        case "model/list":
          this.reads++;
          yield* Deferred.succeed(this.listed, undefined);
          return decode({ data: [{ model: "sample/ready", displayName: "Ready" }] });
        case "account/rateLimits/read":
          return decode({ rateLimits: null });
        default:
          throw new Error(`Unexpected request: ${method}`);
      }
    });
  }
}

const out = resolve(import.meta.dirname, "../.openbot-build/provider-start-independence");
await mkdir(out, { recursive: true });
const profile = await mkdtemp(join(out, "profile-"));
const home = join(profile, "home");
await mkdir(home);
process.env.OPENBOT_PI_PATH = process.execPath;
process.env.OPENBOT_OPENCODE_PATH = process.execPath;
process.env.OPENBOT_CLINE_PATH = process.execPath;
const database = new OpenBotDatabase(profile);
const store = new AgentStore(profile, home, database);
const clients = new Map<AgentProvider, FixtureClient>([
  ["pi", new FixtureClient("pi")],
  ["opencode", new FixtureClient("opencode")],
  ["cline", new FixtureClient("cline")],
]);
const fast = clients.get("opencode");
const slow = clients.get("cline");
const preferred = clients.get("pi");
assert.ok(fast && slow && preferred);
const activated = Deferred.makeUnsafe<void>();
let readyCount = 0;
const settings = {
  path: join(profile, "endpoints.json"),
  cipher: {
    encrypt: (value: string) => Buffer.from(value),
    decrypt: (value: Buffer) => value.toString(),
    canPersist: () => true,
  },
};
const endpoints = new CustomProviderStore(settings);
let busy = false;
let resumed = Deferred.makeUnsafe<void>();
let releaseProbe = Deferred.makeUnsafe<void>();
let probes = 0;
let refreshing = false;
const runtime = new ProviderRuntime({
  offProviders: BUILT_IN_PROVIDER_DRIVERS.map(({ id }) => id).filter((id) => !clients.has(id)),
  conversation: new ConversationRuntime(
    store,
    () => undefined,
    () => store.list(),
  ),
  hooks: {
    bindClient: () => undefined,
    onProvidersReady: () =>
      Effect.sync(() => {
        readyCount++;
      }),
    onProviderLost: () => undefined,
    onClientStopped: () => Effect.void,
    isStopping: () => false,
    isProviderBusy: () => busy,
    isAgentBusy: () => false,
    isProviderAssigned: (provider) => provider === "opencode",
    onAgentClientLost: () => Effect.void,
    sharedRoot: () => join(profile, "shared"),
    onProviderResumed: (provider) => {
      if (provider === "opencode") Deferred.doneUnsafe(resumed, Effect.void);
    },
    onProviderActivated: (provider) =>
      Effect.sync(() => {
        if (provider === "opencode") Deferred.doneUnsafe(activated, Effect.void);
      }),
    captureConfigRevision: () => 0,
  },
  emit: () => undefined,
  emitError: () => undefined,
  requestTimeoutMs: 5000,
  preferredProvider: "pi",
  bundledExecutables: {},
  credentials: { ...NO_PROVIDER_CREDENTIALS, customProviders: () => endpoints.configs() },
  redactMcp: (text) => text,
  clientFactory: (provider) => {
    if (refreshing && provider === "opencode") {
      const next = new FixtureClient(provider);
      Deferred.doneUnsafe(next.release, Effect.void);
      clients.set(provider, next);
    }
    const client = clients.get(provider);
    assert.ok(client);
    return client;
  },
});

const changes = createCustomProviderChanges({
  service: {
    saveCustomProvider: (_id, _harness, persist) => persist(),
    updateCustomProvider: (_id, _harness, _removed, persist) => persist(),
    removeCustomProvider: (_id, persist) => persist(),
    reloadCustomProviderConfig: (harness, prepare) => runtime.reloadCustomProviderConfig(harness, prepare),
    startHarnessForMovedAgents: () => Effect.void,
  },
  customProviders: endpoints,
  providerRuntimes: { startCustomProviderHarness: () => Effect.void },
  refreshModelReasoning: () => {
    probes++;
    return Deferred.await(releaseProbe).pipe(Effect.as(false));
  },
});

try {
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const batch = yield* Effect.forkChild(runtime.start());
      const stop = Effect.sync(() => {
        Deferred.doneUnsafe(fast.release, Effect.void);
        Deferred.doneUnsafe(preferred.release, Effect.void);
        Deferred.doneUnsafe(slow.release, Effect.void);
      });
      const fastMs = yield* Effect.gen(function* () {
        yield* Deferred.await(fast.initializing);
        yield* Deferred.await(preferred.initializing);
        assert.equal(yield* Deferred.isDone(slow.initializing), false);
        const demand = yield* Effect.forkChild(runtime.ensureProvider("opencode"), { startImmediately: true });
        const start = performance.now();
        yield* Deferred.succeed(fast.release, undefined);
        yield* Fiber.join(demand).pipe(Effect.timeout(1500));
        yield* Deferred.await(fast.listed).pipe(Effect.timeout(1500));
        yield* Deferred.await(activated).pipe(Effect.timeout(1500));
        assert.equal(readyCount, 0);
        assert.equal(runtime.status().phase, "ready");
        assert.equal(runtime.status().capabilities.chat, "ready");
        assert.equal(runtime.status().providers?.find(({ id }) => id === "pi")?.state, "checking");
        assert.equal(runtime.status().providers?.find(({ id }) => id === "opencode")?.state, "available");
        assert.equal(runtime.status().providers?.find(({ id }) => id === "cline")?.state, "checking");
        return performance.now() - start;
      }).pipe(Effect.timeout(8000), Effect.ensuring(stop));
      yield* Fiber.join(batch);
      assert.equal(readyCount, 1);
      assert.equal(preferred.reads, 1);
      assert.equal(fast.reads, 1);
      refreshing = true;
      const samples = [];
      const input = {
        id: "lab",
        name: "Lab",
        baseUrl: "http://127.0.0.1:9/v1",
        models: [{ id: "sample", name: "Sample" }],
        headers: [],

        harness: "opencode" as const,
      };
      const unrelated = slow.reads;
      for (let i = 0; i < 10; i++) {
        resumed = Deferred.makeUnsafe<void>();
        releaseProbe = Deferred.makeUnsafe<void>();
        const changed = { ...input, name: `Lab ${i}` };
        const previous = clients.get("opencode");
        const start = performance.now();
        const answer = yield* (i === 0 ? changes.save({ ...changed, apiKey: null }) : changes.update(changed)).pipe(
          Effect.timeout(2000),
        );
        const savedMs = performance.now() - start;
        assert.equal(answer.restart, "restarted");
        assert.equal(answer.providers[0]?.name, changed.name);
        const reopened = new CustomProviderStore(settings);
        yield* reopened.load();
        assert.equal(reopened.list()[0]?.name, changed.name);
        assert.equal(clients.get("opencode"), previous);
        assert.equal(probes, i + 1);
        yield* Deferred.succeed(releaseProbe, undefined);
        yield* Deferred.await(resumed).pipe(Effect.timeout(4000));
        assert.notEqual(clients.get("opencode"), previous);
        assert.equal(clients.get("opencode")?.reads, 1);
        assert.equal(slow.reads, unrelated);
        samples.push({ savedMs, readyMs: performance.now() - start });
      }
      const duplicate = yield* Effect.result(changes.save({ ...input, apiKey: null }));
      assert.equal(duplicate._tag, "Failure");
      assert.equal(changes.list()[0]?.name, "Lab 9");
      releaseProbe = Deferred.makeUnsafe<void>();
      resumed = Deferred.makeUnsafe<void>();
      yield* changes.update({ ...input, name: "First change" });
      yield* changes.update({ ...input, name: "Middle change" });
      yield* changes.update({ ...input, name: "Last change" });
      assert.equal(changes.list()[0]?.name, "Last change");
      assert.equal(probes, 11);
      yield* Deferred.succeed(releaseProbe, undefined);
      yield* Deferred.await(resumed).pipe(Effect.timeout(4000));
      if (probes === 11) {
        resumed = Deferred.makeUnsafe<void>();
        yield* Deferred.await(resumed).pipe(Effect.timeout(4000));
      }
      assert.equal(probes, 12);
      busy = true;
      const skipped = yield* changes.update({ ...input, name: "Busy" });
      assert.equal(skipped.restart, "skipped-busy");
      busy = false;
      return {
        ok: true,
        fastMs,
        perProviderReadiness: true,
        readyBeforePreferredProvider: true,
        samples,
        verifiedOnDiskBeforeProbe: true,
        unrelatedCatalogReads: slow.reads - unrelated,
        queuedEditSuperseded: true,
        busy: skipped.restart,
      };
    }),
  );
  await writeFile(join(out, "report.json"), JSON.stringify(result, null, 2));
  releaseProbe = Deferred.makeUnsafe<void>();
  await checkSaveDialog(changes);
} finally {
  Deferred.doneUnsafe(releaseProbe, Effect.void);
  for (const client of await Effect.runPromise(runtime.dispose())) await Effect.runPromise(client.stop());
  database.close();
}
