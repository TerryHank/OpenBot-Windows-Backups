import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ClientSideConnection } from "@agentclientprotocol/sdk";
import { AcpAgentClient } from "../src/backend/acp-client";
import { DEFAULT_ACP_FLAVOR } from "../src/backend/acp-flavor";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { runTurn, startThread } from "./provider-fakes/host";

const out = resolve(import.meta.dirname, "../.openbot-build/acp-silent-cancel");
await mkdir(out, { recursive: true });
const workspace = await mkdtemp(join(out, "workspace-"));
const executable = process.execPath;
const fixture = join(import.meta.dirname, "provider-fakes/agents/stall.ts");
const client = new AcpAgentClient({ executable, version: "1.0.0", source: "system" }, 5000, {
  provider: "cline",
  flavor: DEFAULT_ACP_FLAVOR,
  argv: ["--import", "tsx", fixture],
  env: {},
  signInMessage: "Fixture needs sign-in.",
  turnStallMs: 500,
});
const originalCancel = ClientSideConnection.prototype.cancel;
let cancellations = 0;
ClientSideConnection.prototype.cancel = () => {
  cancellations++;
  return new Promise(() => undefined);
};
try {
  client.start();
  const thread = await startThread(client, { cwd: workspace, model: "fake-alpha" });
  const started = performance.now();
  const stalled = await runTurn(client, thread, { text: "hang", model: "fake-alpha", timeoutMs: 16000 });
  const elapsedMs = performance.now() - started;
  assert.equal(stalled.status, "failed");
  assert.ok(stalled.error);
  assert.equal(cancellations, 1);
  ClientSideConnection.prototype.cancel = originalCancel;
  const recovered = await runTurn(client, thread, { model: "fake-alpha", timeoutMs: 5000 });
  assert.equal(recovered.status, "completed");
  assert.ok(recovered.reply);
  await writeFile(
    join(out, "report.json"),
    JSON.stringify({ ok: true, elapsedMs, cancellations, nextTurnCompleted: true }, null, 2),
  );
} finally {
  ClientSideConnection.prototype.cancel = originalCancel;
  await runCauseEffect(client.stop());
}
