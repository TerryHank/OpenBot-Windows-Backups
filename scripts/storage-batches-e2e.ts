import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as nextTurn } from "node:timers/promises";
import { storageThreadSizes, storageThreads } from "../src/backend/database/storage-usage-queries";

const out = resolve(import.meta.dirname, "../.openbot-build/storage-batches");
await mkdir(out, { recursive: true });
const database = new DatabaseSync(":memory:");
let seed = 20261218;
const next = (limit: number) => {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed % limit;
};
type Timing = { elapsedMs: number; longestMs: number };
const samples: { threads: number; original: Timing; batched: Timing }[] = [];
try {
  database.exec(`CREATE TABLE projection_threads(thread_id TEXT PRIMARY KEY,agent_id TEXT,title TEXT);
 CREATE TABLE projection_channel_contexts(thread_id TEXT);
 CREATE TABLE projection_thread_messages(thread_id TEXT, message_json TEXT);
 CREATE INDEX messages_by_thread ON projection_thread_messages(thread_id);`);
  const addThread = database.prepare("INSERT INTO projection_threads VALUES (?,?,?)");
  const addMessage = database.prepare("INSERT INTO projection_thread_messages VALUES (?,?)");
  const addChannel = database.prepare("INSERT INTO projection_channel_contexts VALUES (?)");
  const expected = new Map<string, { messageCount: number; bytes: number }>();
  for (let i = 0; i < 513; i++) {
    const key = `thread-${i}`;
    const agent = `agent-${i % 2}`;
    addThread.run(key, agent, key);
    const messageCount = next(13);
    let bytes = 0;
    for (let j = 0; j < messageCount; j++) {
      const message = JSON.stringify({ text: "中文🦀\n".repeat(next(42)), id: j });
      addMessage.run(key, message);
      bytes += Buffer.byteLength(message);
    }
    if (i % 31 === 0) addChannel.run(key);
    else expected.set(key, { messageCount, bytes });
  }
  for (let i = 0; i < 12; i++) {
    const threads = storageThreads(database, i % 3 === 0 ? "agent-1" : undefined);
    assert.equal(
      threads.length,
      [...expected.keys()].filter((key) => i % 3 !== 0 || Number(key.slice(7)) % 2 === 1).length,
    );
    const read = async (original: boolean) => {
      const start = performance.now();
      const sizes = new Map<string, { messageCount: number; bytes: number }>();
      let longestMs = 0;
      const width = original ? 1 : 16;
      for (let offset = 0; offset < threads.length; offset += width) {
        const before = performance.now();
        const batch = threads.slice(offset, offset + width);
        if (original) {
          for (const { threadId } of batch) {
            const row = database
              .prepare(
                "SELECT COUNT(*) AS message_count, COALESCE(SUM(length(CAST(message_json AS BLOB))), 0) AS bytes FROM projection_thread_messages WHERE thread_id = ?",
              )
              .get(threadId);
            sizes.set(threadId, { messageCount: Number(row?.message_count), bytes: Number(row?.bytes) });
          }
        } else {
          const results = storageThreadSizes(database, batch);
          for (const { threadId } of batch) sizes.set(threadId, results.get(threadId) ?? { messageCount: 0, bytes: 0 });
        }
        longestMs = Math.max(longestMs, performance.now() - before);
        await nextTurn();
      }
      const elapsedMs = performance.now() - start;
      for (const { threadId } of threads) assert.deepEqual(sizes.get(threadId), expected.get(threadId));
      return { elapsedMs, longestMs };
    };
    const first = await read(i % 2 === 0);
    const second = await read(i % 2 !== 0);
    samples.push({
      threads: threads.length,
      original: i % 2 === 0 ? first : second,
      batched: i % 2 === 0 ? second : first,
    });
  }
  const sum = (name: "original" | "batched") => samples.reduce((s, row) => s + row[name].elapsedMs, 0);
  await writeFile(
    join(out, "report.json"),
    JSON.stringify({ seed: 20261218, samples, speedup: sum("original") / sum("batched") }, null, 2),
  );
} finally {
  database.close();
}
