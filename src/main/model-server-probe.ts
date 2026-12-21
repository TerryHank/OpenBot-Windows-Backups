import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import type {
  CustomProviderHeader,
  CustomProviderInputKind,
  DetectedModel,
  ModelEffortResult,
  TestModelEffortInput,
} from "@openbot/contracts/ipc";
import {
  CUSTOM_PROVIDER_INPUT_KINDS,
  CUSTOM_PROVIDER_REASONING_EFFORTS,
  isCustomProviderContextWindow,
  isCustomProviderMaxOutput,
  PROVIDER_DETECTION_LIMITS,
} from "@openbot/contracts/ipc";
import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { sourceText } from "@openbot/i18n/source";
import { Context, Effect, Layer, Schema } from "effect";
import { readLimitedBody } from "../backend/limited-body";
import modelHints from "./provider-model-hints.json" with { type: "json" };

const MODEL_LIST_BODY_LIMIT = 1024 * 1024;

interface ModelServerTarget {
  baseUrl: string;
  apiKey: string | null;
  headers: readonly CustomProviderHeader[];
}

function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "?";
  }
}

function modelsUrl(baseUrl: string): URL {
  const url = new URL(baseUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/models`;
  return url;
}

class ModelServerUnavailable extends Schema.TaggedError<ModelServerUnavailable>()("ModelServerUnavailable", {
  message: Schema.String,
}) {}

class ModelServerTimeout extends Schema.TaggedError<ModelServerTimeout>()("ModelServerTimeout", {
  message: Schema.String,
}) {}

class ModelServerRejected extends Schema.TaggedError<ModelServerRejected>()("ModelServerRejected", {
  message: Schema.String,
}) {}

class InvalidModelList extends Schema.TaggedError<InvalidModelList>()("InvalidModelList", {
  message: Schema.String,
}) {}

class ModelListTooLarge extends Schema.TaggedError<ModelListTooLarge>()("ModelListTooLarge", {
  message: Schema.String,
}) {}

export type ProbeError =
  | ModelServerUnavailable
  | ModelServerTimeout
  | ModelServerRejected
  | InvalidModelList
  | ModelListTooLarge;

const ModelListEnvelope = Schema.Struct({ data: Schema.Array(Schema.Unknown) });

export const probeModels = Effect.fn("ModelServerProbe.probe")(function* (
  target: ModelServerTarget,
  timeoutMs: number,
): Effect.fn.Return<DetectedModel[], ProbeError> {
  const host = hostOf(target.baseUrl);
  const url = yield* Effect.try({
    try: () => modelsUrl(target.baseUrl),
    catch: () => new ModelServerRejected({ message: sourceText("error.provider.baseUrlInvalid") }),
  });
  const headers = new Headers({ Accept: "application/json" });
  for (const header of target.headers) headers.set(header.name, header.value);
  if (target.apiKey) headers.set("Authorization", `Bearer ${target.apiKey}`);
  const unavailable = () =>
    new ModelServerUnavailable({ message: sourceText("error.provider.discoveryUnreachable", { host }) });
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => new AbortController()),
    (controller) =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () => fetch(url, { method: "GET", headers, redirect: "manual", signal: controller.signal }),
          catch: unavailable,
        });
        if (response.status >= 300 && response.status < 400) {
          return yield* new ModelServerRejected({ message: sourceText("error.provider.discoveryRedirect", { host }) });
        }
        if (response.status === 401 || response.status === 403) {
          return yield* new ModelServerRejected({ message: sourceText("error.provider.discoveryRefused", { host }) });
        }
        if (!response.ok) {
          return yield* new ModelServerRejected({
            message: sourceText("error.provider.discoveryHttp", { host, status: String(response.status) }),
          });
        }
        const text = yield* readLimited(response, host);
        const parsed = yield* Effect.try({
          try: (): unknown => JSON.parse(text),
          catch: () => new InvalidModelList({ message: sourceText("error.provider.discoveryInvalid", { host }) }),
        });
        const envelope = yield* Schema.decodeUnknownEffect(ModelListEnvelope)(parsed).pipe(
          Effect.mapError(
            () => new InvalidModelList({ message: sourceText("error.provider.discoveryInvalid", { host }) }),
          ),
        );
        return parseModelList(envelope.data, url);
      }).pipe(
        Effect.timeoutOrElse({
          duration: timeoutMs,
          orElse: () =>
            Effect.fail(new ModelServerTimeout({ message: sourceText("error.provider.discoveryTimeout", { host }) })),
        }),
      ),
    (controller) => Effect.sync(() => controller.abort()),
  );
});

export class ModelServerProbe extends Context.Service<
  ModelServerProbe,
  {
    probe(target: ModelServerTarget, timeoutMs: number): Effect.Effect<DetectedModel[], ProbeError>;
  }
>()("openbot/main/ModelServerProbe") {
  static readonly layer = Layer.succeed(ModelServerProbe, { probe: probeModels });
}

const readLimited = Effect.fn("ModelServerProbe.readLimited")(function* (response: Response, host: string) {
  const body = yield* readLimitedBody(response, MODEL_LIST_BODY_LIMIT, (reason) =>
    reason === "too-large"
      ? new ModelListTooLarge({ message: sourceText("error.provider.discoveryTooLarge", { host }) })
      : new ModelServerUnavailable({ message: sourceText("error.provider.discoveryUnreachable", { host }) }),
  );
  return body.toString("utf8");
});

function classifyEffort(status: number, body: unknown, level: TestModelEffortInput["effort"]): ModelEffortResult {
  if (!isDynamicRecord(body)) return "uncertain";
  if (status === 400 || status === 422) {
    const error = providerModelRecord(body.error);
    const detail = Array.isArray(body.detail)
      ? body.detail
          .map((item) => {
            const part = providerModelRecord(item);
            return [part.msg, Array.isArray(part.loc) ? part.loc.join(".") : ""].filter(isString).join(" ");
          })
          .join(" ")
      : body.detail;
    const message = [error.param, error.message, error.code, body.error, body.message, detail]
      .filter(isString)
      .join(" ");
    if (
      /reasoning[._\s-]*effort|推理强度|推理档位/iu.test(message) &&
      /invalid|unsupported|not supported|does not support|must be|one of|not permitted|allowed|should be|unknown|unrecognized|不支持|无效|不合法|必须|可选/iu.test(
        message,
      )
    ) {
      if (
        /unknown (?:field|parameter)|unrecognized (?:field|parameter|request argument)|extra inputs are not permitted|unexpected keyword/iu.test(
          message,
        )
      )
        return "uncertain";
      return "rejected";
    }
    return "uncertain";
  }
  if (status !== 200 || body.error || level === "control" || !Array.isArray(body.choices)) return "uncertain";
  const choice = providerModelRecord(body.choices[0]);
  const response = providerModelRecord(choice.message);
  const echoed = body.reasoning_effort ?? providerModelRecord(body.reasoning).effort;
  if (echoed !== undefined && echoed !== level) return "uncertain";
  if (response.role !== "assistant" || response.refusal || choice.finish_reason === "content_filter")
    return "uncertain";
  return [response.content, response.reasoning_content, response.reasoning].some(
    (value) => isString(value) && value.trim(),
  ) ||
    (choice.finish_reason === "length" && Number(providerModelRecord(body.usage).completion_tokens) > 0)
    ? "accepted"
    : "uncertain";
}

export const probeModelEffort = Effect.fn("ModelServerProbe.testEffort")(function* (
  input: TestModelEffortInput,
): Effect.fn.Return<ModelEffortResult> {
  const attempt = Effect.gen(function* (): Effect.fn.Return<ModelEffortResult, ProbeError | "unavailable"> {
    const response = yield* Effect.tryPromise({
      try: (signal) => {
        const url = new URL(input.baseUrl);
        url.pathname = `${url.pathname.replace(/\/+$/u, "")}/chat/completions`;
        const headers = new Headers();
        for (const header of input.headers) headers.set(header.name, header.value);
        if (input.apiKey) headers.set("Authorization", `Bearer ${input.apiKey}`);
        headers.set("Content-Type", "application/json");
        headers.set("Accept", "application/json");
        return fetch(url, {
          method: "POST",
          headers,
          redirect: "error",
          credentials: "omit",
          signal,
          body: JSON.stringify({
            model: input.model,
            messages: [{ role: "user", content: "Reply OK." }],
            max_tokens: 16,
            stream: false,
            reasoning_effort: input.effort === "control" ? "openbot_invalid_effort" : input.effort,
          }),
        });
      },
      catch: () => "unavailable" as const,
    });
    try {
      if (response.status === 401 || response.status === 403) return "auth";
      if (response.status === 429) return "limited";
      if (![200, 400, 422].includes(response.status)) return "unavailable";
      const text = yield* readLimited(response, hostOf(input.baseUrl));
      return yield* Effect.try({
        try: () => classifyEffort(response.status, JSON.parse(text), input.effort),
        catch: () => "unavailable" as const,
      });
    } finally {
      if (!response.bodyUsed)
        yield* Effect.promise(() => response.body?.cancel().catch(() => undefined) ?? Promise.resolve());
    }
  });
  return yield* attempt.pipe(
    Effect.catch(() => Effect.succeed("unavailable" as const)),
    Effect.timeoutOrElse({ duration: 12000, orElse: () => Effect.succeed("timeout" as const) }),
  );
});

function parseModelList(entries: readonly unknown[], url: URL): DetectedModel[] {
  const seen = new Set<string>();
  const models: DetectedModel[] = [];
  for (const entry of entries) {
    if (models.length >= PROVIDER_DETECTION_LIMITS.models) break;
    if (!isDynamicRecord(entry) || !isString(entry.id)) continue;
    const id = entry.id.trim();
    if (!id || id.length > INPUT_LIMITS.identifier || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, ...modelDetails(entry, url, id) });
  }
  return models;
}

const LISTED_INPUT_KINDS: ReadonlyMap<string, CustomProviderInputKind> = new Map([
  ["image", "image"],
  ["images", "image"],
  ["image_url", "image"],
  ["input_image", "image"],
  ["vision", "image"],
  ["image/*", "image"],
  ["pdf", "pdf"],
  ["application/pdf", "pdf"],
  ["file", "pdf"],
]);

function providerModelRecord(value: unknown): DynamicRecord {
  return isDynamicRecord(value) ? value : {};
}

function declaredEffortList(value: unknown): string[] | undefined {
  if (isString(value) && /[,|]/.test(value)) {
    return value.split(/[,|]/).map((item) => item.trim().toLowerCase());
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const entry = providerModelRecord(item);
      if (entry.supported === false) return [];
      const label = isString(item)
        ? item
        : (entry.reasoningEffort ?? entry.effort ?? entry.id ?? entry.value ?? entry.name);
      return isString(label) ? [label.trim().toLowerCase()] : [];
    });
  }
  if (!isDynamicRecord(value)) return undefined;
  if (value.supported === false || value.enabled === false) return [];
  const choices = [
    value.enum,
    value.values,
    value.levels,
    value.supported_efforts,
    value.supported_values,
    value.allowed_values,
    value.allowedValues,
    value.options,
  ].find(Array.isArray);
  if (choices) return declaredEffortList(choices);
  if (!CUSTOM_PROVIDER_REASONING_EFFORTS.some((effort) => Object.hasOwn(value, effort))) return undefined;
  return CUSTOM_PROVIDER_REASONING_EFFORTS.filter((effort) => {
    const flag = value[effort];
    return flag === true || providerModelRecord(flag).supported === true;
  });
}

const modelHintTable: Readonly<Record<string, DynamicRecord>> = modelHints.models;

function modelHintFor(entry: DynamicRecord, id: string): DynamicRecord {
  for (const candidate of [id, entry.canonical_slug, entry.base_model, entry.model_id, entry.root]) {
    if (!isString(candidate)) continue;
    const key = candidate.trim().toLowerCase();
    for (const name of [key, key.slice(key.lastIndexOf("/") + 1)]) {
      if (Object.hasOwn(modelHintTable, name)) return modelHintTable[name] ?? {};
    }
  }
  return {};
}

function documentedEfforts(url: URL, id: string, hint: DynamicRecord): string[] {
  const model = id.toLowerCase();
  const name = model.slice(model.lastIndexOf("/") + 1);
  if (url.origin === "https://api.scnet.cn" && url.pathname === "/api/llm/v1/models") {
    if (/^deepseek-v4(?:\.\d+)?-(?:flash|pro)(?:-\d{4,8})?$/.test(name)) return ["high", "max"];
  }
  if (
    url.origin === "https://api-maas.teleai.com.cn" &&
    ["xing4.1-preview", "xing4.0-29b-a4b", "telechat3-438b-a24b"].includes(name)
  )
    return [];
  if (url.origin === "https://api.deepseek.com" && /^\/(?:v1\/)?models$/.test(url.pathname)) {
    if (["deepseek-flash", "deepseek-v4-pro"].includes(model)) return ["none", "low", "high", "max"];
  }
  if (url.origin === "https://api.openai.com" && url.pathname === "/v1/models" && model === "gpt-5.2")
    return ["none", "low", "medium", "high", "xhigh"];
  if (/^deepseek-v4\.1-flash(?:-1214|-1017)?$/.test(name) || name === "glm-5.3-flash") return ["low", "high", "max"];
  if (
    url.origin === "https://api.dl.new" &&
    url.pathname === "/v1/models" &&
    model === "deepseek/deepseek-v4.1-flash-ultrafast"
  )
    return ["low", "high", "max"];
  return declaredEffortList(hint.reasoningEfforts) ?? [];
}

function discoverEfforts(entry: DynamicRecord) {
  const capabilities = providerModelRecord(entry.capabilities);
  const reasoning = providerModelRecord(entry.reasoning);
  const ability = providerModelRecord(capabilities.reasoning);
  const thinking = providerModelRecord(entry.thinking);
  const metadata = providerModelRecord(entry.metadata);
  const declared = providerModelRecord(entry.supported_parameters);
  if (
    entry.reasoning === false ||
    reasoning.supported === false ||
    reasoning.enabled === false ||
    capabilities.reasoning === false ||
    ability.supported === false ||
    capabilities.effort === false ||
    entry.reasoning_effort === false ||
    entry.supports_reasoning === false ||
    entry.thinking === false ||
    thinking.supported === false ||
    thinking.enabled === false ||
    entry.supportsReasoningEffort === false ||
    declared.reasoning_effort === false ||
    declared.reasoning === false ||
    capabilities.reasoning_effort === false ||
    entry.supports_reasoning_effort === false ||
    providerModelRecord(capabilities.effort).supported === false ||
    providerModelRecord(entry.compat).supportsReasoningEffort === false
  )
    return [];
  const parameters = providerModelRecord(entry.parameters);
  const properties = providerModelRecord(parameters.properties);
  const declaredParameter = Array.isArray(entry.supported_parameters)
    ? entry.supported_parameters.find(
        (param) => isDynamicRecord(param) && (param.name === "reasoning_effort" || param.name === "reasoning.effort"),
      )
    : undefined;
  const candidates = [
    reasoning.supported_efforts,
    entry.reasoning_efforts,
    entry.supported_reasoning_efforts,
    entry.supported_reasoning_levels,
    entry.supportedReasoningLevels,
    entry.supported_reasoning_effort,
    entry.reasoningEffortLevels,
    entry.reasoningEffort,
    entry.reasoning_levels,
    entry.thinking_levels,
    entry.thinkingLevels,
    thinking.levels,
    thinking.supported_levels,
    metadata.reasoning_efforts,
    metadata.supported_reasoning_efforts,
    entry.reasoning_effort_levels,
    entry.supportedThinkingLevels,
    entry.supported_thinking_levels,
    entry.supportedReasoningEfforts,
    entry.reasoningEfforts,
    entry.reasoning_effort_options,
    entry.supported_efforts,
    capabilities.effort,
    capabilities.reasoning_effort,
    capabilities.reasoning_efforts,
    capabilities.reasoningEfforts,
    capabilities.thinking_levels,
    capabilities.reasoning_levels,
    ability.supported_efforts,
    ability.effort,
    ability.efforts,
    ability.levels,
    reasoning.efforts,
    reasoning.levels,
    reasoning.effort,
    declaredParameter,
    providerModelRecord(declaredParameter).schema,
    effortSchema(declared),
    effortSchema(providerModelRecord(providerModelRecord(entry.request_schema).properties)),
    effortSchema(properties),
    effortSchema(parameters),
    entry.reasoning_effort,
  ];
  for (const value of candidates) {
    const list = declaredEffortList(value);
    if (list !== undefined) return CUSTOM_PROVIDER_REASONING_EFFORTS.filter((effort) => list.includes(effort));
  }
  const map = entry.thinkingLevelMap ?? entry.thinking_level_map;
  if (isDynamicRecord(map)) {
    const mapped = Object.values(map).filter(isString);
    return CUSTOM_PROVIDER_REASONING_EFFORTS.filter((effort) => mapped.includes(effort));
  }
  if (
    Array.isArray(entry.supported_parameters) &&
    entry.supported_parameters.every(isString) &&
    !entry.supported_parameters.some((field) => ["reasoning_effort", "reasoning", "reasoning.effort"].includes(field))
  )
    return [];
  return undefined;
}

function effortSchema(fields: DynamicRecord): string[] | undefined {
  return declaredEffortList(
    fields.reasoning_effort ?? providerModelRecord(providerModelRecord(fields.reasoning).properties).effort,
  );
}

function declaredTokenCount(value: unknown) {
  if (!isString(value)) return value;
  const digits = value.trim();
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(digits) ? Number(digits.replaceAll(",", "")) : undefined;
}

function declaredModalities(value: unknown): string[] | undefined {
  const values = Array.isArray(value) ? value : isString(value) ? value.split(/[,|+\s]+/u) : undefined;
  if (!values) return undefined;
  const labels = values.flatMap((item) => {
    const field = providerModelRecord(item);
    const label = isString(item) ? item : (field.type ?? field.name ?? field.modality);
    if (!isString(label) || field.supported === false || field.enabled === false) return [];
    const name = label.trim().toLowerCase();
    return name === "text" || LISTED_INPUT_KINDS.has(name) || name.startsWith("image/")
      ? [name.startsWith("image/") ? "image" : name]
      : [];
  });
  return labels.length || values.length === 0 ? labels : undefined;
}

function modelDetails(entry: DynamicRecord, url: URL, id: string): Omit<DetectedModel, "id"> {
  const modelId = url.origin === "https://oathbreaker.ai" ? id.replace(/^oathbreaker-/i, "") : id;
  const hint = modelHintFor(entry, modelId);
  const limit = isDynamicRecord(entry.limit) ? entry.limit : {};
  const topProvider = isDynamicRecord(entry.top_provider) ? entry.top_provider : {};
  const capabilities = providerModelRecord(entry.capabilities);
  const limits = providerModelRecord(entry.limits);
  const metadata = providerModelRecord(entry.metadata);
  const info = providerModelRecord(entry.model_info);
  const arch = providerModelRecord(entry.architecture);
  const inputMap = providerModelRecord(entry.inputs);
  const contextWindow = [
    limit.context,
    limits.context,
    limits.context_window,
    limits.context_length,
    entry.context_length,
    entry.max_model_len,
    entry.context_window,
    entry.contextWindow,
    entry.max_context_length,
    entry.max_input_tokens,
    entry.inputTokenLimit,
    entry.max_context_window,
    entry.contextLength,
    entry.context_window_size,
    entry.max_context_tokens,
    entry.maxContextLength,
    entry.input_token_limit,
    entry.maxInputTokens,
    capabilities.context_window,
    metadata.context_length,
    metadata.context_window,
    info.max_input_tokens,
    info.context_window,
    topProvider.context_length,
    hint.contextWindow,
  ]
    .map(declaredTokenCount)
    .find(isCustomProviderContextWindow);
  const maxOutput = [
    limit.output,
    limits.output,
    limits.max_output_tokens,
    limits.max_completion_tokens,
    topProvider.max_completion_tokens,
    entry.max_output_tokens,
    entry.max_completion_tokens,
    entry.outputTokenLimit,
    entry.maxOutputTokens,
    entry.maxOutput,
    entry.max_output,
    entry.output_token_limit,
    entry.maxCompletionTokens,
    entry.max_output_length,
    capabilities.max_output_tokens,
    metadata.max_output_tokens,
    metadata.max_completion_tokens,
    info.max_output_tokens,
    entry.max_tokens,
    hint.maxOutput,
  ]
    .map(declaredTokenCount)
    .find(isCustomProviderMaxOutput);
  const modalities = [
    isDynamicRecord(entry.modalities) ? entry.modalities.input : undefined,
    arch.input_modalities,
    entry.input_modalities,
    entry.inputModalities,
    entry.supported_input_modalities,
    entry.input_types,
    capabilities.input_modalities,
    capabilities.inputs,
    metadata.input_modalities,
    info.input_modalities,
    entry.input,
    entry.inputs,
    Array.isArray(entry.modalities) ? entry.modalities : undefined,
    isString(arch.modality) ? arch.modality.split("->")[0] : undefined,
    hint.inputs,
  ]
    .map(declaredModalities)
    .find((value) => value !== undefined);
  const image =
    capabilities.image_input ??
    capabilities.vision ??
    entry.supports_vision ??
    entry.supports_image_input ??
    entry.supports_images ??
    entry.supportsVision ??
    capabilities.image ??
    capabilities.supports_vision ??
    info.supports_vision ??
    metadata.supports_vision ??
    inputMap.image ??
    entry.vision;
  const pdf =
    capabilities.pdf_input ?? entry.supports_pdf_input ?? entry.supports_pdf ?? capabilities.pdf ?? inputMap.pdf;
  const inputs = CUSTOM_PROVIDER_INPUT_KINDS.filter((kind) => {
    const flag = kind === "image" ? image : pdf;
    const supported = isDynamicRecord(flag) ? (flag.supported ?? flag.enabled) : flag;
    if (typeof supported === "boolean") return supported;
    return modalities?.some((name) => LISTED_INPUT_KINDS.get(name) === kind);
  });
  const declared = discoverEfforts(entry);
  const suggested = declared ?? documentedEfforts(url, modelId, hint);
  const reasoningEfforts = CUSTOM_PROVIDER_REASONING_EFFORTS.filter((effort) => suggested.includes(effort));
  return {
    ...(inputs.length ||
    modalities ||
    image === false ||
    providerModelRecord(image).supported === false ||
    providerModelRecord(image).enabled === false ||
    pdf === false
      ? { inputs }
      : {}),
    ...(reasoningEfforts.length > 0 ? { reasoningEfforts } : {}),
    ...(declared === undefined && reasoningEfforts.length > 0 ? { effortHint: true } : {}),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(contextWindow !== undefined && maxOutput !== undefined && maxOutput < contextWindow ? { maxOutput } : {}),
  };
}
