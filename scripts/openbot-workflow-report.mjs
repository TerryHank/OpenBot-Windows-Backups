import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const folder = resolve(import.meta.dirname, "../.openbot-build/speed-target");
const read = async (name) => JSON.parse(await readFile(join(folder, `${name}.json`), "utf8"));
const target = 100;
const summary = [];
const testCases = [
  ["firstMenuMs", "Start to first menu", ["cold"]],
  ["panelMs", "Provider rows and search", ["cold", "warm"]],
  ["providersMs", "Provider settings, search and details", ["cold", "warm"]],
  ["chatMs", "Open a chat", ["cold", "warm"]],
  ["firstVisibleMs", "First visible reply", ["cold", "warm"]],
  ["replyMs", "Complete reply", ["cold", "warm"]],
  ["connectMs", "Connect 23 tools", ["cold"]],
  ["toolCheckMs", "Check all 23 tools", ["cold", "warm"]],
  ["historyAndSettingsMs", "History search and settings", ["cold", "warm"]],
  ["totalMs", "Complete sequence", ["cold", "warm", "combined"]],
];
for (const source of ["final", "electron", "disk"]) {
  const { hashes, scope, rounds, samples } = await read(`${source}-workflow`);
  assert.ok(rounds >= 10 && samples.length === rounds * 4);
  assert.notEqual(hashes.installed, hashes.candidate);
  for (const sample of samples) assert.equal(sample.readOnlyCalls, 23);
  for (const version of ["installed", "candidate"])
    for (const mode of ["cold", "warm"]) {
      const set = samples.filter((row) => row.version === version && row.mode === mode);
      assert.equal(new Set(set.map((row) => row.round)).size, rounds);
    }
  const rows = [];
  for (const [metric, operation, modes] of testCases)
    for (const mode of modes) {
      const measurement = (version) => {
        const values = samples
          .filter((row) => row.version === version && (mode === "combined" || mode === row.mode))
          .map((row) => row[metric]);
        assert.equal(values.length, rounds * (mode === "combined" ? 2 : 1));
        assert.ok(values.every((ms) => Number.isFinite(ms) && ms > 0));
        return { mean: values.reduce((sum, value) => sum + value, 0) / values.length, max: Math.max(...values) };
      };
      const { mean: baseline, max: baselineMax } = measurement("installed");
      const { mean: candidate, max: candidateMax } = measurement("candidate");
      rows.push({
        operation,
        metric,
        mode,
        baseline,
        candidate,
        baselineMax,
        candidateMax,
        limitMs: baseline / target,
        speedup: baseline / candidate,
        meetsTarget: candidate <= baseline / target,
      });
    }
  summary.push({ source, scope, rounds, hashes, rows });
}
assert.deepEqual(summary[0].hashes, summary[1].hashes);
assert.deepEqual(summary[0].hashes, summary[2].hashes);
const original = await read("scale-before");
const current = await read("scale");
assert.equal(original.length, current.length);
const catalog = current.map((entry, i) => {
  const previous = original[i];
  assert.equal(previous.signature, entry.signature);
  assert.equal(previous.count, entry.count);
  return { models: entry.count, before: previous.mean, after: entry.mean, speedup: previous.mean / entry.mean };
});
const report = {
  target,
  summary,
  catalog,
  scope: "Local comparisons only. These tests use the preview backend and loopback services.",
  localTargetMet: summary.every((test) => test.rows.every((row) => row.meetsTarget)),
  pendingLiveMeasurements: [
    "Desktop to usable workspace",
    "Provider verification",
    "Endpoint save",
    "Real first token and full answer",
    "All external tools",
    "Peak main loop delay",
    "Complete live workflow",
  ],
};
await writeFile(join(folder, "performance.json"), JSON.stringify(report, null, 2));
for (const test of summary)
  console.log(test.source, test.rows.filter((row) => row.meetsTarget).length, test.rows.length);
