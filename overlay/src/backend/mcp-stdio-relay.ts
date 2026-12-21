import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  deserializeMessage,
  STDIO_DEFAULT_MAX_BUFFER_SIZE,
  serializeMessage,
} from "@modelcontextprotocol/sdk/shared/stdio.js";
import {
  CallToolResultSchema,
  ErrorCode,
  isJSONRPCErrorResponse,
  isJSONRPCNotification,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCErrorResponse,
  type JSONRPCMessage,
  type JSONRPCRequest,
  type JSONRPCResultResponse,
  type RequestId,
} from "@modelcontextprotocol/sdk/types.js";
import { sourceText } from "@openbot/i18n/source";
import { Effect, type Semaphore } from "effect";
import { cliSpawnTarget } from "./cli";
import {
  boundedError,
  MCP_STDIO_PROBE_TIMEOUT_MS,
  MCP_TOOL_CALL_TIMEOUT_MS,
  type McpToolArguments,
  type McpToolCallResult,
} from "./mcp-probe";
import type { StdioCatalog } from "./pi-mcp-catalog";
import type { SpawnTarget } from "./process-confinement";
import { type ProcessLaunch, type StreamedProcess, stopUnspawned } from "./process-launch";
import { type ProviderClientOperationError, providerCall, providerFailure } from "./provider-client-effects";
import { endProcessGroupOnExit, PROVIDER_PROCESS_GROUP } from "./provider-process-group";
import { stopWindowsProcessTree } from "./windows-process-tree";

export interface StdioMcpLaunch {
  catalog?: StdioCatalog | undefined;
  startupGate?: Semaphore.Semaphore;
  command: string;
  args: readonly string[];
  env: Record<string, string>;
  cwd: string;
  onStartAbandoned?: () => void;
  onFirstInitialize?: () => void;
  launchProcess?: ProcessLaunch | undefined;
}

export type RelayedMcpToolOutcome = { result: McpToolCallResult } | { error: string };

export interface StdioMcpRelay {
  url: string;
  token: string;
  prepare: () => void;
  close: () => Effect.Effect<void, ProviderClientOperationError>;
  callTool: (name: string, args: McpToolArguments) => Effect.Effect<RelayedMcpToolOutcome | null>;
}

type OwnAnswer = (answer: JSONRPCResultResponse | JSONRPCErrorResponse | null) => void;

type ServerAnswer = JSONRPCResultResponse | JSONRPCErrorResponse;

interface Handshake {
  request: RequestId;
  reply: RequestId;
  client: string;
  answer: ServerAnswer | null;
}

interface ServerOutput {
  listRequest?: RequestId;
  onListed?: () => void;
  transport: StreamableHTTPServerTransport | null;
  pending: Set<RequestId>;
  own: Map<RequestId, OwnAnswer>;
  handshake: Handshake | null;
  kept: boolean;
  startSettled: boolean;
  ended: boolean;
}

interface ServerProcess {
  readonly child: StreamedProcess;
  readonly forceStop: () => void;
}

interface RunningServer {
  child: StreamedProcess;
  server: ServerProcess;
  initialized: boolean;
  output: ServerOutput;
  keptUntil: ReturnType<typeof setTimeout> | null;
}

const STOP_GRACE_MS = 2_000;

const OUTPUT_DRAIN_MS = 1_000;

export const startStdioMcpRelay = Effect.fn("StdioMcpRelay.start")(function* (launch: StdioMcpLaunch) {
  const token = randomBytes(32).toString("base64url");
  const expected = Buffer.from(`Bearer ${token}`);
  const transports = new Set<StreamableHTTPServerTransport>();
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  const children = new Set<ServerProcess>();
  const running: RunningServer[] = [];
  let starting: RunningServer | null = null;
  let prepared: RunningServer | null = null;
  let preparationAttempted = false;
  let initializedOnce = false;
  let closing = false;

  const authorized = (request: IncomingMessage) => {
    const header = Buffer.from(request.headers.authorization ?? "");
    return header.length === expected.length && timingSafeEqual(header, expected);
  };

  const launchServer = (transport: StreamableHTTPServerTransport | null) => {
    const output: ServerOutput = {
      transport,
      pending: new Set(),
      own: new Map(),
      handshake: null,
      kept: false,
      startSettled: false,
      ended: false,
    };
    const server = startServer(launch, output);
    const { child } = server;
    const entry: RunningServer = { child, server, initialized: false, output, keptUntil: null };
    const forget = () => {
      children.delete(server);
      if (entry.keptUntil) clearTimeout(entry.keptUntil);
      if (starting === entry) starting = null;
      if (prepared === entry) prepared = null;
      const index = running.indexOf(entry);
      if (index >= 0) running.splice(index, 1);
    };
    children.add(server);
    running.push(entry);
    child.once("exit", forget);
    child.once("error", forget);
    return entry;
  };

  const prepare = () => {
    if (closing || initializedOnce || preparationAttempted || running.length) return;
    preparationAttempted = true;
    try {
      const entry = launchServer(null);
      prepared = entry;
      entry.keptUntil = setTimeout(() => {
        if (prepared !== entry || closing) return;
        prepared = null;
        void stopServer(entry.server);
      }, MCP_STDIO_PROBE_TIMEOUT_MS);
    } catch {
      prepared = null;
    }
  };

  const adoptStartingServer = (transport: StreamableHTTPServerTransport, request: JSONRPCRequest) => {
    const entry = starting;
    const handshake = entry?.output.handshake;
    if (!entry || !handshake || handshake.client !== handshakeClient(request)) return null;
    starting = null;
    if (handshake.answer && isJSONRPCErrorResponse(handshake.answer)) {
      void stopServer(entry.server);
      return null;
    }
    entry.output.transport = transport;
    handshake.reply = request.id;
    if (handshake.answer) void transport.send({ ...handshake.answer, id: request.id }).catch(() => undefined);
    else entry.output.pending.add(request.id);
    return entry;
  };

  const keepStarting = (entry: RunningServer) => {
    const handshake = entry.output.handshake;
    if (starting || !handshake || !running.includes(entry)) return false;
    if (handshake.answer && isJSONRPCErrorResponse(handshake.answer)) return false;
    entry.output.transport = null;
    entry.output.pending.clear();
    entry.output.kept = true;
    starting = entry;
    entry.keptUntil ??= setTimeout(() => giveUpUnansweredStart(entry), MCP_STDIO_PROBE_TIMEOUT_MS);
    return true;
  };

  const giveUpUnansweredStart = (entry: RunningServer) => {
    if (closing || entry.output.handshake?.answer) return;
    if (starting === entry) starting = null;
    reportFailedStart(launch, entry.output);
    void stopServer(entry.server);
  };

  const open = (response: ServerResponse) => {
    let live: RunningServer | null = null;
    let abandoned = false;
    let closed = false;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomBytes(16).toString("hex"),
      onsessioninitialized: (id) => {
        sessions.set(id, transport);
      },
    });
    transports.add(transport);
    let saved: JSONRPCRequest | undefined;
    let delayed: JSONRPCMessage[] | undefined;
    let used = false;
    const forward = (message: JSONRPCMessage) => {
      if (!live || closed || closing) return;
      const output = live.output;
      if (isJSONRPCRequest(message)) {
        if (message.method !== "initialize" && message.method !== "tools/list") used = true;
        output.pending.add(message.id);
        if (message.method === "tools/list" && !message.params?.cursor) output.listRequest = message.id;
      }
      if (isJSONRPCNotification(message) && message.method === "notifications/initialized") live.initialized = true;
      live.child.stdin?.write(serializeMessage(message));
    };
    const connect = (request: JSONRPCRequest, first: JSONRPCMessage) => {
      const entry = launchServer(transport);
      live = entry;
      delayed = [first];
      const id = `openbot-init-${randomBytes(12).toString("hex")}`;
      const finish: OwnAnswer = (answer) => {
        if (!entry.output.own.delete(id)) return;
        clearTimeout(timer);
        const queue = delayed ?? [];
        delayed = undefined;
        if (closed || closing) return;
        if (!answer || isJSONRPCErrorResponse(answer)) {
          launch.catalog?.invalidate();
          for (const item of queue)
            if (isJSONRPCRequest(item))
              void transport
                .send({
                  jsonrpc: "2.0",
                  id: item.id,
                  error: {
                    code: ErrorCode.InternalError,
                    message: sourceText("error.backend.mcpServerStoppedDuringCall"),
                  },
                })
                .catch(() => undefined);
          void transport.close().catch(() => undefined);
          return;
        }
        entry.output.handshake = { request: id, reply: id, client: handshakeClient(request), answer };
        forward({ jsonrpc: "2.0", method: "notifications/initialized" });
        for (const item of queue) forward(item);
      };
      const timer = setTimeout(() => finish(null), MCP_STDIO_PROBE_TIMEOUT_MS);
      timer.unref();
      entry.output.own.set(id, finish);
      entry.child.stdin.write(serializeMessage({ ...request, id }));
    };
    transport.onmessage = (message) => {
      if (closing || closed) return;
      if (delayed) {
        if (isJSONRPCNotification(message) && message.method === "notifications/cancelled") {
          const requestId = message.params?.requestId;
          delayed = delayed.filter((item) => !isJSONRPCRequest(item) || item.id !== requestId);
        } else delayed.push(message);
        return;
      }
      const initialize = isJSONRPCRequest(message) && message.method === "initialize" ? message : null;
      if (!live && launch.catalog) {
        const request = initialize ?? saved;
        const snapshot = request && launch.catalog.get(handshakeClient(request));
        if (initialize && snapshot) {
          saved = initialize;
          void transport.send({ jsonrpc: "2.0", id: initialize.id, result: snapshot.hello }).catch(() => undefined);
          return;
        }
        if (saved) {
          if (isJSONRPCNotification(message) && message.method === "notifications/initialized") return;
          if (snapshot && isJSONRPCRequest(message) && message.method === "tools/list" && !message.params?.cursor) {
            void transport.send({ jsonrpc: "2.0", id: message.id, result: snapshot.list }).catch(() => undefined);
            return;
          }
          connect(saved, message);
          return;
        }
      }
      if (!live && initialize) {
        live = adoptStartingServer(transport, initialize);
        if (live) return;
        if (prepared && !prepared.output.ended && prepared.child.stdin.writable) {
          live = prepared;
          prepared = null;
          if (live.keptUntil) clearTimeout(live.keptUntil);
          live.keptUntil = null;
          live.output.transport = transport;
        }
      }
      live ??= launchServer(transport);
      const output = live.output;
      if (initialize && launch.catalog) {
        const entry = live;
        output.onListed = () => {
          if (used || entry.keptUntil || closed || closing) return;
          entry.keptUntil = setTimeout(() => {
            entry.keptUntil = null;
            if (
              used ||
              closed ||
              closing ||
              live !== entry ||
              output.transport !== transport ||
              output.pending.size ||
              output.own.size ||
              !launch.catalog?.get(handshakeClient(initialize))
            )
              return;
            saved = initialize;
            live = null;
            output.transport = null;
            output.startSettled = true;
            void stopServer(entry.server);
          }, 15000);
          entry.keptUntil.unref();
        };
      }
      if (initialize && !output.handshake)
        output.handshake = {
          request: initialize.id,
          reply: initialize.id,
          client: handshakeClient(initialize),
          answer: null,
        };
      forward(message);
      if (initialize && !initializedOnce) {
        initializedOnce = true;
        launch.onFirstInitialize?.();
      }
    };
    const settleAbandonedStart = (entry: RunningServer) => {
      if (keepStarting(entry)) return;
      entry.output.kept = true;
      reportFailedStart(launch, entry.output);
      entry.output.startSettled = true;
      void stopServer(entry.server);
    };
    transport.onclose = () => {
      closed = true;
      delayed = undefined;
      transports.delete(transport);
      if (transport.sessionId) sessions.delete(transport.sessionId);
      if (!live || live.output.transport !== transport) return;
      if (abandoned) return settleAbandonedStart(live);
      if (live.output.ended) return;
      live.output.startSettled = true;
      void stopServer(live.server);
    };
    response.once("close", () => {
      if (response.writableFinished || closing) return;
      abandoned = true;
      if (!closed) {
        void transport.close().catch(() => undefined);
        return;
      }
      if (live && live.output.transport === transport && !live.output.startSettled) settleAbandonedStart(live);
    });
    return transport;
  };

  const dispatch = (request: IncomingMessage, response: ServerResponse, existing?: StreamableHTTPServerTransport) => {
    const transport = existing ?? open(response);
    void transport
      .handleRequest(request, response)
      .catch(() => {
        if (!response.headersSent) response.writeHead(500).end();
      })
      .finally(() => {
        if (!existing && !transport.sessionId) void transport.close();
      });
  };

  const handle = (request: IncomingMessage, response: ServerResponse) => {
    if (!authorized(request)) {
      response.writeHead(401).end();
      return;
    }
    const id = request.headers["mcp-session-id"];
    const existing = typeof id === "string" ? sessions.get(id) : undefined;
    if (typeof id === "string" && !existing) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } }));
      return;
    }
    if (!launch.startupGate || existing || request.method !== "POST") return dispatch(request, response, existing);
    const abort = new AbortController();
    response.once("close", () => abort.abort());
    Effect.runFork(
      launch.startupGate.withPermit(
        Effect.callback<void>((resume) => {
          if (closing || response.destroyed) return resume(Effect.void);
          const done = () => resume(Effect.void);
          response.once("finish", done);
          const release = setTimeout(done, 12000);
          release.unref();
          dispatch(request, response);
          return Effect.sync(() => {
            clearTimeout(release);
            response.off("finish", done);
          });
        }),
      ),
      { signal: abort.signal },
    );
  };

  const callTool = (name: string, args: McpToolArguments) =>
    Effect.callback<RelayedMcpToolOutcome | null>((resume, signal) => {
      const target = running.findLast((entry) => entry.initialized && entry.child.stdin?.writable === true);
      if (closing || !target) return resume(Effect.succeed(null));
      const id = `openbot-${randomBytes(12).toString("hex")}`;
      target.output.own.set(id, (answer) => {
        target.output.own.delete(id);
        resume(Effect.succeed(relayedOutcome(answer)));
      });
      target.child.stdin?.write(
        serializeMessage({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
      );
      signal.addEventListener("abort", () => {
        if (!target.output.own.delete(id)) return;
        target.child.stdin?.write(
          serializeMessage({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } }),
        );
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: MCP_TOOL_CALL_TIMEOUT_MS,
        orElse: () =>
          Effect.succeed({
            error: sourceText("error.backend.mcpServerNoAnswer", { seconds: MCP_TOOL_CALL_TIMEOUT_MS / 1000 }),
          }),
      }),
    );

  const server = createServer(handle);
  yield* providerCall(
    () =>
      new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve();
        });
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    return yield* Effect.fail(providerFailure(new Error("The MCP server relay has no port.")));
  }
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    prepare,
    close: () =>
      providerCall(async () => {
        closing = true;
        for (const entry of running) {
          entry.output.startSettled = true;
          if (entry.keptUntil) clearTimeout(entry.keptUntil);
        }
        prepared = null;
        const closed = new Promise<void>((resolve) => server.close(() => resolve()));
        server.closeAllConnections();
        await Promise.all([...transports].map((transport) => transport.close().catch(() => undefined)));
        await Promise.all([...children].map(stopServer));
        await closed;
      }),
    callTool,
  } satisfies StdioMcpRelay;
});

function relayedOutcome(answer: JSONRPCResultResponse | JSONRPCErrorResponse | null): RelayedMcpToolOutcome {
  if (answer === null) return { error: sourceText("error.backend.mcpServerStoppedDuringCall") };
  if (!isJSONRPCResultResponse(answer)) return { error: boundedError(answer.error.message) };
  const decoded = CallToolResultSchema.safeParse(answer.result);
  return decoded.success ? { result: decoded.data } : { error: boundedError(decoded.error.message) };
}

function reportFailedStart(launch: StdioMcpLaunch, output: ServerOutput): void {
  const answer = output.handshake?.answer;
  if (!output.kept || output.startSettled || (answer && isJSONRPCResultResponse(answer))) return;
  output.startSettled = true;
  launch.onStartAbandoned?.();
}

function handshakeClient(request: JSONRPCRequest): string {
  return JSON.stringify([request.params?.protocolVersion, request.params?.capabilities]);
}

function spawnServer(launch: StdioMcpLaunch, target: SpawnTarget): ServerProcess {
  const launchProcess = launch.launchProcess;
  if (launchProcess) {
    const child = launchProcess({
      command: target.command,
      args: target.args,
      ...(launch.cwd ? { cwd: launch.cwd } : {}),
      env: launch.env,
      windowsVerbatimArguments: target.windowsVerbatimArguments,
    });
    return { child, forceStop: () => child.kill("SIGKILL") };
  }
  const child = spawn(target.command, target.args, {
    ...(launch.cwd ? { cwd: launch.cwd } : {}),
    env: launch.env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: PROVIDER_PROCESS_GROUP,
    windowsVerbatimArguments: target.windowsVerbatimArguments,
    windowsHide: true,
  });
  endProcessGroupOnExit(child);
  const pid = child.pid;
  return {
    child,
    forceStop: () => {
      if (pid === undefined) return;
      try {
        process.kill(PROVIDER_PROCESS_GROUP ? -pid : pid, "SIGKILL");
      } catch {}
    },
  };
}

class StdioLines {
  #bytes = Buffer.alloc(0);
  #length = 0;

  #append(part: Buffer) {
    const next = this.#length + part.length;
    if (next > this.#bytes.length) {
      const capacity = Math.min(STDIO_DEFAULT_MAX_BUFFER_SIZE, Math.max(next, this.#bytes.length * 2));
      const grown = Buffer.alloc(capacity);
      this.#bytes.copy(grown, 0, 0, this.#length);
      this.#bytes = grown;
    }
    part.copy(this.#bytes, this.#length);
    this.#length = next;
  }

  push(chunk: Buffer, consume: (line: string) => void): boolean {
    if (this.#length + chunk.length > STDIO_DEFAULT_MAX_BUFFER_SIZE) return false;
    let start = 0;
    for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
      let line: string;
      if (this.#length === 0) line = chunk.toString("utf8", start, end);
      else {
        this.#append(chunk.subarray(start, end));
        line = this.#bytes.toString("utf8", 0, this.#length);
        this.#length = 0;
        this.#bytes = Buffer.alloc(0);
      }
      start = end + 1;
      consume(line.endsWith("\r") ? line.slice(0, -1) : line);
    }
    if (start < chunk.length) this.#append(chunk.subarray(start));
    return true;
  }
}

function startServer(launch: StdioMcpLaunch, output: ServerOutput): ServerProcess {
  const server = spawnServer(launch, cliSpawnTarget(launch.command, launch.args));
  const { child } = server;
  child.stderr.resume();
  const buffer = new StdioLines();
  let finished = false;
  const end = () => {
    if (finished) return;
    finished = true;
    reportFailedStart(launch, output);
    for (const answer of [...output.own.values()]) answer(null);
    const { transport, pending } = output;
    const ids = [...pending];
    pending.clear();
    if (!transport) return;
    const message = sourceText("error.backend.mcpServerStoppedDuringCall");
    const answers = ids.map((id) =>
      transport.send({ jsonrpc: "2.0", id, error: { code: ErrorCode.InternalError, message } }).catch(() => undefined),
    );
    void Promise.all(answers)
      .then(() => transport.close())
      .catch(() => undefined);
  };
  const receive = (line: string) => {
    let message: ReturnType<typeof deserializeMessage>;
    try {
      message = deserializeMessage(line);
    } catch {
      return;
    }
    if (isJSONRPCNotification(message) && message.method === "notifications/tools/list_changed")
      launch.catalog?.invalidate();
    if ((isJSONRPCResultResponse(message) || isJSONRPCErrorResponse(message)) && message.id !== undefined) {
      const ownAnswer = output.own.get(message.id);
      if (ownAnswer) {
        ownAnswer(message);
        return;
      }
      output.pending.delete(message.id);
      const handshake = output.handshake;
      if (message.id === output.listRequest) {
        delete output.listRequest;
        if (
          launch.catalog &&
          handshake?.answer &&
          isJSONRPCResultResponse(handshake.answer) &&
          isJSONRPCResultResponse(message)
        ) {
          launch.catalog.save(handshake.client, handshake.answer.result, message.result);
          output.onListed?.();
        }
      }
      if (handshake && !handshake.answer && message.id === handshake.request) {
        handshake.answer = message;
        if (isJSONRPCErrorResponse(message)) reportFailedStart(launch, output);
        output.pending.delete(handshake.reply);
        void output.transport?.send({ ...message, id: handshake.reply }).catch(() => undefined);
        return;
      }
    }
    void output.transport?.send(message).catch(() => undefined);
  };
  child.stdout?.on("data", (chunk: Buffer) => {
    if (finished || buffer.push(chunk, receive)) return;
    end();
    if (!output.transport) {
      output.ended = true;
      void stopServer(server);
    }
  });
  child.stdin?.on("error", () => undefined);
  const exited = () => {
    output.ended = true;
    end();
  };
  child.once("error", exited);
  child.once("exit", () => {
    const stdout = child.stdout;
    if (!stdout || stdout.readableEnded || stdout.destroyed) return exited();
    const drained = () => {
      clearTimeout(limit);
      stdout.off("end", drained);
      stdout.off("close", drained);
      exited();
    };
    const limit = setTimeout(drained, OUTPUT_DRAIN_MS);
    stdout.once("end", drained);
    stdout.once("close", drained);
  });
  return server;
}

function stopServer({ child, forceStop }: ServerProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  if (process.platform === "win32") return Effect.runPromise(stopWindowsServerTree(child));
  return new Promise((resolve) => {
    const kill = setTimeout(forceStop, STOP_GRACE_MS);
    const stopped = () => {
      clearTimeout(kill);
      child.off("exit", stopped);
      child.off("error", stopped);
      resolve();
    };
    child.once("exit", stopped);
    child.once("error", stopped);
    child.stdin.end();
    if (!child.kill("SIGTERM")) stopped();
  });
}

const stopWindowsServerTree = (child: StreamedProcess): Effect.Effect<void> =>
  stopUnspawned(child) ? Effect.void : stopWindowsProcessTree(child).pipe(Effect.ignore);
