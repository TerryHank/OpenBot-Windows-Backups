import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

export async function gateway(root, key, loopback) {
  const identity = randomUUID();
  const meter = join(root, "requests.json");
  const worker = spawn(
    process.env.OPENBOT_BOARD_PYTHON,
    ["-I", "-S", "-u", "-B", "-X", "utf8", resolve("src/backend/agensh/proxy/channel_gateway.py")],
    {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP },
    },
  );
  const exited = once(worker, "exit");
  worker.stderr.resume();
  worker.stdin.on("error", () => {});
  const lines = createInterface({ input: worker.stdout });
  worker.stdin.write(
    `${JSON.stringify({ identity, key, meter, loopback, run: randomUUID(), usage: join(root, "usage.jsonl") })}\n`,
  );
  const port = await Promise.race([once(lines, "line").then(([line]) => Number(line)), exited.then(() => 0)]);
  assert.ok(port > 0);
  return {
    identity,
    meter,
    url: `http://127.0.0.1:${port}/v1`,
    close: async () => {
      worker.stdin.end();
      await exited;
    },
  };
}

if (process.argv.includes("--local-only")) {
  const root = resolve(".openbot-build/organization/beta7/gateway", randomUUID());
  await mkdir(root, { recursive: true });
  let upstream = 0;
  const key = randomUUID();
  const server = createServer(async (req, res) => {
    const data = [];
    for await (const c of req) data.push(c);
    assert.equal(req.headers.authorization, `Bearer ${key}`);
    const { mode } = JSON.parse(Buffer.concat(data));
    upstream++;
    if (mode === "retry") {
      res.writeHead(503);
      res.end("unavailable");
      return;
    }
    if (mode === "redirect") {
      res.writeHead(307, { Location: "/v1/responses" });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"local","usage":{"input_tokens":10,"output_tokens":2,"output_tokens_details":{"reasoning_tokens":0}}}}\n\ndata: [DONE]\n\n',
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let proxy;
  try {
    proxy = await gateway(root, key, server.address().port);
    const request = async (mode, identity = proxy.identity) => {
      const res = await fetch(`${proxy.url}/responses`, {
        method: "POST",
        headers: { Authorization: `Bearer ${identity}`, "content-type": "application/json" },
        redirect: "manual",
        body: JSON.stringify({
          model: "Xing4.1-Preview",
          input: [{ role: "user", content: "sample" }],
          reasoning: { effort: "none" },
          mode,
          stream: true,
        }),
        signal: AbortSignal.timeout(8000),
      });
      const body = await res.text();
      if (res.ok) assert.ok(body.includes("[DONE]"));
      return res.status;
    };
    assert.equal(await request("test", "invalid"), 403);
    assert.equal(await request("retry"), 503);
    assert.equal(await request("redirect"), 307);
    const statuses = await Promise.all(Array.from({ length: 10 }, () => request("test")));
    assert.equal(statuses.filter((n) => n === 200).length, 4);
    assert.equal(await request("test"), 403);
    assert.equal(upstream, 6);
    const ledger = JSON.parse(await readFile(proxy.meter, "utf8"));
    assert.equal(ledger.length, 6);
    const totals = (await readFile(join(root, "usage.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .filter((row) => row.status === 200);
    assert.equal(totals.length, 4);
    assert.ok(totals.every((row) => row.usage?.reasoning_reported === true && row.usage.reasoning_tokens === 0));
    const summary = { upstream, statuses, redirectFollowed: false, retryForwarded: false, limit: 6 };
    await writeFile(join(root, "../verification.json"), JSON.stringify(summary, null, 2));
    console.log(summary);
  } finally {
    await proxy?.close();
    server.close();
  }
}
