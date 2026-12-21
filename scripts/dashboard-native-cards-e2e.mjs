import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { dummyLogger } from "@openbot/logging";
import { assertMutationAllowed, connectToDevApp } from "./dev-automation/cdp-client.ts";
import { clickByRole } from "./dev-automation/tools.ts";

const dir = resolve(import.meta.dirname, "../.openbot-build/native-card-live");
const ownerPid = Number(await readFile(join(dir, "owner.txt"), "utf8"));
const port = Number(await readFile(join(dir, "port.txt"), "utf8"));
assertMutationAllowed({
  command: "native-card-renderer-verification",
  allowMutations: true,
  instanceNamed: true,
  target: String(port),
});
const session = await connectToDevApp(port, dummyLogger, { ownerPid, pageSelector: "index.html" });
const page = session.page;
page.setDefaultTimeout(10000);
try {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await clickByRole(page, "button", "仪表板", 10000, true);
  await clickByRole(page, "button", "打开页面", 10000, true);
  await clickByRole(page, "menuitem", "卡片", 10000, true);
  await page.getByRole("button", { name: "本机硬件 的选项", exact: true }).waitFor();
  const card = page
    .locator(".dashboard-card")
    .filter({ has: page.getByRole("button", { name: "本机硬件 的选项", exact: true }) });
  await card.locator('.dashboard-instrument[data-shape="gauge"]').first().waitFor();
  assert.equal(await card.locator('.dashboard-instrument[data-shape="gauge"]').count(), 3);
  const capture = () =>
    card.evaluate((element) => {
      const meters = [...element.querySelectorAll("meter")].map((node) => ({
        name: node.getAttribute("aria-label"),
        value: node.value,
        max: node.max,
      }));
      const needles = [...element.querySelectorAll(".dashboard-needle")].map((node) => ({
        transform: getComputedStyle(node).transform,
        inline: node.style.transform,
        transition: getComputedStyle(node).transitionDuration,
      }));
      return { meters, needles };
    });
  const initial = await capture();
  assert.deepEqual(
    initial.meters.map((item) => item.max),
    [100, 100, 100],
  );
  const first = initial.meters.map((item) => item.value).join();
  await page.waitForFunction(
    ({ first }) => {
      const card = document.querySelector(".dashboard-card");
      const values = [...card.querySelectorAll("meter")].map((node) => node.value).join();
      return values !== first;
    },
    { first },
    { timeout: 45000, polling: 500 },
  );
  const refreshed = await capture();
  assert.notEqual(refreshed.meters.map((item) => item.value).join(), first);
  assert.ok(refreshed.needles.some((needle, i) => needle.inline !== initial.needles[i].inline));
  assert.ok(refreshed.needles.every((needle) => needle.transition !== "0s"));
  await clickByRole(page, "button", "本机硬件 的选项", 10000, true);
  assert.equal(await page.getByRole("menuitem", { name: "显示方式", exact: true }).count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.keyboard.press("Escape");
  await card.screenshot({ path: join(dir, "native-card-verified.png") });
  const get = () => page.evaluate(async () => (await window.openbot.storage.getDashboard()).cards[0]);
  const actual = await get();
  assert.equal(actual.body.items.length, 4);
  const shapes = actual.body.items.flatMap((item) => item.progress?.shape ?? []);
  assert.equal(shapes.length, 0);
  const report = {
    ownerPid,
    installedRenderer: page.url(),
    automaticGauges: 3,
    initial,
    refreshed,
    refreshChangesNeedle: true,
    animationDuration: refreshed.needles.map((item) => item.transition),
    noDisplayPopup: true,
    sourcePayloadItems: 4,
    explicitShapeFields: shapes.length,
    realData: true,
    errors,
  };
  assert.equal(errors.length, 0);
  await writeFile(
    join(dir, process.argv.includes("--restored") ? "native-restored.json" : "native-live.json"),
    JSON.stringify(report, null, 2),
  );
  process.stdout.write(
    JSON.stringify({
      gauges: 3,
      values: refreshed.meters.map((item) => item.value),
      transition: refreshed.needles[0].transition,
      sourceItems: 4,
      customPayloadRequired: false,
      popup: 0,
    }),
  );
} finally {
  await session.close();
}
