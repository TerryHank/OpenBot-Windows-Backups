import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { AcpAgentClient } from "../src/backend/acp-client.ts";
import { OPENCODE_ACP_FLAVOR } from "../src/backend/acp-flavor-opencode.ts";
import { runCauseEffect } from "../src/backend/effect-boundary.ts";
import { runTurn, startThread } from "./provider-fakes/host.ts";

const out = resolve(import.meta.dirname, "../.openbot-build/shared-rules");
await mkdir(out, { recursive: true });
const folder = await mkdtemp(join(out, "fixture-"));
const beta = process.argv.includes("--organization");
const betaHome = join(out, "../organization/test-profile/home");
const installation = join(folder, "installation");
const root = beta ? resolve(process.argv[2], "../../../..") : installation;
const home = join(installation, "profile", "home");
const settings = join(home, ".pi", "agent");
const managed = join(home, "OpenBot", "Agents", "fixture");
const external = join(folder, "external project");
const config = join(home, ".config", "opencode");
for (const dir of [join(settings, "extensions"), managed, external, config]) await mkdir(dir, { recursive: true });
const shared = join(root, "AGENTS.md");
if (!beta) await writeFile(shared, "SHARED_RULE_ONE");
const expected = (await readFile(shared, "utf8")).trim().replaceAll("\r\n", "\n");
assert.ok(expected.length > 0);
await writeFile(join(settings, "AGENTS.md"), "USER_RULE");
for (const project of [managed, external]) await writeFile(join(project, "AGENTS.md"), "PROJECT_RULE");
await copyFile(
  beta
    ? join(betaHome, ".pi/agent/extensions/openbot-context.ts")
    : resolve(import.meta.dirname, "../local-windows/openbot-context.ts"),
  join(settings, "extensions", "openbot-context.ts"),
);
const requests = [];
const server = createServer(async (req, res) => {
  req.setEncoding("utf8");
  let text = "";
  for await (const chunk of req) text += chunk;
  const values = [];
  JSON.parse(text, (_key, value) => {
    if (typeof value === "string") values.push(value.replaceAll("\r\n", "\n"));
    return value;
  });
  requests.push({
    first: values.join("\n").split(expected).length - 1,
    second: (text.match(/SHARED_RULE_TWO/g) ?? []).length,
    user: text.includes("USER_RULE"),
    project: text.includes("PROJECT_RULE"),
  });
  res.writeHead(200, { "content-type": "text/event-stream" });
  const data = {
    id: "fixture",
    object: "chat.completion.chunk",
    created: 0,
    model: "fixture",
    choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }],
  };
  const done = {
    ...data,
    choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
  res.end(`data: ${JSON.stringify(data)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
try {
  const endpoint = `http://127.0.0.1:${server.address().port}/v1`;
  await writeFile(
    join(settings, "models.json"),
    JSON.stringify({
      providers: {
        fixture: { baseUrl: endpoint, api: "openai-completions", apiKey: "fixture", models: [{ id: "fixture" }] },
      },
    }),
  );
  if (beta) await copyFile(join(betaHome, ".config/opencode/opencode.json"), join(config, "opencode.json"));
  else await writeFile(join(config, "opencode.json"), JSON.stringify({ instructions: [shared] }));
  const env = {
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    PATH: process.env.PATH,
    TEMP: folder,
    TMP: folder,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    PI_CODING_AGENT_DIR: settings,
    OPENBOT_LOCAL_ROOT: root,
    ...(beta
      ? {
          OPENCODE_CONFIG_DIR: config,
          XDG_CONFIG_HOME: join(home, ".config"),
          XDG_DATA_HOME: join(home, ".local/share"),
          XDG_CACHE_HOME: join(home, ".cache"),
          XDG_STATE_HOME: join(home, ".local/state"),
        }
      : {}),
    PI_OFFLINE: "1",
    NO_PROXY: "localhost,127.0.0.1",
    OPENCODE_DISABLE_AUTOUPDATE: "true",
    OPENCODE_DISABLE_MODELS_FETCH: "true",
    OPENCODE_DISABLE_DEFAULT_PLUGINS: "true",
  };
  const run = async (binary, args, project, extra = {}) => {
    const result = promisify(execFile)(binary, args, {
      cwd: project,
      env: { ...env, ...extra },
      windowsHide: true,
      timeout: 45000,
      maxBuffer: 4000000,
    });
    result.child.stdin.end();
    try {
      return await result;
    } catch (error) {
      console.error(error.stdout?.slice(-1500), error.stderr?.slice(-1500));
      throw error;
    }
  };
  const output = [];
  const args = [
    "--offline",
    "--no-mcp",
    "--no-skills",
    "--no-tools",
    "--no-session",
    "--provider",
    "fixture",
    "--model",
    "fixture",
    "--print",
    "Return OK",
  ];
  for (const workspace of [managed, external]) {
    const start = requests.length;
    await run(process.argv[2], args, workspace);
    assert.equal(requests.length, start + 1);
    const value = requests.at(-1);
    assert.deepEqual(value, { first: 1, second: 0, user: true, project: true });
    output.push({ client: "pi", external: workspace === external, ...value });
  }
  const opencodeEnv = {
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      agent: { title: { disable: true } },
      permission: { "*": "deny" },
      provider: {
        fixture: {
          npm: "@ai-sdk/openai-compatible",
          name: "Fixture",
          options: { baseURL: endpoint, apiKey: "fixture" },
          models: { fixture: { name: "Fixture", limit: { context: 128000, output: 1024 } } },
        },
      },
    }),
  };
  async function runOpenCode(workspace) {
    if (process.argv[4] !== "--acp")
      return run(
        process.argv[3],
        ["run", "--standalone", "--format", "json", "--model", "fixture/fixture", "Return OK"],
        workspace,
        opencodeEnv,
      );
    const client = new AcpAgentClient({ executable: process.argv[3], version: "2.6.3", source: "system" }, 15000, {
      provider: "opencode",
      flavor: OPENCODE_ACP_FLAVOR,
      argv: ["acp"],
      env: { ...env, ...opencodeEnv },
      signInMessage: "Local fixture",
      mcpServers: () => [],
    });
    try {
      client.start();
      await runCauseEffect(client.request("initialize", {}, (value) => value));
      const thread = await startThread(client, { cwd: workspace, model: "fixture/fixture" });
      const result = await runTurn(client, thread, { model: "fixture/fixture", text: "Return OK", timeoutMs: 30000 });
      assert.equal(result.status, "completed");
      assert.ok(result.reply.includes("OK"));
    } finally {
      await runCauseEffect(client.stop());
    }
  }
  for (const workspace of [managed, external]) {
    const start = requests.length;
    await runOpenCode(workspace);
    assert.ok(requests.length > start);
    const values = requests.slice(start);
    assert.ok(
      values.every((v) => v.first === 1 && v.second === 0 && v.project),
      JSON.stringify(values),
    );
    output.push({ client: "opencode", external: workspace === external, requests: values });
  }
  if (!beta) await writeFile(shared, "SHARED_RULE_TWO");
  for (const client of beta ? [] : ["pi", "opencode"]) {
    const start = requests.length;
    if (client === "pi") await run(process.argv[2], args, external);
    else await runOpenCode(external);
    const values = requests.slice(start);
    assert.ok(values.length && values.every((v) => v.first === 0 && v.second === 1 && v.project));
    output.push({ client, updated: true, requests: values });
  }
  await writeFile(
    join(
      out,
      beta ? "../organization/pi-opencode-beta.json" : process.argv[4] === "--acp" ? "acp-report.json" : "report.json",
    ),
    JSON.stringify({ loopbackOnly: true, cases: output }, null, 2),
  );
} finally {
  server.closeAllConnections();
  server.close();
}
