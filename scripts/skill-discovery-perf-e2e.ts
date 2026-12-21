import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { homeSkillRoot, listHomeSkills, skillFolderNames, userSkillFolderNames } from "../src/backend/home-skills";
import { listFolderSkills, listHomeFolderSkills } from "../src/main/skill-folder-discovery";

const out = resolve(import.meta.dirname, "../.openbot-build/skill-discovery-perf");
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(out, "home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
const root = join(home, ".agents", "skills");
assert.equal(homeSkillRoot(), root);

function writeSkill(slug: string, description: string, name = slug, folder = root) {
  const directory = join(folder, slug);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n${"Example text. ".repeat(600)}`,
  );
}

const names = Array.from({ length: 186 }, (_, index) => `tool-${String(index).padStart(3, "0")}`);
for (const slug of names) writeSkill(slug, `Read files with ${slug}.`);
const scan = () => Effect.runPromise(listHomeSkills());
const samples = [];
for (let pass = 0; pass < 13; pass++) {
  const start = performance.now();
  const skills = await scan();
  samples.push(performance.now() - start);
  assert.deepEqual(
    skills.map((skill) => skill.slug),
    names,
  );
  assert.equal(skills[0]?.description, "Read files with tool-000.");
}
const sorted = samples.slice(1).sort((a, b) => a - b);
const report = {
  count: names.length,
  firstMs: samples[0],
  medianMs: ((sorted[5] ?? 0) + (sorted[6] ?? 0)) / 2,
  samples,
};
writeSkill("tool-000", "Save files with tool-000.");
assert.equal((await scan())[0]?.description, "Save files with tool-000.");
writeSkill("tool-001", "Invalid name.", "bad");
assert.ok(!(await scan()).some((skill) => skill.slug === "tool-001"));
writeSkill("tool-001", "Fixed name.");
assert.equal((await scan())[1]?.description, "Fixed name.");
renameSync(join(root, "tool-001"), join(root, ".removed"));
assert.ok(!(await scan()).some((skill) => skill.slug === "tool-001"));
renameSync(join(root, ".removed"), join(root, "tool-001"));
writeSkill("tool-002", "x".repeat(256 * 1024));
assert.ok(!(await scan()).some((skill) => skill.slug === "tool-002"));
writeSkill("tool-002", "Restored.");
const visible = await Effect.runPromise(listHomeFolderSkills(new Set(["tool-000"])));
assert.equal(visible.length, names.length - 1);
assert.equal(visible[1]?.description, "Restored.");
assert.deepEqual([...(await Effect.runPromise(skillFolderNames(root)))], names);
const workspacePath = join(home, "workspace");
const folder = join(workspacePath, ".agents", "skills");
writeSkill("visible", "A workspace skill.", "visible", folder);
writeSkill("managed", "A managed skill.", "managed", folder);
writeFileSync(join(folder, "managed", ".openbot-managed.json"), "{}");
for (let i = 0; i < 200; i++) writeFileSync(join(folder, `example-${i}.txt`), "");
assert.deepEqual(await Effect.runPromise(userSkillFolderNames(folder)), ["visible"]);
const workspaceSkills = await Effect.runPromise(listFolderSkills({ provider: "codex", workspacePath }, new Set()));
assert.deepEqual(
  workspaceSkills.map((skill) => skill.slug),
  ["visible"],
);
assert.equal(workspaceSkills[0]?.problem, undefined);
rmSync(home, { recursive: true, force: true, maxRetries: 5 });
writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
process.stdout.write(`${JSON.stringify(report)}\n`);
