import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const packagePath = resolve(process.argv[2] ?? "local-windows/dsh/node_modules/@earendil-works/pi-ai");
const info = JSON.parse(await readFile(join(packagePath, "package.json"), "utf8"));
assert.equal(info.name, "@earendil-works/pi-ai");
assert.equal(info.license, "MIT");
const { MODELS } = await import(pathToFileURL(join(packagePath, "dist/models.generated.js")).href);
const groups = new Map();
const levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const records = Object.values(MODELS).flatMap(Object.values);
for (const model of records) {
  if (!model.id || typeof model.id !== "string" || model.type === "image") continue;
  const id = model.id.toLowerCase().trim();
  const bare = id.split("/").at(-1);
  if (!bare || !/[a-z]/.test(bare) || !/[0-9]/.test(bare)) continue;
  const mapped = Object.values(model.thinkingLevelMap ?? {}).filter((level) => typeof level === "string");
  const offered =
    model.reasoning === false
      ? []
      : model.compat?.supportsReasoningEffort === false || !mapped.length
        ? undefined
        : levels.filter((level) => mapped.includes(level));
  const image = Array.isArray(model.input) ? model.input.includes("image") : undefined;
  const identifiers = new Set([id, bare]);
  for (const key of identifiers) {
    const rows = groups.get(key) ?? [];
    rows.push({ offered, image, context: model.contextWindow, output: model.maxTokens });
    groups.set(key, rows);
  }
}
const hints = {};
for (const key of [...groups.keys()].sort()) {
  const rows = groups.get(key);
  const offered = rows.map((row) => row.offered).filter((value) => value !== undefined);
  const common = offered.length ? levels.filter((level) => offered.every((values) => values.includes(level))) : [];
  const positive = common.some((level) => level !== "none");
  const limits = (name) => {
    const values = rows.map((row) => row[name]).filter((value) => Number.isSafeInteger(value) && value > 0);
    return values.length ? Math.min(...values) : undefined;
  };
  const image = rows.every((row) => row.image === true);
  const context = limits("context");
  const output = limits("output");
  if (!positive && !image && !context) continue;
  hints[key] = {
    ...(positive ? { reasoningEfforts: common } : {}),
    ...(image ? { inputs: ["image"] } : {}),
    ...(context ? { contextWindow: context } : {}),
    ...(output && output < context ? { maxOutput: output } : {}),
  };
}
const lines = Object.entries(hints).map(([key, value]) => `    ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
const result = {
  source: `${info.name}@${info.version}`,
  license: "MIT",
  url: `https://github.com/earendil-works/pi/blob/v${info.version}/LICENSE`,
  records: records.length,
};
const output = resolve(process.argv[3] ?? "src/main/provider-model-hints.json");
await writeFile(
  output,
  `${JSON.stringify(result, null, 2).slice(0, -2)},\n  "models": {\n${lines.join(",\n")}\n  }\n}\n`,
);
console.log({
  ...result,
  identifiers: lines.length,
  reasoning: Object.values(hints).filter((v) => v.reasoningEfforts).length,
});
