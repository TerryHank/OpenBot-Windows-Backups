import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { PiAgentClient } from "../src/backend/pi-client";
import { runTurn, startThread } from "./provider-fakes/host";

const out = resolve(import.meta.dirname, "../.openbot-build/live23");
await mkdir(out, { recursive: true });
const dir = await mkdtemp(join(out, "cancel-"));
const server = join(dir, "queue.cjs");
const command = join(dir, process.platform === "win32" ? "pi.cmd" : "pi");
await writeFile(
  server,
  `
const write=value=>process.stdout.write(JSON.stringify(value)+"\\n");
const answer=(cmd,data={})=>write({id:cmd.id,type:"response",success:true,command:cmd.type,data});
let clear;
let aborted=false;
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
 const cmd=JSON.parse(line);
 if(cmd.type==="get_state")return answer(cmd,{sessionFile:__filename});
 if(cmd.type==="clear_queue"){clear=cmd;return}
 if(cmd.type==="abort"){
   if(!clear||aborted)throw Error("Unexpected abort");
   aborted=true;
   answer(clear);
   answer(cmd);
   write({type:"agent_settled"});
   return;
 }
 if(cmd.type==="prompt"){
   answer(cmd,{disposition:"started"});
   if(aborted){
     write({type:"message_end",message:{role:"assistant",content:[{type:"text",text:"restored"}],stopReason:"stop"}});
     write({type:"agent_settled"});
   }
   return;
 }
 answer(cmd);
});
`,
);
await writeFile(
  command,
  process.platform === "win32"
    ? `@echo off\r\n"${process.execPath}" "${server}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${server}" "$@"\n`,
  { mode: 0o755 },
);
const client = new PiAgentClient(
  { executable: command, version: "1.0.0", source: "system" },
  { providerStateDirectory: dir },
);
try {
  client.start();
  const thread = await startThread(client, { cwd: dir });
  const started = Promise.withResolvers<void>();
  client.on("notification", (event) => {
    if (event.method === "turn/started") started.resolve();
  });
  const first = runTurn(client, thread, { text: "wait", answerOptional: true, timeoutMs: 8000 });
  first.catch(() => undefined);
  await started.promise;
  const time = performance.now();
  await Effect.runPromise(
    client.request("turn/interrupt", { threadId: thread }, () => undefined).pipe(Effect.timeout(5000)),
  );
  const result = await first;
  assert.equal(result.status, "interrupted");
  const elapsedMs = performance.now() - time;
  const next = await runTurn(client, thread, { timeoutMs: 5000 });
  assert.equal(next.status, "completed");
  assert.equal(next.reply, "restored");
  await writeFile(
    join(out, "cancel.json"),
    JSON.stringify({ elapsedMs, interrupted: true, nextTurnCompleted: true }, null, 2),
  );
} finally {
  await Effect.runPromise(client.stop());
}
