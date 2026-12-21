import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { Effect } from "effect";
import { McpGateway } from "../src/backend/agent/mcp-gateway.ts";
import { mcpProviderFailureKind } from "../src/backend/agent/provider-diagnostics.ts";
import {
  mcpChildEnvironment,
  mcpFetch,
  mcpProxyFor,
  refreshMcpNetwork,
  useMcpProxySource,
} from "../src/backend/mcp-network.ts";
import { mcpHandoffHeaders, usableMcpServer } from "../src/backend/mcp-provider-shapes.ts";

const out = resolve(".openbot-build/mcp-recovery");
await mkdir(out, { recursive: true });
const listen = async (server) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
};
let starts = 0;
let lists = 0;
let toolCalls = 0;
let observed = 0;
const errors = [];
const sockets = new Set();
const fixture = createServer(async (req, res) => {
  try {
    if (req.url === "/local") {
      res.end("local");
      return;
    }
    if (req.url === "/remote") {
      assert.equal(req.headers.authorization, "Bearer example");
      observed++;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools: [] } }));
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    let raw = "";
    for await (const data of req) raw += data;
    const message = JSON.parse(raw);
    if (message.id === undefined) {
      res.writeHead(202).end();
      return;
    }
    let result = {};
    if (message.method === "initialize") {
      starts++;
      result = {
        protocolVersion: message.params.protocolVersion,
        serverInfo: { name: "fixture", version: "1" },
        capabilities: { tools: {} },
      };
    }
    if (message.method === "tools/list") {
      lists++;
      result = { tools: [] };
    }
    if (message.method === "tools/call") toolCalls++;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  } catch (error) {
    errors.push(error.name);
    res.writeHead(500).end();
  }
});
const direct = await listen(fixture);
const proxy = createServer((_req, res) => res.writeHead(403).end());
let connects = 0;
proxy.on("connect", (req, socket) => {
  if (req.url !== "outside.invalid:80") {
    errors.push("unexpected destination");
    socket.destroy();
    return;
  }
  connects++;
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
  socket.write("HTTP/1.1 200 OK\r\n\r\n");
  fixture.emit("connection", socket);
});
const address = await listen(proxy);
let loads = 0;
const config = (name, url) => ({
  id: name,
  name,
  enabled: true,
  transport: "http",
  command: "",
  args: [],
  env: [],
  envPassthrough: [],
  workingDirectory: "",
  headers: [],
  url,
});
const local = config("local-check", `${direct}/mcp`);
const remote = {
  ...config("remote-check", "http://outside.invalid/remote"),
  headers: [{ key: "Authorization", value: "Bearer example" }],
};
const stale = config("stale", `${direct}/mcp`);
let enabled = [local, remote, stale];
let refreshed = 0;
let resolveRefresh;
const completed = new Promise((done) => {
  resolveRefresh = done;
});
const gateway = new McpGateway({
  servers: { listEnabled: () => enabled },
  credentials: {},
  computerUseMcpServer: () => null,
  logger: { warn: () => {} },
  hooks: {
    emitError: () => {},
    refreshAllAgentRuntimes: (timing) =>
      Effect.sync(() => {
        assert.equal(timing, "after-background-work");
        refreshed++;
        resolveRefresh();
      }),
  },
});
try {
  const original = process.env.HTTPS_PROXY;
  useMcpProxySource(async () => {
    loads++;
    return { http: address, https: address, noProxy: "*.internal.example,[::1],localhost" };
  });
  await Promise.all(Array.from({ length: 20 }, () => Effect.runPromise(refreshMcpNetwork())));
  assert.equal(loads, 1);
  for (const host of [
    "localhost",
    "127.0.0.1",
    "[::1]",
    "192.168.10.9",
    "172.26.21.9",
    "10.0.0.8",
    "169.254.0.1",
    "[fe80::abcd]",
    "[fd00::1]",
    "[::ffff:192.168.1.1]",
    "pc.local",
    "server",
    "service.internal.example",
  ]) {
    assert.equal(mcpProxyFor(new URL(`http://${host}/mcp`)), undefined, host);
  }
  assert.equal(mcpProxyFor(new URL(remote.url)), address);
  assert.equal(mcpProxyFor(new URL("https://colaboratory.googleapis.com/")), address);
  assert.equal(process.env.HTTPS_PROXY, original);
  assert.equal(mcpChildEnvironment().HTTPS_PROXY, address);
  assert.ok(!mcpChildEnvironment().NO_PROXY.includes("[::1]"));
  assert.equal(await (await mcpFetch(`${direct}/local`)).text(), "local");
  assert.equal(connects, 0);
  const endpoint = (config, id) => gateway.endpoint(config, id);
  const near = await Effect.runPromise(usableMcpServer(local, undefined, endpoint));
  assert.equal(near.url, local.url);
  assert.equal(near.proxied, false);
  const far = await Effect.runPromise(usableMcpServer(remote, undefined, endpoint));
  assert.equal(far.proxied, true);
  assert.equal(new URL(far.url).hostname, "127.0.0.1");
  const headers = mcpHandoffHeaders(far);
  assert.notEqual(headers.Authorization, "Bearer example");
  const response = await fetch(far.url, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/list" }),
  });
  await response.text();
  assert.equal(response.status, 200);
  assert.equal(observed, 1);
  assert.equal(connects, 1);
  assert.equal(mcpProviderFailureKind("MCP error -32001"), "timeout");
  gateway.recordFailedStart(local, true);
  gateway.recordFailedStart(local, true);
  gateway.recordFailedStart(stale, true);
  enabled = [local, remote];
  let timer;
  try {
    await Promise.race([
      completed,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("No recovery")), 10000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  assert.equal(starts, 1);
  assert.equal(lists, 1);
  assert.equal(refreshed, 1);
  assert.equal(toolCalls, 0);
  useMcpProxySource(async () => undefined);
  await Effect.runPromise(refreshMcpNetwork());
  assert.equal(mcpChildEnvironment().HTTPS_PROXY, undefined);
  assert.equal(await (await mcpFetch(`${direct}/local`)).text(), "local");
  assert.deepEqual(errors, []);
  const result = {
    passed: true,
    loads,
    connects,
    observed,
    starts,
    lists,
    refreshed,
    toolCalls,
    proxyDisabled: true,
    privateDestinations: 13,
  };
  await writeFile(resolve(out, "routing.json"), JSON.stringify(result, null, 2));
  console.log(result);
} finally {
  await Effect.runPromise(gateway.close());
  for (const sock of sockets) sock.destroy();
  for (const server of [proxy, fixture]) {
    server.closeAllConnections();
    server.close();
  }
}
