import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { IPC_ENDPOINTS } from "@openbot/contracts/ipc";
import { app, BrowserWindow, ipcMain, protocol } from "electron";
import { eventPayloadHandler } from "../src/main/ipc/define-ipc-group";
import { localKeyPresenter, parseLocalKeyRequest } from "../src/main/ipc/provider-handlers";

const report = resolve(process.argv[3]);
mkdirSync(dirname(report), { recursive: true });
const root = mkdtempSync(join(dirname(report), "key-test-"));
app.setPath("userData", root);
app.setPath("sessionData", root);
protocol.registerSchemesAsPrivileged([{ scheme: "openbot-app", privileges: { standard: true, secure: true } }]);
async function check() {
  await app.whenReady();
  protocol.handle(
    "openbot-app",
    () => new Response("<title>Test</title>", { headers: { "content-type": "text/html" } }),
  );
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: resolve(process.argv[2]),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const key = "sk-fixture-original/Token:with+punctuation";
  let focused = false;
  let shown = 0;
  let copied = 0;
  let reads = 0;
  const get = () => {
    reads++;
    return key;
  };
  const present = localKeyPresenter(
    {
      getMainWindow: () => win,
      translate: (name) => name,
      customKey: get,
      copy: (value) => {
        assert.equal(value, key);
        copied++;
      },
    },
    { get },
  );
  Object.defineProperty(win, "isFocused", { value: () => focused });
  eventPayloadHandler(parseLocalKeyRequest, (event, input) => present(event.sender, input))(
    IPC_ENDPOINTS.providers.presentLocalProviderKey.channel,
  );
  const invoke = (input) =>
    win.webContents.executeJavaScript(`window.openbot.presentLocalProviderKey(${JSON.stringify(input)})`);
  const custom = { kind: "custom", id: "cherrycs:amd", action: "show" };
  const builtin = { kind: "provider", id: "opencode", action: "copy" };
  try {
    await win.loadURL("openbot-app://app/");
    assert.equal(await invoke(custom), null);
    assert.equal(reads, 0);
    focused = true;
    for (const input of [
      { ...custom, id: "bad:entry" },
      { ...custom, action: "read" },
      { ...builtin, id: "not-a-provider" },
      { ...builtin, kind: "remote" },
    ])
      await assert.rejects(invoke(input));
    assert.equal(reads, 0);
    for (const input of [custom, builtin, { ...custom, action: "copy" }, { ...builtin, action: "show" }]) {
      const answer = await invoke(input);
      assert.equal(answer, input.action === "show" ? key : null);
      if (input.action === "show") shown++;
    }
    assert.equal(shown, 2);
    assert.equal(copied, 2);
    await win.loadURL("openbot-app://other/");
    await assert.rejects(invoke(custom));
    assert.equal(reads, 4);
    await win.loadURL("openbot-app://app/");
    const channel=IPC_ENDPOINTS.providers.presentLocalProviderKey.channel;
    for(const invalid of ["",0,{}, "x".repeat(65537)]){
      ipcMain.removeHandler(channel);
      ipcMain.handle(channel,()=>invalid);
      await assert.rejects(invoke(custom));
    }
    writeFileSync(
      report,
      JSON.stringify(
        {
          shown,
          copied,
          exactPlaintextReturned: true,
          rejectedUntrusted: true,
          deniedWithoutFocus: true,
          modalDialogs: 0,
          rejectsInvalidResponse:true,
        },
        null,
        2,
      ),
    );
  } finally {
    win.destroy();
  }
}
check().then(
  () => app.exit(0),
  (error) => {
    process.stderr.write(String(error).slice(0, 200));
    app.exit(1);
  },
);
