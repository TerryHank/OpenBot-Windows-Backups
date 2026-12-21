import { isDeepStrictEqual } from "node:util";
import type { AgentModelOption, ProviderModelSource } from "@openbot/contracts/ipc";
import { isAgentModel, isReasoningEffort } from "@openbot/contracts/ipc";
import { createOpenBotLogger, registerPublicValues } from "@openbot/logging";
import { Effect, Result } from "effect";
import type { AgentClient, AgentProvider } from "./../agent-client";
import { providerCheckTimeoutMs } from "../disk-restore";
import { decodeModelListResponse, type ModelListResponse } from "./../protocol";
import { providerFailure } from "../provider-client-effects";
import { BUILT_IN_PROVIDER_DRIVERS, type BuiltInProviderDriver } from "./../provider-drivers";
import {
  FALLBACK_MODELS,
  modelDisplayName,
  OPENCODE_FREE_MODEL_FALLBACKS,
  orderProviderModels,
  thinkingVariantsFirst,
} from "./provider-models";
import { isProviderTimeout } from "./provider-status";
import { providerLabel } from "./thread-items";

type ProviderModelCatalog = NonNullable<BuiltInProviderDriver["catalog"]>;

const logger = createOpenBotLogger("provider-runtime");
const MODEL_METADATA_FALLBACKS = new Map<AgentProvider, Map<string, AgentModelOption>>();
for (const model of [...FALLBACK_MODELS, ...OPENCODE_FREE_MODEL_FALLBACKS]) {
  let byId = MODEL_METADATA_FALLBACKS.get(model.provider);
  if (!byId) {
    byId = new Map();
    MODEL_METADATA_FALLBACKS.set(model.provider, byId);
  }
  if (!byId.has(model.id)) byId.set(model.id, model);
}

function isOlderListing(
  server: ModelListResponse["data"][number],
  listed: ReadonlyMap<string, ModelListResponse["data"][number]>,
): boolean {
  if (server.hidden === true) return true;
  if (server.upgrade === undefined || server.upgrade === server.model) return false;
  const replacement = listed.get(server.upgrade);
  return replacement !== undefined && replacement.hidden !== true;
}

function withPublicIds(models: AgentModelOption[]): AgentModelOption[] {
  registerPublicValues(models.map((model) => model.id));
  return models;
}

export interface ModelCatalogOptions {
  client(provider: AgentProvider): AgentClient | undefined;
  isSignedOut(provider: AgentProvider): boolean;
  requestTimeoutMs: number;
  recordProviderError(provider: AgentProvider, error: unknown): void;
  startSettingsChanged(provider: AgentProvider): Effect.Effect<void>;
  modelsChanged?(): void;
}

export class ModelCatalog {
  readonly #options: ModelCatalogOptions;
  #models = withPublicIds(structuredClone(FALLBACK_MODELS));
  readonly #byProvider = new Map<AgentProvider, AgentModelOption[]>();
  readonly #sources = new Map<AgentProvider, ProviderModelSource>();
  readonly #startSettings = new WeakMap<AgentClient, string>();
  readonly #listing = new Map<AgentProvider, symbol>();
  readonly #readers = new WeakMap<AgentClient, Map<number, ReturnType<ModelCatalog["read"]>>>();

  constructor(options: ModelCatalogOptions) {
    this.#options = options;
    for (const model of this.#models) {
      const group = this.#byProvider.get(model.provider);
      if (group) group.push(model);
      else this.#byProvider.set(model.provider, [model]);
    }
  }

  list(excluded?: ReadonlySet<AgentProvider>): AgentModelOption[] {
    const result: AgentModelOption[] = [];
    for (const model of this.#models) {
      if (excluded?.has(model.provider)) continue;
      const item = { ...model, supportedReasoningEfforts: [...model.supportedReasoningEfforts] };
      if (model.inputs) item.inputs = [...model.inputs];
      result.push(item);
    }
    return result;
  }

  invalidate(client: AgentClient): void {
    this.#listing.delete(client.provider);
    this.#readers.delete(client);
  }

  lists(provider: AgentProvider, id: string): boolean {
    return this.#byProvider.get(provider)?.some((model) => model.id === id) ?? false;
  }

  source(provider: AgentProvider): ProviderModelSource | undefined {
    const source = this.#sources.get(provider);
    return source ? structuredClone(source) : undefined;
  }

  #setModels(provider: AgentProvider, models: AgentModelOption[]): boolean {
    if (isDeepStrictEqual(this.#byProvider.get(provider) ?? [], models)) return false;
    this.#byProvider.set(provider, models);
    this.#models = BUILT_IN_PROVIDER_DRIVERS.flatMap(({ id }) => this.#byProvider.get(id) ?? []);
    return true;
  }

  #sharedRead(
    client: AgentClient,
    catalog: ProviderModelCatalog,
    timeoutMs = catalog.slowList ? this.#options.requestTimeoutMs : 5000,
  ): ReturnType<ModelCatalog["read"]> {
    let requests = this.#readers.get(client);
    if (!requests) {
      requests = new Map();
      this.#readers.set(client, requests);
    }
    let read = requests.get(timeoutMs);
    if (!read) {
      read = Effect.runSync(Effect.cachedWithTTL(this.read(client, catalog, timeoutMs), 0));
      requests.set(timeoutMs, read);
    }
    return read;
  }

  readonly #readSource = Effect.fn("ModelCatalog.readSource")(function* (
    this: ModelCatalog,
    provider: AgentProvider,
    client: AgentClient,
    catalog: ProviderModelCatalog,
    current: () => boolean,
  ) {
    if (!catalog.source) return false;
    const result = yield* Effect.result(catalog.source(client, providerCheckTimeoutMs(5_000)));
    if (!current()) return false;
    if (Result.isFailure(result)) {
      logger.warn("A provider did not give the source of its models.", { provider });
      return false;
    }
    const { source, startSettings } = result.success;
    if (startSettings !== null) {
      const atStart = this.#startSettings.get(client);
      this.#startSettings.set(client, startSettings);
      if (atStart !== undefined && atStart !== startSettings) {
        logger.info("A provider's model settings changed while it ran.", { provider });
        yield* this.#options.startSettingsChanged(provider);
      }
    }
    if (!current()) return false;
    const before = this.#sources.get(provider) ?? null;
    if (source) this.#sources.set(provider, source);
    else this.#sources.delete(provider);
    return !isDeepStrictEqual(source, before);
  });

  readonly read = Effect.fn("ModelCatalog.read")(function* (
    this: ModelCatalog,
    client: AgentClient,
    catalog: ProviderModelCatalog = {},
    timeoutMs?: number,
  ) {
    const serverModels = new Map<string, ModelListResponse["data"][number]>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const response = yield* client.request(
        "model/list",
        { limit: 100, includeHidden: true, ...(cursor ? { cursor } : {}) },
        decodeModelListResponse,
        providerCheckTimeoutMs(timeoutMs ?? (catalog.slowList ? this.#options.requestTimeoutMs : 5_000)),
      );
      for (const item of response.data) {
        const id = item.model?.trim();
        if (!id) continue;
        if (!isAgentModel(id)) {
          logger.warn("A provider reported a model id that is not valid.", { provider: client.provider, id });
          continue;
        }
        serverModels.set(id, {
          ...item,
          model: id,
          ...(response.steersTurns ? { steersTurns: true } : {}),
          ...(response.hearsAudio ? { hearsAudio: true } : {}),
        });
      }
      cursor = catalog.paged ? response.nextCursor : undefined;
      if (cursor && cursors.has(cursor))
        return yield* providerFailure(new Error("Model discovery repeated a pagination cursor."));
      if (cursor) cursors.add(cursor);
    } while (cursor);
    const models: AgentModelOption[] = [];
    const metadata = MODEL_METADATA_FALLBACKS.get(client.provider);
    for (const server of serverModels.values()) {
      if (!server.model) continue;
      const fallback = metadata?.get(server.model);
      const efforts = (server?.supportedReasoningEfforts ?? [])
        .map((item) => item.reasoningEffort)
        .filter(isReasoningEffort);
      const name = modelDisplayName(
        catalog.modelName?.(server.model) || server.displayName?.trim() || fallback?.name || server.model,
      );
      models.push({
        provider: client.provider,
        id: server.model,
        name,
        description: fallback?.description ?? `${providerLabel(client.provider)} model discovered from the local CLI.`,
        defaultReasoningEffort: isReasoningEffort(server?.defaultReasoningEffort)
          ? server.defaultReasoningEffort
          : (fallback?.defaultReasoningEffort ?? "medium"),
        supportedReasoningEfforts: efforts.length ? efforts : (fallback?.supportedReasoningEfforts ?? ["medium"]),
        ...(server.reasoningEffortConfigurable === false ? { reasoningEffortConfigurable: false } : {}),
        ...(isOlderListing(server, serverModels) ? { listing: "older" as const } : {}),
        ...(server.hearsAudio ? { hearsAudio: true } : {}),
        ...catalog.modelFields?.(server),
      });
    }
    const keyModels = catalog.keyModels
      ? yield* catalog.keyModels(client, providerCheckTimeoutMs(5_000)).pipe(
          Effect.catch(() =>
            Effect.sync(() => {
              logger.warn("A provider did not list the models of its API key.", { provider: client.provider });
              return [];
            }),
          ),
        )
      : [];
    for (const keyModel of keyModels) {
      if (serverModels.has(keyModel.id)) continue;
      const fallback = metadata?.get(keyModel.id);
      models.push({
        provider: client.provider,
        id: keyModel.id,
        name: modelDisplayName(fallback?.name || keyModel.name),
        description: fallback?.description ?? `${providerLabel(client.provider)} model that the API key can use.`,
        defaultReasoningEffort: fallback?.defaultReasoningEffort ?? "medium",
        supportedReasoningEfforts:
          fallback?.supportedReasoningEfforts ?? (keyModel.reasoning ? ["low", "medium", "high"] : ["medium"]),
        ...(keyModel.reasoning ? {} : { reasoningEffortConfigurable: false }),
      });
    }
    const sorted = catalog.ownOrder ? models : orderProviderModels(client.provider, models);
    return {
      models: withPublicIds(catalog.thinkingVariantFirst ? thinkingVariantsFirst(sorted) : sorted),
      listed: serverModels.size,
    };
  });

  readonly refresh = Effect.fn("ModelCatalog.refresh")(function* (
    this: ModelCatalog,
    selected?: ReadonlySet<AgentProvider>,
  ) {
    const timeouts = new Map<AgentProvider, unknown>();
    const discovered = yield* Effect.forEach(
      selected ? BUILT_IN_PROVIDER_DRIVERS.filter(({ id }) => selected.has(id)) : BUILT_IN_PROVIDER_DRIVERS,
      ({ id: provider, catalog = {} }) =>
        Effect.gen({ self: this }, function* () {
          const previous = this.#byProvider.get(provider) ?? [];
          const client = this.#options.client(provider);
          const signedOut = this.#options.isSignedOut(provider);
          const listing = Symbol();
          this.#listing.set(provider, listing);
          const current = () => this.#listing.get(provider) === listing && this.#options.client(provider) === client;
          const publish = (models: AgentModelOption[]) => {
            if (current() && this.#setModels(provider, models)) this.#options.modelsChanged?.();
          };
          if (catalog.hiddenWhenSignedOut && signedOut && !client) {
            publish([]);
            return { provider, fresh: false, timedOut: false, failed: false };
          }
          if (!client) return { provider, fresh: false, timedOut: false, failed: false };
          const startedAt = performance.now();
          return yield* Effect.gen({ self: this }, function* () {
            const [{ models: sorted, listed }, sourceChanged] = yield* Effect.all(
              [
                this.#sharedRead(client, catalog).pipe(
                  Effect.tap(({ models, listed }) =>
                    Effect.sync(() => publish(catalog.fallback && listed === 0 ? catalog.fallback(previous) : models)),
                  ),
                ),
                this.#readSource(provider, client, catalog, current),
              ],
              { concurrency: "unbounded" },
            );
            if (!current()) return { provider, fresh: false, timedOut: false, failed: false };
            logger.info("A provider listed its models.", {
              provider,
              count: sorted.length,
              durationMs: Math.round(performance.now() - startedAt),
            });
            return {
              provider,
              fresh: !catalog.fallback || listed !== 0,
              timedOut: false,
              failed: false,
              sourceChanged,
            };
          }).pipe(
            Effect.catch((failure) => {
              if (!current()) return Effect.succeed({ provider, fresh: false, timedOut: false, failed: false });
              const timeout = isProviderTimeout(failure.cause);
              const timedOut = timeout && !catalog.slowList;
              if (timedOut) timeouts.set(provider, failure.cause);
              else this.#options.recordProviderError(provider, failure.cause);
              logger.warn("A provider did not list its models.", {
                provider,
                durationMs: Math.round(performance.now() - startedAt),
                timeout,
              });
              publish(catalog.fallback?.(previous) ?? previous);
              return Effect.succeed({
                provider,
                fresh: false,
                timedOut,
                failed: !timeout,
              });
            }),
          );
        }),
      { concurrency: "unbounded" },
    );
    return {
      fresh: new Set(discovered.filter((entry) => entry.fresh).map((entry) => entry.provider)),
      timedOut: timeouts,
      failed: new Set(discovered.filter((entry) => entry.failed).map((entry) => entry.provider)),
      sourceChanged: discovered.some((entry) => "sourceChanged" in entry && entry.sourceChanged),
    };
  });

  readonly relist = Effect.fn("ModelCatalog.relist")(function* (
    this: ModelCatalog,
    provider: AgentProvider,
    options: { quiet?: boolean; onQuietFailure?: () => void; onChanged?: () => void } = {},
  ) {
    const client = this.#options.client(provider);
    const catalog = BUILT_IN_PROVIDER_DRIVERS.find((driver) => driver.id === provider)?.catalog ?? {};
    if (!client) return false;
    const listing = Symbol();
    this.#listing.set(provider, listing);
    const current = () => this.#listing.get(provider) === listing && this.#options.client(provider) === client;
    const startedAt = performance.now();
    const result = yield* Effect.result(this.#sharedRead(client, catalog, this.#options.requestTimeoutMs));
    if (!current()) return false;
    const durationMs = Math.round(performance.now() - startedAt);
    if (Result.isFailure(result)) {
      if (!options.quiet) this.#options.recordProviderError(provider, result.failure.cause);
      else options.onQuietFailure?.();
      logger.warn("A provider did not list its models.", {
        provider,
        durationMs,
        timeout: isProviderTimeout(result.failure.cause),
      });
      return false;
    }
    const { models, listed } = result.success;
    logger.info("A provider listed its models.", { provider, count: models.length, durationMs });
    if ((catalog.fallback || options.quiet) && listed === 0) return false;
    const sourceChanged = yield* this.#readSource(provider, client, catalog, current);
    if (!current()) return false;
    if (this.#setModels(provider, models) || sourceChanged) options.onChanged?.();
    return true;
  });
}
