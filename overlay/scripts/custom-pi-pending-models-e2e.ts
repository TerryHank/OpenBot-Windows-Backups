import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isAgentModelOption, type SaveCustomProviderInput, savedCustomModelId } from "@openbot/contracts/ipc";
import { Deferred, Effect, Fiber, Result } from "effect";
import { CustomEndpoints, EndpointChangeFailed } from "../src/backend/agent/custom-endpoints";
import { CustomProviderStore } from "../src/main/custom-provider-store";

const out = resolve(import.meta.dirname, "../.openbot-build/custom-pi-pending-models");
await mkdir(out, { recursive: true });
const fixture = await mkdtemp(join(out, "profile-"));
const bundle = process.argv[2];
let Catalog = CustomEndpoints;
if (bundle) {
  const source = await readFile(bundle, "utf8");
  const helper = source.indexOf("function savesModel(");
  const start = source.indexOf("var CustomEndpoints = class", helper);
  const end = source.indexOf("function endpointOfModel(", start);
  assert.ok(helper >= 0 && start > helper && end > start);
  const probe = join(fixture, "catalog.mjs");
  await writeFile(
    probe,
    `import { Effect, Exit, Semaphore } from "effect";
import { CUSTOM_PROVIDER_HARNESSES, CUSTOM_PROVIDER_REASONING_EFFORTS, isCustomProviderHarness, isReasoningEffort, savedCustomModelId } from "@openbot/contracts/ipc";
${source.slice(helper, end)}
export { CustomEndpoints };
`,
  );
  Catalog = (await import(pathToFileURL(probe).href)).CustomEndpoints;
}
const endpoints = new CustomProviderStore({
  path: join(fixture, "providers.json"),
  cipher: { canPersist: () => true, encrypt: Buffer.from, decrypt: (value) => value.toString() },
});
const provider = {
  id: "fixture",
  name: "Fixture",
  harness: "pi",
  baseUrl: "http://127.0.0.1:9/v1",
  apiKey: null,
  headers: [],
  models: [
    { id: "flash-model", name: "Flash Model" },
    { id: "max-model", name: "Max Model", reasoningEfforts: ["low", "high", "max"] },
  ],
} satisfies SaveCustomProviderInput;
const modelIds = provider.models.map((model) => savedCustomModelId(provider.id, "pi", model.id));
const rows: ReturnType<CustomEndpoints["available"]> = [];
let enabled = true;
let notifications = 0;
const unexpectedCall = () => {
  throw new Error("Unexpected dependency call");
};
const service = new Catalog({
  providers: { listModels: () => rows, hasProviderAccount: unexpectedCall, listedAccountModels: unexpectedCall },
  store: { list: () => [], database: { readConversationRuntime: unexpectedCall } },
  mailbox: { hasUnfinishedDelivery: unexpectedCall },
  conversation: { workingSnapshot: unexpectedCall },
  hooks: {
    applyAgentUpdate: unexpectedCall,
    moveOffRemovedModel: unexpectedCall,
    queueAgentUpdate: unexpectedCall,
    endpointHarness: (id: string) => endpoints.list().find((endpoint) => endpoint.id === id)?.harness ?? null,
    savedEndpoints: () =>
      new Map(
        endpoints
          .list()
          .map((endpoint) => [endpoint.id, { harness: endpoint.harness ?? "opencode", models: endpoint.models }]),
      ),
    modelsChanged: () => {
      notifications++;
    },
    stopProfileClients: () => Effect.void,
    emitError: unexpectedCall,
    removedModelBackup: unexpectedCall,
    noteModelRemoved: unexpectedCall,
    providerAvailable: () => enabled,
    preference: () => ({ provider: "pi", model: null }),
    offersNoMore: unexpectedCall,
  },
});

await Effect.runPromise(
  Effect.gen(function* () {
    yield* endpoints.load();
    const rejected = yield* Effect.result(
      service.save(provider.id, "pi", () => Effect.fail(new EndpointChangeFailed({ cause: new Error("Fixture") }))),
    );
    assert.ok(Result.isFailure(rejected));
    assert.deepEqual(service.available(), []);

    const writing = Deferred.makeUnsafe<void>();
    const resume = Deferred.makeUnsafe<void>();
    const save = yield* service
      .save(provider.id, "pi", () =>
        Effect.gen(function* () {
          yield* Deferred.succeed(writing, undefined);
          yield* Deferred.await(resume);
          return yield* endpoints
            .save({ ...provider, models: [...provider.models] })
            .pipe(Effect.mapError((failure) => new EndpointChangeFailed({ cause: failure.cause })));
        }),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(writing);
    assert.deepEqual(service.available(), []);
    const beforeCommit = notifications;
    yield* Deferred.succeed(resume, undefined);
    yield* Fiber.join(save);
    const pending = service.available();
    assert.deepEqual(
      pending.map((model) => model.id),
      modelIds,
    );
    assert.ok(notifications > beforeCommit);
    assert.ok(pending.every(isAgentModelOption));
    assert.equal(pending[1]?.defaultReasoningEffort, "max");
    assert.ok(modelIds.every((id) => !service.servesClient(id, "pi", 0)));
    assert.ok(modelIds.every((id) => service.servesClient(id, "pi", null)));

    enabled = false;
    assert.deepEqual(service.available(), []);
    enabled = true;
    rows.push(...pending.map((model) => ({ ...model, name: `Live ${model.name}` })));
    service.clearReleased("pi", 0);
    assert.ok(modelIds.every((id) => !service.servesClient(id, "pi", 0)));
    service.clearReleased("pi", service.committedRevision());
    assert.deepEqual(service.available(), rows);
    const target = rows[1];
    assert.ok(target);
    target.defaultReasoningEffort = "low";
    target.supportedReasoningEfforts = ["high", "low", "xhigh"];
    assert.equal(service.available()[1]?.defaultReasoningEffort, "high");
    assert.equal(target.defaultReasoningEffort, "low");
    target.reasoningEffortConfigurable = false;
    assert.equal(service.available()[1]?.defaultReasoningEffort, "low");
    assert.ok(modelIds.every((id) => service.servesClient(id, "pi", 0)));
  }),
);
await writeFile(join(fixture, "report.json"), JSON.stringify({ passed: true, modelIds, notifications }, null, 2));
process.stdout.write(`${join(fixture, "report.json")}\n`);
