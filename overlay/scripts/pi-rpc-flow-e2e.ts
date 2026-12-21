import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { PiRpc } from "../src/backend/pi-rpc";

const directory = resolve(import.meta.dirname, "../.openbot-build/live23");
await mkdir(directory, { recursive: true });
const server = join(directory, "flow.cjs");
await writeFile(
  server,
  `
const {once}=require("node:events");
const lines=require("node:readline").createInterface({input:process.stdin});
const text="中文🦀".repeat(600000);
const write=async buffer=>{if(!process.stdout.write(buffer))await once(process.stdout,"drain")};
lines.on("line",async line=>{
 const {id,seed}=JSON.parse(line);
 const payload=Buffer.from(JSON.stringify({type:"response",id,success:true,data:{text,seed}})+"\\r\\n");
 await write(Buffer.from("invalid\\n\\n"+JSON.stringify({type:"test",seed})+"\\n"));
 for(let n=0;n<payload.length;){
  const end=n+4093+((n+seed*17)%12289);
  await write(payload.subarray(n,end));
  n=end;
 }
});
`,
);
const client = new PiRpc((text) => text);
const events: unknown[] = [];
client.on("record", (record) => events.push(record.seed));
const samples = [];
let last = performance.now();
let maxGap = 0;
const measure = () => {
  const now = performance.now();
  maxGap = Math.max(maxGap, now - last);
  last = now;
};
client.start({ command: process.execPath, args: [server], windowsVerbatimArguments: false }, directory, {});
const tick = setInterval(measure, 4);
const expected = "中文🦀".repeat(600000);
try {
  for (let seed = 0; seed < 10; seed++) {
    const t = performance.now();
    last = t;
    maxGap = 0;
    const result = await Effect.runPromise(client.request({ type: "get_state", seed }));
    measure();
    const elapsedMs = last - t;
    assert.equal(result.seed, seed);
    assert.ok(result.text === expected);
    assert.equal(events[seed], seed);
    samples.push({ elapsedMs, maxGap });
  }
  assert.equal(events.length, 10);
  const report = { bytes: Buffer.byteLength(expected), samples };
  await writeFile(join(directory, "pi-flow.json"), JSON.stringify(report, null, 2));
} finally {
  clearInterval(tick);
  await Effect.runPromise(client.stop());
}
