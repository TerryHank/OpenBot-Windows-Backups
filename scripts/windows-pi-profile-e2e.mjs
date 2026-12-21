import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const out = resolve(import.meta.dirname, "../.openbot-build/profile-path");
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(out, "local-pi-"));
const home = join(root, "profile", "home");
const settings = join(home, ".pi", "agent");
const workspace = join(home, "OpenBot", "Agents", "fixture");
const extensions = join(settings, "extensions");
await mkdir(extensions, { recursive: true });
await mkdir(workspace, { recursive: true });
await writeFile(join(root, "AGENTS.md"), "SYNTHETIC_INSTALL_RULE");
await writeFile(join(workspace, "AGENTS.md"), "SYNTHETIC_WORKSPACE_RULE");
await writeFile(join(settings, "AGENTS.md"), "SYNTHETIC_USER_RULE");
const calls = [];
const server = createServer(async (req, res) => {
  let body = "";
  for await (const bytes of req) body += bytes;
  calls.push({
    installation: body.includes("SYNTHETIC_INSTALL_RULE"),
    workspace: body.includes("SYNTHETIC_WORKSPACE_RULE"),
    user: body.includes("SYNTHETIC_USER_RULE"),
  });
  res.writeHead(200, { "content-type": "text/event-stream" });
  const event = {
    id: "reply",
    object: "chat.completion.chunk",
    model: "fixture",
    choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
  };
  res.end(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
try {
  const url = `http://127.0.0.1:${server.address().port}/v1`;
  await writeFile(
    join(settings, "models.json"),
    JSON.stringify({
      providers: {
        fixture: { baseUrl: url, api: "openai-completions", apiKey: "fixture", models: [{ id: "fixture" }] },
      },
    }),
  );
  const env = {
    SystemRoot: process.env.SystemRoot,
    ComSpec: process.env.ComSpec,
    PATH: process.env.PATH,
    TEMP: root,
    TMP: root,
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
    PI_CODING_AGENT_DIR: settings,
    OPENBOT_LOCAL_ROOT: root,
    PI_OFFLINE: "1",
    NO_PROXY: "localhost,127.0.0.1",
  };
  const run = () => {
    const result = promisify(execFile)(
      process.argv[2],
      [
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
      ],
      { cwd: workspace, windowsHide: true, env, timeout: 30000 },
    );
    result.child.stdin.end();
    return result;
  };
  await run();
  await copyFile(
    resolve(import.meta.dirname, "../local-windows/openbot-context.ts"),
    join(extensions, "openbot-context.ts"),
  );
  await run();
  await writeFile(join(out, "pi-context.json"), JSON.stringify(calls, null, 2));
  assert.deepEqual(calls, [
    { installation: true, workspace: true, user: true },
    { installation: true, workspace: true, user: true },
  ]);
} finally {
  server.closeAllConnections();
  server.close();
}
