import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { chromium } from "playwright-core";
import { build, preview } from "vite";

const out = resolve(import.meta.dirname, "../.openbot-build/session-delete");
const root = join(out, "fixture");
await mkdir(root, { recursive: true });
await writeFile(
  join(root, "index.html"),
  '<!doctype html><html><div id="root"></div><script type="module" src="/fixture.tsx"></script></html>',
);
await writeFile(
  join(root, "fixture.tsx"),
  `
import {render} from "@solidjs/web";
import {createSignal} from "solid-js";
import {TextProvider} from "@openbot/ui/text";
import {GeneralChatHistory} from "../../../src/renderer/src/features/sidebar/GeneralChatHistory";
import {MAIN_THREAD_ID,DRAFT_THREAD_ID} from "@openbot/ui/features/conversation/threads/thread-types";
const [current,setCurrent]=createSignal("task-one");
const [messages,setMessages]=createSignal([{id:"message-one",author:"you",body:"First message"}]);
const [taskRows,setTaskRows]=createSignal([{id:"task-one",agentId:"general",origin:"user",state:"idle",title:"First session",updatedAt:"2026-12-20T10:00:00Z"},{id:"task-two",agentId:"general",origin:"user",state:"closed",title:"Archived session",updatedAt:"2026-12-20T09:00:00Z"},{id:"task-busy",agentId:"general",origin:"user",state:"running",title:"Busy session",updatedAt:"2026-12-20T08:00:00Z"}]);
const [removed,setRemoved]=createSignal(new Set());
const [allowed,setAllowed]=createSignal(true);
window.state={calls:[],main:MAIN_THREAD_ID};
window.fail=false;
window.openMain=()=>setCurrent(MAIN_THREAD_ID);
window.addMessage=()=>setMessages([{id:"new",author:"you",body:"New message"}]);
window.deny=()=>setAllowed(false);
const tabs={activeId:current,hasDraft:()=>false,sideIds:()=>[],toChat:(_,id)=>setCurrent(id),open:(_,id)=>setCurrent(id),hidden:removed,startNew:()=>setCurrent(DRAFT_THREAD_ID),archive:async()=>{},restore:async()=>{},remove:async(_,id)=>{window.state.calls.push(id);setRemoved(new Set([...removed(),id]));setCurrent(MAIN_THREAD_ID)}};
const tasks={available:()=>true,editable:allowed,snapshot:()=>({tasks:taskRows()}),olderArchived:()=>null,renameTask:async()=>true};
async function erase(){
 window.state.calls.push("main-delete");
 if(window.fail)throw Error("fixture deletion failed");
 setMessages([]);
}
render(()=> <TextProvider locale="en"><GeneralChatHistory agent={{id:"general",threadId:"main-thread",name:"General chat",avatarSeed:"general",avatarHue:200}} serverId="local" mainMessages={messages()} tasks={tasks} tabs={tabs} onLatest={()=>{}} onShow={()=>{}} onDeleteMain={allowed()?erase:undefined}/></TextProvider>,document.getElementById("root"));
`,
);
const config = { root, configFile: false, resolve: { dedupe: ["solid-js", "@solidjs/web"] }, logLevel: "error" };
await build({ ...config, plugins: [solid({ performanceTracks: false })] });
const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
  const row = (title) =>
    page.locator(".general-session-row").filter({ has: page.getByRole("button", { name: new RegExp(`^${title}`) }) });
  const menu = async (title) => row(title).getByRole("button").last().click();
  await menu("Busy session");
  assert.ok(await page.getByRole("menuitem", { name: "Delete", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  await menu("First session");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await row("First session").waitFor({ state: "hidden" });
  assert.deepEqual(await page.evaluate(() => window.state.calls), ["task-one"]);
  await menu("Archived session");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await row("Archived session").waitFor({ state: "hidden" });
  await page.evaluate(() => window.openMain());
  await menu("First message");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("alertdialog").waitFor();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  assert.ok(!(await page.evaluate(() => window.state.calls)).includes("main-delete"));
  await page.evaluate(() => {
    window.fail = true;
  });
  await menu("First message");
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete history", exact: true }).click();
  await page.getByText("fixture deletion failed", { exact: false }).waitFor();
  assert.ok(await page.getByRole("alertdialog").isVisible());
  await page.evaluate(() => {
    window.fail = false;
  });
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete history", exact: true }).click();
  await page.getByRole("alertdialog").waitFor({ state: "hidden" });
  await row("First message").waitFor({ state: "hidden" });
  await page.reload();
  await row("First message").waitFor({ state: "visible" });
  await page.evaluate(() => window.deny());
  await menu("First message");
  assert.equal(await page.getByRole("menuitem", { name: "Delete", exact: true }).count(), 0);
  assert.deepEqual(errors, []);
  await writeFile(
    join(out, "ui.json"),
    JSON.stringify(
      {
        ordinary: true,
        archived: true,
        busyBlocked: true,
        mainConfirmed: true,
        cancel: true,
        failureVisible: true,
        permissions: true,
        errors,
      },
      null,
      2,
    ),
  );
  process.stdout.write("Session deletion UI passed");
} finally {
  await browser.close();
  await server.close();
}
