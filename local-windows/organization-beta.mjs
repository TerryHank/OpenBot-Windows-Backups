import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright-core";
import { z } from "zod";

const root = "D:/ProgramData/OpenBot";
const folder = resolve(import.meta.dirname, "../.openbot-build/organization");
const check = process.argv.includes("--verify");
const url = "https://openbot-organization.invalid/";
const profile = (await readFile(join(root, "profile.path"), "utf8")).trim();
const client = new Client({ name: "openbot-organization-beta", version: "0.1.0" });
const transport = new StdioClientTransport({
  command: join(root, "node.exe"),
  args: [join(root, "app/resources/cli/openbot-mcp.mjs"), "serve", "codex-workspaces"],
  env: { OPENBOT_MCP_DIR: join(profile, "user-data", "mcp") },
  stderr: "ignore",
});
const channelData = z.object({
  id: z.string(),
  name: z.string(),
  leadAgentId: z.string().nullable(),
  members: z.array(z.object({ agentId: z.string() })),
});
const send = z.object({
  channelId: z.string(),
  text: z.string().trim().min(1).max(100000),
  requestId: z.uuid(),
  recipientAgentId: z.string().optional(),
  replyToMessageId: z.string().optional(),
});
async function call(name, args = {}) {
  const reply = await client.callTool({ name, arguments: args });
  if (reply.isError) throw Error("Channel unavailable");
  return reply.structuredContent ?? JSON.parse(reply.content[0].text);
}
async function channels() {
  const records = z.object({ channels: z.array(channelData) }).parse(await call("list_channels")).channels;
  const agents = z
    .object({
      agents: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          title: z.string().optional(),
          description: z.string().optional(),
          model: z.string().optional(),
        }),
      ),
    })
    .parse(await call("list_agents")).agents;
  return records.map((c) => ({
    id: c.id,
    name: c.name,
    leadAgentId: c.leadAgentId,
    members: c.members.map((m) => agents.find((a) => a.id === m.agentId) ?? { id: m.agentId, name: m.agentId }),
  }));
}
let context;
try {
  await client.connect(transport);
  const names = (await client.listTools()).tools.map((t) => t.name);
  if (!["list_agents", "list_channels", "read_channel", "post_channel_message"].every((name) => names.includes(name)))
    throw Error("Channel tools unavailable");
  const rooms = await channels();
  const allowed = new Set(rooms.map((c) => c.id));
  const html = await readFile(join(folder, "OpenBot-Organization-Beta.html"), "utf8");
  const userDir = join(folder, check ? "verify-browser" : "beta-browser");
  context = await chromium.launchPersistentContext(userDir, {
    channel: "chrome",
    headless: check,
    chromiumSandbox: true,
    serviceWorkers: "block",
    viewport: check ? { width: 1440, height: 890 } : null,
    args: ["--no-first-run", "--no-default-browser-check", "--disable-background-networking"],
  });
  await context.route("**/*", (route) => {
    const request = route.request();
    if (request.url() !== url || request.method() !== "GET" || !request.isNavigationRequest()) return route.abort();
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: html,
      headers: {
        "Content-Security-Policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
        "Cache-Control": "no-store",
      },
    });
  });
  const page = context.pages()[0] ?? (await context.newPage());

  const finish = new Promise((done) => page.once("close", done));
  const sent = new Map();
  const captured = [];
  await page.exposeBinding("openBotOrganization", async (source, action, input) => {
    if (source.page !== page || source.frame !== page.mainFrame() || source.frame.url() !== url)
      throw Error("Unavailable");
    if (action === "channels") return rooms;
    const { channelId } = send.pick({ channelId: true }).parse(input);
    if (!allowed.has(channelId)) throw Error("Unknown channel");
    if (action === "read") {
      const current = await call("read_channel", { channelId, limit: 50 });
      const room = (await channels()).find((c) => c.id === channelId);
      if (!room) throw Error("Channel unavailable");
      return { messages: current.messages, tasks: current.tasks, members: room.members };
    }
    if (action !== "post") throw Error("Unknown channel action");
    const command = send.parse(input);
    if (sent.has(command.requestId)) return sent.get(command.requestId);
    const job = (async () => {
      const room = (await channels()).find((c) => c.id === channelId);
      if (!room || (command.recipientAgentId && !room.members.some((m) => m.id === command.recipientAgentId)))
        throw Error("Member no longer available");
      if (check) {
        captured.push(command);
        return { channelId };
      }
      return call("post_channel_message", command);
    })();
    sent.set(command.requestId, job);
    try {
      return await job;
    } catch {
      sent.delete(command.requestId);
      throw Error("Channel did not confirm the post");
    }
  });
  await page.goto(url);
  if (check) {
    const target = rooms.find((c) => c.name === "小组") ?? rooms.find((c) => c.members.length >= 2);
    if (!target) throw Error("Example channel missing");
    await page.getByRole("combobox", { name: "频道", exact: true }).selectOption(target.id);
    await page.getByRole("button", { name: "组织架构画布", exact: true }).click();
    await page.getByRole("button", { name: "蜂群重排" }).click();
    for (const member of target.members)
      await page.getByRole("button", { name: member.name, exact: false }).first().waitFor();
    await page.getByRole("button", { name: target.members[0].name, exact: false }).first().click();
    const input = page.getByRole("textbox", { name: "给频道发消息" });
    await input.fill("只读测试，验证 17 + 25。");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.getByText("已发到频道", { exact: true }).waitFor();
    if (
      captured.length !== 1 ||
      captured[0].channelId !== target.id ||
      captured[0].recipientAgentId !== target.members[0].id ||
      captured[0].text !== "只读测试，验证 17 + 25。"
    )
      throw Error("Channel routing failed");
    await input.fill("普通讨论");
    await page.getByRole("button", { name: "发送", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
    if (captured.length !== 2 || captured[1].recipientAgentId || captured[1].text !== "普通讨论")
      throw Error("Channel discussion changed");
    await writeFile(
      join(folder, "channel-verification.json"),
      JSON.stringify(
        {
          channels: rooms.length,
          members: target.members.length,
          checkedNativeRead: true,
          directAndDiscussion: true,
          postedToRealChannel: 0,
        },
        null,
        2,
      ),
    );
  } else await finish;
} finally {
  await context?.close();
  await client.close();
}
