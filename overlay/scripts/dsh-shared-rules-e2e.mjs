import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { AcpAgentClient } from "../src/backend/acp-client.ts";
import { customAgentFlavor } from "../src/backend/acp-flavor.ts";
import { dshAgents } from "../src/backend/dsh-endpoints.ts";
import { runCauseEffect } from "../src/backend/effect-boundary.ts";
import { runTurn, startThread } from "./provider-fakes/host.ts";

const installed = resolve(process.argv[2]);
const actual = process.argv.includes("--installed-file");
const out = resolve(import.meta.dirname, "../.openbot-build/organization");
await mkdir(out, { recursive: true });
const folder = await mkdtemp(join(out, "dsh-"));
const harness = join(folder, "profiles");
const root = actual ? installed : join(folder, "OpenBot");
const privateHome = join(folder, "home");
const other = join(folder, "other project");
const nested = join(other, "src");
const local = join(folder, "workspace");
const primary = join(root, "AGENTS.md");
const skillRoot = join(privateHome, ".agents");
for (const path of [harness, join(skillRoot, "skills", "fixture-skill"), nested, join(other, ".git"), local])
  await mkdir(path, { recursive: true });
if (!actual) {
  await mkdir(root, { recursive: true });
  await writeFile(primary, "SYNTHETIC_SHARED_ALPHA");
}
await writeFile(join(other, "AGENTS.md"), "SYNTHETIC_PROJECT_ROOT");
await writeFile(join(nested, "AGENTS.md"), "SYNTHETIC_PROJECT_NESTED");
await writeFile(join(local, "AGENTS.md"), "SYNTHETIC_LOCAL_ONLY");
await writeFile(
  join(skillRoot, "skills", "fixture-skill", "SKILL.md"),
  "---\nname: fixture-skill\ndescription: Synthetic fixture skill\n---\nFixture",
);
const requests = [];
let expected = "";
const server = createServer(async (req, res) => {
  req.setEncoding("utf8");
  let body = "";
  for await (const chunk of req) body += chunk;
  const texts = [];
  JSON.parse(body, (_key, value) => {
    if (typeof value === "string") texts.push(value.replaceAll("\r\n", "\n"));
    return value;
  });
  const prompt = texts.join("\n");
  const matches = (needle) => prompt.split(needle).length - 1;
  requests.push({
    common: matches(expected),
    root: matches("SYNTHETIC_PROJECT_ROOT"),
    nested: matches("SYNTHETIC_PROJECT_NESTED"),
    local: matches("SYNTHETIC_LOCAL_ONLY"),
    old: matches("SYNTHETIC_SHARED_ALPHA"),
    skill: prompt.includes("fixture-skill"),
  });
  const event = {
    id: "fixture",
    created: 1,
    model: "fixture",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }],
  };
  const done = {
    ...event,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end(`data: ${JSON.stringify(event)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`);
});
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const config = {
  id: "rules-test",
  name: "Local rules fixture",
  baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
  harness: "acp",
  apiKey: "fixture",
  headers: [],
  models: [{ id: "fixture", name: "Fixture", contextWindow: 128000, maxOutput: 1024 }],
};
Object.assign(process.env, {
  OPENBOT_LOCAL_ROOT: root,
  OPENBOT_LOCAL_DSH_HOME: harness,
  DSH_AGENTS_HOME: skillRoot,
  USERPROFILE: privateHome,
  HOME: privateHome,
});
const result = [];
async function test(cwd, stage) {
  const [candidate] = dshAgents([config], []);
  const env = Object.fromEntries(candidate.env.map((e) => [e.name, e.value]));
  assert.equal(env.DSH_AGENTS_HOME, root);
  assert.ok(env.DSH_HOME.startsWith(harness));
  assert.equal(process.env.DSH_AGENTS_HOME, skillRoot);
  const patch = JSON.parse(await readFile(candidate.args.at(-1), "utf8"));
  assert.equal(patch.find((row) => row.id === "skill-filesystem").config.agentsHome, skillRoot);
  const command = join(installed, "node.exe");
  const argv = [
    join(installed, "dsh", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js"),
    ...candidate.args.slice(1),
  ];
  if (actual) {
    assert.equal(command, candidate.command);
    assert.deepEqual(argv, candidate.args);
  }
  expected = (await readFile(primary, "utf8")).trim().replaceAll("\r\n", "\n");
  assert.ok(expected.length);
  const start = requests.length;
  const client = new AcpAgentClient({ executable: command, version: "", source: "system" }, 30000, {
    provider: "acp",
    flavor: customAgentFlavor(command),
    argv,
    env: {
      ...env,
      HOME: privateHome,
      USERPROFILE: privateHome,
      APPDATA: join(privateHome, "Roaming"),
      LOCALAPPDATA: join(privateHome, "Local"),
      NO_PROXY: "localhost,127.0.0.1",
    },
    discoveryCwd: () => cwd,
    allowNoModels: true,
    mcpServers: () => [],
    signInMessage: "Local fixture",
  });
  try {
    client.start();
    await runCauseEffect(client.request("initialize", {}, (value) => value));
    const model = JSON.stringify(["obendpoint", "fixture"]);
    const thread = await startThread(client, { cwd, model });
    const turn = await runTurn(client, thread, { model, text: "Return OK.", timeoutMs: 35000 });
    assert.equal(turn.status, "completed");
    assert.ok(turn.reply.includes("OK"));
    const calls = requests.slice(start);
    assert.ok(calls.length > 0);
    const main = calls.find((r) => r.root || r.local);
    assert.ok(main);
    assert.equal(main.common, 1);
    assert.equal(main.root, cwd === local ? 0 : 1);
    assert.equal(main.nested, cwd === nested ? 1 : 0);
    assert.equal(main.local, cwd === local ? 1 : 0);
    assert.equal(main.skill, true);
    if (stage === "edit") assert.equal(main.old, 0);
    result.push({ stage, ...main });
  } finally {
    await runCauseEffect(client.stop());
  }
}
try {
  process.env.OPENBOT_DEV_ORGANIZATION = "0";
  assert.ok(!dshAgents([config], [])[0].env.some((entry) => entry.name === "DSH_AGENTS_HOME"));
  process.env.OPENBOT_DEV_ORGANIZATION = "1";
  assert.equal(
    dshAgents(
      [
        { ...config, harness: "pi" },
        { ...config, harness: "opencode" },
      ],
      [],
    ).length,
    0,
  );
  await test(local, "workspace");
  await test(nested, "external");
  if (!actual) {
    await writeFile(primary, "SYNTHETIC_SHARED_BRAVO");
    await test(other, "edit");
  }
  await writeFile(
    join(out, actual ? "dsh-install-file.json" : "dsh-fixture.json"),
    JSON.stringify({ actual, loopback: true, result }, null, 2),
  );
  process.stdout.write(JSON.stringify(result));
} finally {
  server.closeAllConnections();
  server.close();
  if (!result.length) process.stderr.write(JSON.stringify({ requests }));
}
