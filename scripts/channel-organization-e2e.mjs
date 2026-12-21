import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const folder = resolve(import.meta.dirname, "../.openbot-build/organization");
const members = [
  { id: "chief", name: "项目负责人", title: "工程协调", description: "组织项目验收", model: "fixture" },
  { id: "radar", name: "雷达工程师" },
  { id: "map", name: "建图工程师" },
];
const content = {
  messages: [{ id: "1", author: "我", text: "检查 Odin1 激光雷达的数据发布和 SLAM 建图。", taskId: "root" }],
  tasks: [],
};
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1340, height: 844 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 100)));
  page.setDefaultTimeout(9000);
  const posted = [];
  await page.exposeBinding("openBotOrganization", (_source, action, args) => {
    if (action === "channels")
      return [
        { name: "小组", members, leadAgentId: "chief", id: "demo" },
        { name: "单人组", id: "solo", members: members.slice(0, 1), leadAgentId: "chief" },
      ];
    if (action === "read")
      return args.channelId === "demo" ? structuredClone({ ...content, members }) : { tasks: [], messages: [] };
    if (action === "post") {
      posted.push(args);
      return { channelId: args.channelId };
    }
    throw Error("Invalid channel call");
  });
  await page.goto(pathToFileURL(join(folder, "OpenBot-Organization-Beta.html")).href);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("组织架构画布").click();
  const input = page.getByRole("textbox", { name: "给频道发消息" });
  const boardArea = page.getByRole("region", { name: "组织架构画布", exact: true });
  await boardArea.getByText(content.messages[0].text).waitFor();
  assert.equal(await boardArea.getByText(/共享组织基础设施|频道通信|共享看板|共享工作区/).count(), 0);
  const first = boardArea.getByRole("button", { name: /^雷达工程师/ });
  const second = boardArea.getByRole("button", { name: /^建图工程师/ });
  const current = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('openbot-organization-v2:["local","demo"]')));
  await input.fill("一条指向成员的消息");
  await first.click();
  await page.getByText("发给 @雷达工程师", { exact: false }).waitFor();
  assert.ok(await input.evaluate((field) => field === document.activeElement));
  await button("发送").click();
  await page.getByText("已发到频道").waitFor();
  assert.equal(posted.pop()?.recipientAgentId, "radar");
  await first.click();
  await input.fill("@建图工程师 用原来的提及");
  await button("发送").click();
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
  assert.equal(posted.pop()?.recipientAgentId, undefined);
  await button("传递").click();
  const handle = first.locator("..").getByRole("button", { name: "拖向另一个节点建立关系" });
  await handle.click();
  await second.click();
  assert.ok((await current()).edges.some((e) => e.kind === "flow" && e.from === "member-1" && e.to === "member-2"));
  await button("撤销").click();
  const hit = await handle.boundingBox();
  const drop = await second.boundingBox();
  await page.mouse.move(hit.x + hit.width / 2, hit.y + hit.height / 2);
  await page.mouse.down();
  await page.mouse.move(drop.x + drop.width / 2, drop.y - 8, { steps: 12 });
  await page.mouse.up();
  assert.ok((await current()).edges.some((e) => e.kind === "flow" && e.from === "member-1" && e.to === "member-2"));
  assert.equal(await page.getByText(/^发给 @/).count(), 0);
  await button("撤销").click();
  await input.fill("验证时间同步，检查数据流。");
  await button("发送").click();
  await page.getByText("已发到频道").waitFor();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].recipientAgentId, undefined);
  assert.equal(posted[0].text, "验证时间同步，检查数据流。");
  assert.equal(posted[0].channelId, "demo");
  await button("蜂群重排").click();
  const chief = boardArea.getByRole("button", { name: /^项目负责人 / });
  await chief.click();
  await page.getByText("组织项目验收").waitFor();
  assert.equal(await page.getByRole("textbox", { name: "岗位名称" }).count(), 0);
  members[0] = { ...members[0], name: "交付专员", title: "渠道协调", description: "同步变更后的职责" };
  await page.getByText("同步变更后的职责").waitFor();
  await boardArea.getByText("交付专员").waitFor();
  await boardArea.getByText("渠道协调").waitFor();
  await page.screenshot({ path: join(folder, "identity.png") });
  await page.getByRole("button", { name: /发给 @交付专员/ }).click();
  await page.keyboard.press("Escape");
  await button("传递").click();
  const owner = boardArea.getByRole("button", { name: /^交付专员 / });
  const assign = owner.locator("..").getByRole("button", { name: "拖向另一个节点建立关系" });
  await assign.click();
  await first.click();
  await assign.click();
  await second.click();
  await input.fill("第二个任务");
  await button("发送").click();
  await page.waitForFunction(() => document.querySelector("textarea")?.value === "");
  assert.equal(posted[1].recipientAgentId, undefined);
  assert.equal(posted[1].text, "第二个任务");
  await button("撤销").click();
  await button("撤销").click();
  assert.equal((await current()).edges.filter((e) => e.kind === "flow").length, 0);
  await button("蜂群重排").click();
  content.tasks = [
    { id: "root", ownerAgentId: "chief", state: "waiting", parentTaskId: null },
    { id: "job1", ownerAgentId: "radar", state: "running", parentTaskId: "root" },
    { id: "job2", ownerAgentId: "map", state: "running", parentTaskId: "root" },
  ];
  await page.getByText("执行中", { exact: true }).nth(1).waitFor();
  await page.getByText("等待反馈", { exact: true }).waitFor();
  await input.fill("继续检查，记录测试条件。");
  content.messages.push(
    { id: "2", author: "雷达工程师", taskId: "job1", text: "我负责检查点云话题和时间戳，先核对发布频率。" },
    { id: "3", author: "建图工程师", taskId: "job2", text: "我并行核对坐标变换，准备快速转弯场景的回放。" },
  );
  await page.getByText("正在发言", { exact: true }).nth(1).waitFor();
  const documents = await page.getByRole("main").all();
  const [chat, board] = await Promise.all([
    input.boundingBox(),
    page.getByRole("region", { name: "组织架构画布", exact: true }).boundingBox(),
  ]);
  assert.ok(documents.length && chat.x + chat.width <= board.x && board.height > 200);
  assert.equal(await input.inputValue(), "继续检查，记录测试条件。");
  await page.screenshot({ path: join(folder, "parallel.png") });
  content.tasks.forEach((task) => {
    task.state = "completed";
  });
  await page.getByText("正在发言", { exact: true }).first().waitFor({ state: "hidden" });
  await page.getByText("执行中", { exact: true }).first().waitFor({ state: "hidden" });
  content.tasks = [
    { id: "upstream", ownerAgentId: "radar", state: "failed", parentTaskId: null },
    { id: "downstream", ownerAgentId: "map", state: "queued", dependencies: ["upstream"], parentTaskId: null },
  ];
  await page.getByText("任务中断", { exact: true }).waitFor();
  await page.getByText("等待反馈", { exact: true }).waitFor();
  content.tasks = [];
  await page.getByText("任务中断", { exact: true }).waitFor({ state: "hidden" });
  members.splice(2);
  await page.waitForFunction((n) => document.querySelectorAll("[data-org-node]").length === n, 2);
  assert.equal((await current()).nodes.length, 2);
  members.push(
    ...Array.from({ length: 7 }, (_, i) => ({
      id: `role-${i}`,
      name: ["规划专员", "资源协调", "验证工程师", "建图助手", "视觉工程师", "导航工程师", "测试助手"][i],
    })),
  );
  await page.waitForFunction((n) => document.querySelectorAll("[data-org-node]").length === n, 9);
  const swarm = await current();
  assert.equal(new Set(swarm.nodes.map((n) => n.agentId)).size, 9);
  assert.equal(swarm.edges.filter((e) => e.kind === "peer").length, 16);
  await page.screenshot({ path: join(folder, "swarm.png") });
  assert.ok(!JSON.stringify(swarm).includes("交付专员"));
  await page.reload();
  await button("组织架构画布").click();
  await boardArea.getByText("交付专员").waitFor();
  members.splice(0, 1);
  await page.waitForFunction((n) => document.querySelectorAll("[data-org-node]").length === n, 8);
  assert.ok(!(await current()).nodes.some((n) => "role" in n));
  assert.equal(
    (await current()).nodes.some((n) => n.agentId === "chief"),
    false,
  );
  await page.getByRole("combobox", { name: "频道", exact: true }).selectOption("solo");
  await button("组织架构画布").click();
  await page.waitForFunction((n) => document.querySelectorAll("[data-org-node]").length === n, 1);
  assert.equal(await page.getByText("雷达工程师", { exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  await writeFile(
    join(folder, "parallel.json"),
    JSON.stringify(
      {
        simulated: true,
        rosters: [3, 2, 9, 8, 1],
        nameTitleDescriptionSync: true,
        noAppointmentForm: true,
        memberRemoved: true,
        originalText: true,
        flowLinks: true,
        directRecipient: true,
        mentionOverride: true,
        twoClickLink: true,
        dragToNearPort: true,
        concurrent: 2,
        speakers: 2,
        returnsToIdle: true,
        channelScoped: true,
        draftPreserved: true,
        errors,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
