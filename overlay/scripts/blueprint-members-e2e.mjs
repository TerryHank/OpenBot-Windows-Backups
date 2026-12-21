import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const root = resolve(".openbot-build/blueprint-members");
await mkdir(root, { recursive: true });
await writeFile(
  join(root, "index.html"),
  '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root" style="width:490px;height:740px"></div><script type="module" src="../../scripts/blueprint-members-fixture.jsx"></script></body></html>',
);
if (!process.argv.includes("--skip-build"))
  await build({
    root,
    base: "./",
    logLevel: "error",
    configFile: false,
    plugins: [solid({ dev: false })],
    resolve: { dedupe: ["solid-js", "@solidjs/web"] },
    define: { __OPENBOT_PERF_PROBES__: "false" },
    build: { outDir: join(root, "client"), emptyOutDir: false, cssMinify: false, minify: false },
  });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const server = await preview({
  configFile: false,
  root,
  build: { outDir: join(root, "client") },
  preview: { host: "127.0.0.1", port: 0, open: false },
});
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 810 } });
  const errors = [];
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.log(e.message.slice(0, 170));
  });
  page.setDefaultTimeout(5500);
  await page.goto(server.resolvedUrls.local[0]);
  const state = () => page.evaluate(() => window.probe.state());
  const button = (name) => page.getByRole("button", { name, exact: true });
  const open = button("Add member").first();
  await open.waitFor().catch(async (e) => {
    console.log((await page.locator("body").innerText()).slice(0, 230));
    throw e;
  });
  assert.equal((await state()).summary, "正在本地备份实验数据库和工作区文件");
  await page.getByText("正在本地备份实验数据库和工作区文件").waitFor();
  await open.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Gamma", { exact: true }).waitFor();
  assert.equal(await dialog.getByText("Alpha", { exact: true }).count(), 0);
  await page.getByPlaceholder("Search agents").fill("gam");
  await dialog.getByText("Gamma", { exact: true }).click();
  await dialog.getByRole("button", { name: /Add member.*1/ }).click();
  await dialog.waitFor({ state: "hidden" }).catch(async (error) => {
    console.log(await state(), await dialog.innerText());
    throw error;
  });
  await page.getByText("Gamma", { exact: true }).waitFor();
  await open.click();
  await button("New agent").click();
  await button("Cancel").click();
  assert.equal((await state()).ids.length, 4);
  await button("New agent").click();
  await dialog.getByRole("button", { name: /Create agent/i }).waitFor();
  await page.evaluate(() => window.probe.step("正在检查频道成员"));
  await page.getByText("正在检查频道成员", { exact: true }).waitFor();
  await dialog.getByRole("button", { name: /Create agent/i }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByText("Newbie", { exact: true }).waitFor();
  await page.evaluate(() => Promise.all([window.probe.add(["Newbie"]), window.probe.add(["Delta", "Delta"])]));
  const final = await state();
  assert.equal(final.saves, 3);
  assert.deepEqual(final.channel.members.map((m) => m.agentId).sort(), final.ids.sort());
  assert.equal(final.channel.leadAgentId, null);
  assert.equal(final.channel.isolated, true);
  assert.equal(final.channel.instructions, "Keep");
  await page.evaluate(() => window.probe.report());
  await page.getByText("已核对 38 个文件", { exact: true }).waitFor();
  assert.equal((await state()).state, "speaking");
  await page.evaluate(() => window.probe.stop());
  await page.waitForFunction(() => !window.probe.state().summary && !window.probe.state().state);
  assert.equal((await state()).boardReads, 0);
  const board = page.getByRole("region", { name: "Shared board" });
  await button("Shared board").click();
  await board.getByText("Verify file hashes").waitFor();
  await board.getByText("Beta → Alpha").waitFor();
  await board.getByText("Check approved").waitFor();
  await board
    .getByText("Testing the candidate build")
    .waitFor({ timeout: 10000 })
    .catch(async (error) => {
      console.log({
        reads: (await state()).boardReads,
        visible: await page.evaluate(() => document.visibilityState),
        text: await board.innerText(),
      });
      throw error;
    });
  await button("More records").click();
  await board.getByText("Earlier output transferred").waitFor();
  await board.getByText("Verify file hashes").waitFor();
  await button("More tasks").click();
  await board.getByRole("combobox", { name: "Choose a task" }).selectOption("older");
  await board.getByText("Older evidence").waitFor();
  assert.equal(await board.getByText("Verify file hashes").count(), 0);
  await button("Shared board").click();
  await board.waitFor({ state: "hidden" });
  await page.getByText("Newbie", { exact: true }).waitFor();
  const generalChat = button("General chat");
  await generalChat.click();
  await page.getByText("General conversation is open", { exact: true }).waitFor();
  assert.equal(await generalChat.getAttribute("aria-current"), "page");
  const chat = page.getByRole("region", { name: "Channel blueprint" }).last();
  await chat.getByText("General chat", { exact: true }).waitFor();
  const work = (id, title) => ({
    id,
    title,
    agentId: "openbot-general-chat",
    origin: "agent",
    state: "running",
    outcome: null,
    progress: "Verifying build",
    updatedAt: "2026-12-19T13:32:00Z",
  });
  const jobs = [work("a", "Inspect source"), work("b", "Run tests")];
  const goal = { author: "you", body: "Check the release", createdAt: "2026-12-19T13:30:00Z" };
  const helper = {
    author: "agent",
    body: "",
    createdAt: "2026-12-19T13:31:00Z",
    subagents: [
      {
        id: "sub",
        title: "Audit changes",
        status: "running",
        steps: [
          { kind: "thinking", text: "excluded reasoning" },
          { kind: "text", text: "Reading changes" },
        ],
      },
    ],
  };
  await page.evaluate(
    ({ jobs, goal, helper }) => {
      window.probe.workers(jobs);
      window.probe.reports([goal, helper]);
    },
    { jobs, goal, helper },
  );
  await chat.getByText("Run tests").waitFor();
  await chat.getByText("Reading changes").waitFor();
  assert.equal(await chat.getByText("excluded reasoning").count(), 0);
  await chat.getByText("Inspect source").click();
  assert.equal(await page.evaluate(() => window.probe.opened()), "a");
  await chat.getByText("Audit changes").click();
  assert.equal(await page.evaluate(() => window.probe.opened()), "sub");
  await page.evaluate(
    (jobs) => window.probe.workers(jobs),
    [
      { ...jobs[0], state: "idle", outcome: "completed" },
      { ...jobs[1], state: "idle", outcome: "failed", error: "Failed verification" },
    ],
  );
  await chat.getByText("Completed", { exact: true }).waitFor();
  await chat.getByText("Failed verification").waitFor();
  await page.evaluate(() =>
    window.probe.reports([{ author: "you", body: "Another request", createdAt: "2026-12-19T13:40:00Z" }]),
  );
  await chat.getByText("Another request").waitFor();
  assert.equal(await chat.getByText("Inspect source").count(), 0);
  await page.goto(new URL("?history", server.resolvedUrls.local[0]).href);
  const history = page.getByRole("navigation", { name: "Conversations" });
  const historyState = () => page.evaluate(() => window.historyProbe.state());
  const messages = () => page.evaluate(() => window.historyProbe.messages());
  const send = (text) => page.evaluate((value) => window.historyProbe.send(value), text);
  const newChat = history.getByRole("button", { name: "New chat", exact: true });
  const search = history.getByRole("searchbox");
  await search.waitFor();
  await history.getByText("整理项目计划", { exact: true }).waitFor();
  assert.equal(
    await history.getByText(/Foreign chat|Worker run|Scheduled task|Report request|Report follow-up/).count(),
    0,
  );
  await page.screenshot({ path: join(root, "history.png"), clip: { x: 0, y: 0, width: 290, height: 580 } });
  await search.fill("WEEKLY");
  await history.getByText("Weekly report").click();
  assert.equal(await historyState(), "report");
  assert.deepEqual(await messages(), ["Report request", "Report follow-up"]);
  assert.equal(await history.getByText("整理项目计划").count(), 0);
  await newChat.click();
  assert.equal(await historyState(), "draft");
  assert.equal(await search.inputValue(), "");
  assert.equal(await send("Separate discussion"), true);
  await history.getByText("Separate discussion").waitFor();
  const first = await historyState();
  assert.equal(await send("Private follow-up"), true);
  assert.equal(await history.getByText("Separate discussion").count(), 1);
  assert.equal(await history.getByText("Private follow-up").count(), 0);
  await newChat.click();
  assert.deepEqual(await messages(), []);
  assert.equal(await send("Other session"), true);
  const second = await historyState();
  assert.notEqual(second, first);
  assert.deepEqual(await messages(), ["Other session"]);
  await history.getByText("Separate discussion").click();
  await page.reload();
  await history.getByText("Separate discussion").waitFor();
  assert.equal(await historyState(), first);
  assert.deepEqual(await messages(), ["Separate discussion", "Private follow-up"]);
  await search.fill("Private follow-up");
  await history.getByText("No matching conversations").waitFor();
  await search.fill("");
  await history.getByText("Other session").click();
  assert.equal(await historyState(), second);
  assert.equal(await send("Second follow-up"), true);
  assert.deepEqual(await messages(), ["Other session", "Second follow-up"]);
  await history.getByText("Load more archived chats").click();
  await history.getByText("Older archive").click();
  assert.equal(await historyState(), "extra");
  await history.getByRole("button", { name: /^整理项目计划/ }).click();
  assert.equal(await historyState(), "main");
  await page.evaluate(() => window.historyProbe.directory());
  await page.getByText("Directory restored").waitFor();
  assert.equal(await history.count(), 0);
  await page.evaluate(() => window.historyProbe.history());
  await history.getByText("Separate discussion").click();
  assert.equal(await historyState(), first);
  assert.deepEqual(await messages(), ["Separate discussion", "Private follow-up"]);
  const action = async (title, label) => {
    await history.getByRole("button", { name: `Actions for ${title}`, exact: true }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  };
  const rename = async (title, next) => {
    await action(title, "Rename");
    const input = history.getByRole("textbox", { name: "Conversation name" });
    await input.fill(next);
    await input.press("Enter");
    await history.getByText(next, { exact: true }).waitFor();
  };
  await page.evaluate((key) => window.historyProbe.completeTitle(key, "Launch plan"), first);
  await rename("Launch plan", "My release");
  await page.evaluate((key) => window.historyProbe.completeTitle(key, "Late title"), first);
  await action("My release", "Pin");
  await rename("整理项目计划", "My projects");
  await action("My projects", "Archive");
  await page.reload();
  await history.getByText("My release", { exact: true }).waitFor();
  assert.equal(await history.getByText("Late title").count(), 0);
  assert.equal(
    await history
      .getByRole("button", { name: /^Actions for/ })
      .first()
      .getAttribute("aria-label"),
    "Actions for My release",
  );
  await action("My projects", "Restore");
  await page.waitForFunction(() => window.historyProbe.state() === "main");
  await action("My release", "Unpin");
  await action("My release", "Archive");
  await page.reload();
  await history.getByText("My projects", { exact: true }).waitFor();
  await action("My release", "Restore");
  await page.waitForFunction((key) => window.historyProbe.state() === key, first);
  assert.deepEqual(await messages(), ["Separate discussion", "Private follow-up"]);
  await action("My projects", "Pin");
  await page.reload();
  await history.getByText("My projects", { exact: true }).waitFor();
  assert.equal(
    await history
      .getByRole("button", { name: /^Actions for/ })
      .first()
      .getAttribute("aria-label"),
    "Actions for My projects",
  );
  await page.screenshot({ path: join(root, "session-menu.png"), clip: { x: 0, y: 0, width: 290, height: 580 } });
  await action("My projects", "Unpin");
  await page.goto(new URL("?side", server.resolvedUrls.local[0]).href);
  const launch = button("Open Temporary side chat");
  await launch.waitFor();
  await page.screenshot({ path: join(root, "side-launch.png"), clip: { x: 0, y: 0, width: 500, height: 740 } });
  await launch.click();
  const composer = page.getByRole("textbox", { name: "Ask in side chat" });
  await composer.waitFor();
  const passage = await page.getByText("Selected context", { exact: true }).boundingBox();
  assert.ok(passage);
  await page.mouse.move(passage.x + 1, passage.y + passage.height / 2);
  await page.mouse.down();
  await page.mouse.move(passage.x + passage.width - 1, passage.y + passage.height / 2, { steps: 8 });
  await page.mouse.up();
  await button("Ask in side chat").click();
  await page.waitForFunction(() => window.sideProbe.state().draft === "> Selected context\n\n");
  assert.equal(await page.evaluate(() => window.sideProbe.requests.length), 0);
  await composer.fill("First question");
  await button("Send to side chat").click();
  await page.getByText("Reply to First question", { exact: true }).waitFor();
  await page.screenshot({ path: join(root, "side-chat.png"), clip: { x: 0, y: 0, width: 500, height: 740 } });
  await button("Quote the latest answer in the main composer").click();
  assert.equal(await page.evaluate(() => window.sideProbe.quoted()), "Reply to First question");
  await composer.fill("Follow up");
  await composer.press("Enter");
  await page.getByText("Reply to Follow up", { exact: true }).waitFor();
  const calls = await page.evaluate(() => window.sideProbe.requests);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].taskId, "first");
  assert.equal(await page.evaluate(() => window.sideProbe.command("/side")), true);
  assert.equal(await page.evaluate(() => window.sideProbe.requests.length), 2);
  assert.deepEqual(calls[1].earlier, [{ question: "First question", answer: "Reply to First question" }]);
  await page.evaluate(() => window.sideProbe.select("second"));
  await page.getByText("Ask about this chat").waitFor();
  assert.equal(await page.evaluate(() => window.sideProbe.command("/sideways")), false);
  assert.equal(await page.evaluate(() => window.sideProbe.command("/side wait")), true);
  await page.waitForFunction(() => window.sideProbe.requests.length === 3);
  await page.evaluate(() => {
    window.sideProbe.close();
    window.sideProbe.open("My draft");
  });
  await page.evaluate(() => window.sideProbe.done());
  await page.waitForFunction(() => window.sideProbe.state().draft === "My draft");
  assert.equal(await page.evaluate(() => window.sideProbe.state().exchanges.length), 0);
  await page.evaluate(() => window.sideProbe.select("first"));
  await page.getByText("Reply to Follow up", { exact: true }).waitFor();
  await page.evaluate(() => window.sideProbe.connect("other-host"));
  await page.getByText("Ask about this chat").waitFor();
  await page.evaluate(() => {
    window.sideProbe.connect("host");
    window.sideProbe.hide();
  });
  await launch.focus();
  await page.keyboard.press("Control+Alt+s");
  await page.getByText("Reply to Follow up", { exact: true }).waitFor();
  await page.evaluate(() => window.sideProbe.close());
  await launch.waitFor();
  await page.evaluate(() => window.sideProbe.enable(false));
  await launch.waitFor({ state: "hidden" });
  await page.evaluate(() => window.sideProbe.select(null));
  await launch.waitFor();
  assert.equal(await page.evaluate(() => window.sideProbe.command("/side fail")), true);
  await page.waitForFunction(
    () => window.sideProbe.state().draft === "fail" && window.sideProbe.state().error !== null,
  );
  assert.equal(await page.evaluate(() => window.sideProbe.requests.at(-1).taskId), undefined);
  await page.reload();
  await launch.click();
  await page.getByText("Ask about this chat").waitFor();
  assert.equal(await page.evaluate(() => window.sideProbe.state().exchanges.length), 0);
  await page.goto(new URL("?side-zh", server.resolvedUrls.local[0]).href);
  await button("打开临时侧边会话").waitFor();
  await page.screenshot({ path: join(root, "side-launch-zh.png"), clip: { x: 8, y: 8, width: 330, height: 710 } });
  await button("打开临时侧边会话").click();
  const sideInput = page.getByRole("textbox", { name: "在侧边会话中提问" });
  await sideInput.fill("这一步会消耗模型额度吗？");
  await sideInput.press("Enter");
  await page.getByText("这一步只验证模型目录，不会发送推理请求。").waitFor();
  await page.screenshot({ path: join(root, "side-chat-zh.png"), clip: { x: 8, y: 8, width: 330, height: 710 } });
  assert.deepEqual(errors, []);
  const report = {
    selected: true,
    cancelled: true,
    simulatedCreation: true,
    members: final.ids.length,
    parallelDuplicate: true,
    liveProgress: true,
    publicPost: true,
    pause: true,
    sharedBoard: true,
    generalChatLogo: true,
    generalChatBlueprint: true,
    generalChatHistory: true,
    sessionSwitchAndReload: true,
    simulatedMultiTurnSessions: 2,
    titlePinArchiveAndRestore: true,
    temporarySideChat: true,
    sideChatIsolationAndRecovery: true,
    errors,
  };
  await writeFile(join(root, "result.json"), JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  await browser.close();
  await server.close();
}
