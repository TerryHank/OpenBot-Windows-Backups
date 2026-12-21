import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { app, session } from "electron";
import { configureWindowsNetwork } from "../src/main/windows-network.ts";

const mode = app.commandLine.getSwitchValue("network-case");
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("disable-component-update");
await configureWindowsNetwork(app.commandLine, app.commandLine.getSwitchValue("user-data-dir"));
async function checkNetwork() {
  await app.whenReady();
  const direct = app.commandLine.hasSwitch("no-proxy-server");
  assert.equal(app.commandLine.hasSwitch("proxy-server"), false);
  assert.equal(process.env.ALL_PROXY, undefined);
  const browserDirect = (await session.defaultSession.resolveProxy("https://api.openbot.run/")) === "DIRECT";
  const expected = process.env.HTTPS_PROXY ?? "";
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(process.env.HTTPS_PROXY || '')"], {
    windowsHide: true,
    encoding: "utf8",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  assert.equal(child.status, 0);
  const server = createServer((_req, res) => res.end("local-ok"));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const url = `http://127.0.0.1:${address.port}/`;
    const loopback =
      (await (await fetch(url)).text()) === "local-ok" &&
      (await (await session.defaultSession.fetch(url)).text()) === "local-ok";
    const result = {
      mode,
      direct,
      browserDirect,
      toolProxy: !!expected,
      childMatches: child.stdout === expected,
      loopback,
    };
    process.stdout.write(`NETWORK_RESULT ${JSON.stringify(result)}\n`, () => app.exit(0));
  } finally {
    server.close();
  }
}
void checkNetwork().catch((error) =>
  process.stderr.write(`${String(error?.stack ?? error).slice(0, 800)}\n`, () => app.exit(1)),
);
