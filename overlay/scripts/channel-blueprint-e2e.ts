import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import {
  type AgentSummary,
  CHANNEL_BLUEPRINT_CAPABILITY,
  CHANNEL_BOARD_CAPABILITY,
  CHANNEL_CHATS_CAPABILITY,
  decodeChannelPage,
  GENERAL_CHAT_BLUEPRINT_CAPABILITY,
  parseChannelCommand,
} from "@openbot/contracts/ipc";
import { CHANNEL_ROUTES } from "@openbot/contracts/team-protocol/channels-v1";
import { teamSideRouteCodec } from "@openbot/contracts/team-protocol/side-routes";
import { Effect } from "effect";
import { boardEnabled, boardFile, boardRequest, deleteChannelBoards } from "../src/backend/agensh/board";
import { generalChatAgentId } from "../src/backend/agent/general-chat";
import { ChannelImages } from "../src/backend/channel-images";
import { ChannelRequestReturns } from "../src/backend/channel-request-returns";
import { ChannelService } from "../src/backend/channel-service";
import type { ChannelAssignment } from "../src/backend/channel-store";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { MailboxStore } from "../src/backend/mailbox-store";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { HttpError } from "../src/main/team-api/http-error";
import { channelReadPage, routeChannels } from "../src/main/team-api/route-channels";

const OUT = resolve(import.meta.dirname, "../.openbot-build/channel-blueprint-e2e");
const PERSON = { id: "member-e2e", name: "Owner" };
const WAIT_MS = 5_000;

const report: {
  passed: boolean;
  board?: boolean;
  notices?: boolean;
  reviews?: boolean;
  arbitration?: boolean;
  stepDetails?: boolean;
  sharedBoard?: boolean;
  generalChat?: boolean;
  memberUpdate?: boolean;
  lifecycle?: boolean;
  ingress?: boolean;
  transactionsMs?: number[];
  budget?: boolean;
  singleCallPublication?: boolean;
  skillEvents?: boolean;
  cleanup?: boolean;
  failure?: string;
  parallel?: number;
  inputs?: number;
  replay?: boolean;
  remote?: boolean;
  denied?: boolean;
} = { passed: false };
const agent = (id: string, name: string): AgentSummary => ({
  id,
  name,
  title: "",
  description: "",
  notifications: false,
  provider: "codex",
  model: "gpt-5.5",
  reasoningEffort: "medium",
  threadId: null,
  workspacePath: "/workspace",
  preview: "",
  updatedAt: null,
  avatarSeed: id,
  avatarHue: null,
  avatarUrl: null,
});
const lead = agent("agent-lead", "Chief of Staff");
const workers = [agent("agent-one", "Ana"), agent("agent-two", "Ben"), agent("agent-three", "Cleo")];
const agents = [lead, ...workers];

mkdirSync(OUT, { recursive: true });
const directory = await mkdtemp(join(OUT, "fixture-"));
const database = new OpenBotDatabase(directory);
let channels: ChannelService | null = null;

const active = (assignment: ChannelAssignment) =>
  assignment.state === "starting" || assignment.state === "running" || assignment.state === "queued";

async function until<T>(read: () => T | undefined, what: string): Promise<T> {
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`);
    await new Promise((done) => setImmediate(done));
  }
}

try {
  await Effect.runPromise(database.initialize());
  const mailbox = new MailboxStore(directory, join(directory, "shared"), database);
  const service = new ChannelService(database, mailbox, new ChannelImages(join(directory, "channel-images")), {
    generalChatExists: (id) => id === generalChatAgentId(PERSON.id) || id === generalChatAgentId(),
    agents: () => agents,
    generate: (_agent, prompt) => {
      if (!prompt.includes("claim checker")) return Effect.die(new Error("No routing runs in this test."));
      const previous = prompt.match(/"(G\d+)": "Refresh expired provider session"/)?.[1];
      return Effect.succeed(
        previous && prompt.includes("Renew the provider login") ? `VERDICT: complete ${previous}` : "VERDICT: marginal",
      );
    },
    schedule: () => {},
    interrupt: () => Effect.void,
    busy: () => false,
    changed: () => {},
    error: (error) => {
      throw error;
    },
  });
  channels = service;
  const generalId = generalChatAgentId(PERSON.id);
  const returns = new ChannelRequestReturns(service, mailbox, {
    agentExists: (id) => id === generalId || id === generalChatAgentId() || agents.some((agent) => agent.id === id),
    taskOpen: () => false,
    delivered: () => Effect.void,
    error: (error) => {
      throw error;
    },
  });
  returns.restore();
  const channelId = randomUUID();
  await runCauseEffect(
    service.command(
      {
        type: "save",
        operationId: randomUUID(),
        channelId,
        draft: {
          name: "Launch",
          title: "Prepare the launch",
          instructions: "",
          members: agents.slice(0, 2).map((item) => ({ agentId: item.id })),
          leadAgentId: null,
        },
      },
      PERSON,
    ),
  );

  const [a, b, c] = workers.map((worker) => worker.id);
  assert.ok(a && b && c);
  const initial = service.store.get(channelId);
  assert.equal(initial.members.length, 2);
  const joinMembers = parseChannelCommand({
    type: "save",
    channelId,
    operationId: randomUUID(),
    update: true,
    draft: {
      name: initial.name,
      title: initial.title,
      instructions: initial.instructions,
      leadAgentId: initial.leadAgentId,
      members: agents.map((item) => ({ agentId: item.id })),
    },
  });
  await runCauseEffect(service.command(joinMembers, PERSON));
  await runCauseEffect(service.command(joinMembers, PERSON));
  const joined = service.store.get(channelId);
  assert.deepEqual(
    joined.members.map((item) => item.agentId),
    agents.map((item) => item.id),
  );
  assert.equal(joined.leadAgentId, null);
  report.memberUpdate = true;
  const blueprint = [
    { agentId: c, inputs: [a, b] },
    { agentId: a, inputs: [] },
    { agentId: b, inputs: [] },
  ];
  const send = {
    type: "send",
    channelId,
    operationId: randomUUID(),
    text: "Compare the two measurements.",
    recipientAgentId: null,
    replyToMessageId: null,
    attachmentDraftIds: [],
    blueprint,
  };
  const joinPlan = (count: number) => {
    const sources = Array.from({ length: count }, () => ({ agentId: randomUUID(), inputs: [] }));
    return [...sources, { agentId: c, inputs: sources.map((step) => step.agentId) }];
  };
  assert.doesNotThrow(() => parseChannelCommand({ ...send, blueprint: joinPlan(100) }));
  for (const invalid of [
    joinPlan(101),
    [],
    [...blueprint, blueprint[0]],
    [{ agentId: a, inputs: [a] }],
    [
      { agentId: a, inputs: [b] },
      { agentId: b, inputs: [a] },
    ],
    [{ agentId: a, inputs: [b] }],
  ])
    assert.throws(() => parseChannelCommand({ ...send, blueprint: invalid }));
  await assert.rejects(
    runCauseEffect(service.command(parseChannelCommand(send), { ...PERSON, unusableAgentIds: new Set([a]) })),
  );
  assert.equal(service.store.tasks(channelId).length, 0);
  const unused = (): never => {
    throw Error("Unexpected channel settings request");
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const enabled = request.headers["x-test-enabled"] === "true";
    const allowed = request.headers["x-test-allowed"] === "true";
    const reply = (code: number) => {
      response.writeHead(code).end();
      return "handled" as const;
    };
    void routeChannels(
      {
        url,
        request,
        response,
        protocol: 10,
        method: "POST",
        member: {
          ...PERSON,
          role: "member",
          username: "local",
          email: "local@example.test",
          createdAt: new Date(0).toISOString(),
          disabled: false,
        },
        sessionId: "local",
        token: "",
        sessionExpiresAt: new Date(Date.now() + 60000).toISOString(),
        fromChrome: false,
        capabilities: new Set([
          CHANNEL_CHATS_CAPABILITY,
          ...(enabled
            ? [CHANNEL_BLUEPRINT_CAPABILITY, CHANNEL_BOARD_CAPABILITY, GENERAL_CHAT_BLUEPRINT_CAPABILITY]
            : []),
        ]),
        agentLevel: (id) => (!allowed && id === c ? "none" : "chat"),
        sentMessage: () => {},
        json: (status, body) => {
          const codec = teamSideRouteCodec(url.pathname);
          response
            .writeHead(status, { "content-type": "application/json" })
            .end(JSON.stringify(codec?.response(url.pathname, status, body) ?? body));
          return "handled";
        },
        empty: reply,
      },
      service,
      {
        listChannelMemories: unused,
        createChannelMemory: unused,
        updateChannelMemory: unused,
        deleteChannelMemory: unused,
        clearChannelMemories: unused,
        listChannelRoutines: unused,
        createChannelRoutine: unused,
        updateChannelRoutine: unused,
        deleteChannelRoutine: unused,
        testChannelRoutine: unused,
        listChannelRoutineRuns: unused,
      },
    ).catch((error) => reply(error instanceof HttpError ? error.status : 500));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const remote = async (allowed: boolean, enabled: boolean) =>
      (
        await fetch(`http://127.0.0.1:${address.port}${CHANNEL_ROUTES.command}`, {
          method: "POST",
          body: JSON.stringify(
            teamSideRouteCodec(CHANNEL_ROUTES.command)?.request(
              CHANNEL_ROUTES.command,
              boardEnabled() ? { ...send, fromGeneralChat: true } : send,
            ),
          ),
          headers: {
            "content-type": "application/json",
            "x-test-enabled": String(enabled),
            "x-test-allowed": String(allowed),
          },
        })
      ).status;
    assert.equal(await remote(false, true), 403);
    assert.equal(await remote(true, false), 400);
    assert.equal(service.store.tasks(channelId).length, 0);
    report.denied = true;
    assert.equal(await remote(true, true), 200);
    report.remote = true;
    const readBoard = (enabled: boolean, id = channelId) =>
      fetch(`http://127.0.0.1:${address.port}${CHANNEL_ROUTES.read}`, {
        method: "POST",
        body: JSON.stringify({ channelId: id, board: {} }),
        headers: { "content-type": "application/json", "x-test-enabled": String(enabled), "x-test-allowed": "true" },
      });
    assert.equal((await readBoard(false)).status, 400);
    if (boardEnabled()) {
      const response = await readBoard(true);
      assert.equal(response.status, 200);
      const page = decodeChannelPage(await response.json());
      assert.equal(page.board?.runs.length, 1);
      assert.equal(page.board?.records.exists, false);
      assert.equal(page.messages.length, 0);
    }
  } finally {
    server.close();
  }

  await runCauseEffect(service.command(parseChannelCommand(send), PERSON));
  const tasks = service.store.tasks(channelId);
  assert.equal(tasks.length, 3);
  report.replay = true;
  const taskOf = (id: string) => {
    const task = tasks.find((item) => item.ownerAgentId === id);
    assert.ok(task);
    return task;
  };
  const assignment = (id: string) =>
    service.store.assignments(channelId).find((item) => item.agentId === id && active(item));
  const receive = taskOf(c);
  assert.deepEqual(new Set(receive.dependencies), new Set([taskOf(a).id, taskOf(b).id]));
  assert.equal(service.store.message(channelId, receive.requestMessageId)?.message.text, send.text);
  await until(() => assignment(a), "first agent");
  await until(() => assignment(b), "second agent");
  assert.equal(assignment(c), undefined);
  report.parallel = service.store.assignments(channelId).filter(active).length;
  assert.equal(report.parallel, 2);
  report.transactionsMs = [];
  for (const id of [b, a]) {
    const task = taskOf(id);
    const run = assignment(id);
    assert.ok(run);
    let entry = String(randomUUID());
    if (boardEnabled()) {
      assert.ok(run.deliveryId);
      const delivery = mailbox.getDelivery(run.deliveryId);
      assert.ok(delivery);
      const packet = await runCauseEffect(service.prepare(delivery));
      assert.equal(packet?.blueprint?.assignment, run.id);
      const turnId = randomUUID();
      assert.ok(packet);
      await runCauseEffect(service.accepted(run.deliveryId, randomUUID(), turnId));
      const progress = (detail: string, running: boolean) =>
        service.event({
          type: "turn-progress",
          agentId: id,
          threadId: packet.threadId,
          turnId,
          activity: "reading",
          detail,
          running,
        });
      const step = () => service.page(channelId).tasks.find((item) => item.id === task.id)?.activeStep;
      const stepText = "Checking the experiment backup";
      progress(stepText, true);
      assert.equal(step(), stepText);
      assert.equal(service.store.task(channelId, task.id)?.activeStep, undefined);
      const shared = (enabled: boolean, hidden: boolean) => {
        const page = channelReadPage(service, channelId, undefined, {
          capabilities: new Set(enabled ? [CHANNEL_BLUEPRINT_CAPABILITY] : []),
          hiddenAgentIds: new Set(),
          channelHiddenAgentIds: new Set(hidden ? [id] : []),
        });
        const codec = teamSideRouteCodec(CHANNEL_ROUTES.read);
        assert.ok(codec);
        const response = codec.response(CHANNEL_ROUTES.read, 200, page);
        assert.equal(JSON.stringify(response).includes(stepText), enabled && !hidden);
        return page.tasks.find((item) => item.id === task.id)?.activeStep;
      };
      assert.equal(shared(true, false), stepText);
      assert.equal(shared(false, false), undefined);
      assert.equal(shared(true, true), undefined);
      progress("", false);
      assert.equal(step(), undefined);
      report.stepDetails = true;
      const publish = (part: string) =>
        runCauseEffect(
          service.tool(channelId, id, turnId, randomUUID(), "channel_result", { part, text: `sample-${id}` }),
        );
      const claim = (content: string, label: string) =>
        runCauseEffect(
          service.tool(channelId, id, turnId, randomUUID(), "channel_board_write", { type: "CLAIM", content, label }),
        );
      if (id === b)
        assert.match(JSON.stringify(await claim("Refresh expired provider session", "refresh")), /"accepted":true/);
      else {
        assert.match(JSON.stringify(await claim("Renew the provider login", "renew")), /"overlap":"complete"/);
        assert.match(
          JSON.stringify(await claim("Independently verify the login refresh", "verify")),
          /"accepted":true/,
        );
        report.arbitration = true;
      }
      if (id === a) assert.match(JSON.stringify(await publish(b)), /"accepted":false/);
      const mark = performance.now();
      const result = await publish(id);
      report.transactionsMs.push(Math.round(performance.now() - mark));
      assert.match(JSON.stringify(result), /blueprintReceipt/);
      await publish(id);
      const posted = service.store
        .messagesAfter(channelId, 0)
        .filter((m) => m.taskId === task.id && m.author.kind === "agent");
      assert.equal(posted.length, 1);
      const value = posted[0];
      assert.ok(value);
      entry = value.id;
      report.singleCallPublication = true;
    }
    service.store.update(service.store.get(channelId), {
      tasks: [{ ...task, state: "completed" }],
      assignments: [{ ...run, state: "completed" }],
      messages: boardEnabled()
        ? []
        : [
            {
              id: entry,
              channelId,
              taskId: task.id,
              author: { kind: "agent", id, name: id },
              sequence: 0,
              superseded: false,
              message: {
                id: entry,
                author: "assistant",
                text: `sample-${id}`,
                createdAt: new Date().toISOString(),
                status: "completed",
              },
            },
          ],
    });
    await runCauseEffect(service.wake(channelId));
    await Effect.runPromise(returns.reconcile(channelId));
    assert.equal(mailbox.listQueue(generalId).deliveries.length, 0);
    if (id === b) {
      assert.equal(assignment(c), undefined);
      const earlier = service.store.message(channelId, entry);
      assert.ok(earlier);
      service.store.saveSummary(channelId, {
        version: 1,
        throughSequence: earlier.sequence,
        text: "First measurement received.",
      });
    }
  }
  const receiver = await until(() => assignment(c), "receiver");
  assert.ok(receiver.deliveryId);
  const delivery = mailbox.getDelivery(receiver.deliveryId);
  assert.ok(delivery);
  const prepared = await runCauseEffect(service.prepare(delivery));
  assert.ok(prepared);
  for (const id of [a, b]) assert.equal(prepared.text.split(`sample-${id}`).length, 2);
  assert.ok(prepared.text.includes(`delivery_id=${receive.id}`));
  if (boardEnabled()) {
    assert.ok(prepared.text.includes("channel_board_write"));
    const invoke = (
      id: string,
      generation: string,
      action: string,
      args: unknown = {},
      operation: string = randomUUID(),
    ) =>
      runCauseEffect(boardRequest(taskOf(id), id, generation, operation, action, args, { [a]: "left", [b]: "right" }));
    assert.ok((await invoke(a, "left", "start")).accepted);
    assert.ok((await invoke(b, "right", "start")).accepted);
    const stake = { type: "CLAIM", label: "audit", content: "Verify sample" };
    const race = await Promise.all([invoke(a, "left", "write", stake), invoke(b, "right", "write", stake)]);
    assert.equal(race.filter((v) => v.accepted).length, 1);
    const [holder, from, peer, to] = race[0]?.accepted
      ? ([a, "left", b, "right"] as const)
      : ([b, "right", a, "left"] as const);
    assert.equal(
      (await invoke(peer, to, "write", { ...stake, label: "other", content: " Verify   SAMPLE " })).accepted,
      false,
    );
    const move = await invoke(holder, from, "handoff", { label: "audit", target: peer, content: "Check final value" });
    assert.ok(move.accepted);
    assert.equal((await invoke(holder, from, "write", stake)).accepted, false);
    assert.equal(
      (await invoke(peer, to, "write", { type: "PATCH_SUMMARY", content: "demo | evidence=tbd" })).accepted,
      false,
    );
    const fact = { type: "FACT", content: "alpha beta", detail: "Exact result 42" };
    const write = await invoke(peer, to, "write", fact, "stable");
    assert.ok(write.accepted && "label" in write);
    assert.deepEqual(await invoke(peer, to, "write", fact, "stable"), write);
    const scan = await invoke(holder, from, "grep", { query: "alpha & (beta | gamma)" });
    assert.ok("total" in scan && scan.total === 1);
    const full = await invoke(holder, from, "unfold", { labels: [write.label] });
    assert.ok("rendered" in full && full.rendered?.includes("Exact result 42"));
    const foreign = await runCauseEffect(
      boardRequest({ ...taskOf(holder), channelId: randomUUID() }, holder, from, "read", "read", {}),
    );
    assert.equal(foreign.accepted, false);
    assert.ok((await invoke(peer, to, "finish", { state: "completed" })).accepted);
    assert.equal((await invoke(peer, to, "write", fact)).accepted, false);
    assert.ok((await invoke(holder, from, "write", stake)).accepted);
    const transfer = await runCauseEffect(
      boardRequest(
        taskOf(holder),
        holder,
        from,
        randomUUID(),
        "handoff",
        { label: "audit", target: peer, content: "Review after restart" },
        { [peer]: taskOf(peer).id },
      ),
    );
    assert.ok(transfer.accepted);
    assert.ok((await invoke(peer, "next-session", "start")).accepted);
    assert.equal((await invoke(peer, to, "write", fact, "stable")).accepted, false);
    assert.ok(
      (await invoke(peer, "next-session", "handoff", { label: "audit", target: holder, content: "Return the work" }))
        .accepted,
    );
    const turnId = randomUUID();
    service.store.update(service.store.get(channelId), {
      tasks: [{ ...receive, state: "running" }],
      assignments: [{ ...receiver, state: "running", turnId }],
    });
    const use = (name: string, args: unknown) =>
      runCauseEffect(service.tool(channelId, c, turnId, randomUUID(), name, args));
    const profile = process.env.OPENBOT_BETA_HOME;
    assert.ok(profile);
    const feed = `${boardFile(profile, channelId, receive.requestMessageId)}.events.json`;
    const repo = {
      source: "gitea",
      payload: {
        id: 7,
        updated_at: "2026-01-02",
        repository: { full_name: "local/demo" },
        subject: { title: "fixture-push", type: "push", url: "https://example.test/issue/7" },
      },
    };
    const chat = {
      source: "mattermost",
      event: "posted",
      payload: { id: "m7", user_id: "tester", channel_id: "room", create_at: 1, edit_at: 0, message: "fixture-post" },
    };
    const inputs = {
      channelId,
      requestId: receive.requestMessageId,
      chatId: "room",
      repository: "local/demo",
      events: [
        repo,
        chat,
        repo,
        { ...chat, payload: { ...chat.payload, id: "hidden", channel_id: "another", message: "other-room" } },
      ],
    };
    writeFileSync(feed, JSON.stringify({ ...inputs, channelId: "other" }));
    assert.doesNotMatch(JSON.stringify(await use("channel_board_read", {})), /fixture-push/);
    writeFileSync(feed, JSON.stringify(inputs));
    const snapshot = JSON.stringify(await use("channel_board_read", {}));
    assert.match(snapshot, /fixture-post/);
    assert.match(snapshot, /fixture-push/);
    assert.doesNotMatch(snapshot, /other-room/);
    await use("channel_board_read", {});
    assert.match(JSON.stringify(await use("channel_board_grep", { query: "fixture-push" })), /"total":1/);
    unlinkSync(feed);
    report.ingress = true;
    assert.deepEqual(await use("channel_board_start", {}), { accepted: false, reason: "Unknown collaboration tool." });
    assert.match(JSON.stringify(await use("channel_board_read", {})), /alpha beta/);
    assert.ok((await invoke(holder, from, "write", { type: "OBSERVED", content: "Peer observation 73" })).accepted);
    const pending = await runCauseEffect(service.peerNotices(channelId, c, turnId, "lease-one"));
    assert.ok(pending);
    assert.match(pending.text, /Peer observation 73/);
    assert.equal(await runCauseEffect(service.peerNotices(channelId, c, turnId, "lease-two")), undefined);
    assert.equal((await invoke(c, receiver.id, "shown", {}, "wrong-lease")).accepted, false);
    assert.ok((await invoke(holder, from, "write", { type: "OBSERVED", content: "Second signal 91" })).accepted);
    assert.ok((await runCauseEffect(pending.shown)).accepted);
    const more = await runCauseEffect(service.peerNotices(channelId, c, turnId, "lease-three"));
    assert.ok(more);
    assert.match(more.text, /Second signal 91/);
    assert.ok(!more.text.includes("Peer observation 73"));
    assert.ok((await runCauseEffect(more.shown)).accepted);
    assert.equal(await runCauseEffect(service.peerNotices(channelId, c, turnId, "lease-four")), undefined);
    assert.equal((await invoke(c, receiver.id, "shown", {}, "lease-one")).accepted, false);
    report.notices = true;
    assert.match(JSON.stringify(await use("channel_board_write", { type: "FACT", content: "Sum 42" })), /Sum 42/);
    const patch = await invoke(holder, from, "write", {
      type: "PATCH_SUMMARY",
      label: "test",
      content: "files=demo | idea=check | evidence=verified 42",
    });
    assert.ok("label" in patch && patch.label);
    const approval = { receipt: patch.label, verdict: "APPROVED", evidence: "verified 42" };
    assert.equal((await invoke(holder, from, "review", approval)).accepted, false);
    assert.match(JSON.stringify(await use("channel_board_review", approval)), /"review":"success"/);
    assert.match(
      JSON.stringify(await use("channel_board_review", { ...approval, verdict: "REQUEST_CHANGES" })),
      /"review":"pending"/,
    );
    assert.match(
      JSON.stringify(
        await use("channel_board_check", { receipt: patch.label, status: "failure", evidence: "expected 1" }),
      ),
      /"check":"failure"/,
    );
    assert.ok(
      (await invoke(holder, from, "write", { type: "FAIL", label: "test", content: "One sample failed" })).accepted,
    );
    assert.match(JSON.stringify(await use("channel_board_status", {})), /"invalidated":true/);
    assert.ok((await invoke(holder, from, "write", { type: "CLAIM", label: "sample", content: "Fix #73" })).accepted);
    assert.match(JSON.stringify(await use("channel_board_status", {})), /"73":/);
    report.reviews = true;
    assert.ok((await invoke(c, receiver.id, "pulse", { idleMs: 5000, running: true })).accepted);
    const progress = await invoke(c, receiver.id, "status");
    assert.ok(
      "progress" in progress &&
        progress.progress?.some((p) => p.agent === c && p.idleMs >= 5000 && p.state === "running"),
    );
    assert.equal((await invoke(c, "wrong", "pulse", { idleMs: 0, running: true })).accepted, false);
    report.lifecycle = true;
    assert.match(JSON.stringify(await use("channel_board_retire", {})), /"accepted":true/);
    assert.match(JSON.stringify(await use("channel_board_write", fact)), /"accepted":false/);
    assert.ok((await invoke(c, "silent-turn", "start")).accepted);
    assert.ok((await invoke(c, "silent-turn", "finish", { state: "completed" })).accepted);
    const afterSilence = await invoke(c, "new-turn", "start");
    assert.ok("rendered" in afterSilence && afterSilence.rendered?.includes("ANYTHING TO PUBLISH"));
    assert.ok((await invoke(c, "new-turn", "write", fact)).accepted);
    assert.ok((await invoke(c, "new-turn", "finish", { state: "completed" })).accepted);
    const afterPublication = await invoke(c, "after-publication", "start");
    assert.ok("rendered" in afterPublication && !afterPublication.rendered?.includes("ANYTHING TO PUBLISH"));
    report.skillEvents = true;
    if (process.env.OPENBOT_BLUEPRINT_TOKEN_LIMIT === "100") {
      const used = await invoke(c, "after-publication", "finish", { state: "completed", tokens: 93 });
      assert.ok("tokens" in used && used.tokens === 93);
      const warn = await invoke(c, "before-budget", "start");
      assert.ok("rendered" in warn && warn.rendered?.includes("93%"));
      const full = await invoke(c, "before-budget", "finish", { state: "completed", tokens: 7 });
      assert.ok("tokens" in full && full.tokens === 100);
      const stopped = await invoke(c, "after-budget", "start");
      assert.equal(stopped.accepted, false);
      report.budget = true;
    }
    const home = process.env.OPENBOT_BETA_HOME;
    assert.ok(home);
    const path = boardFile(home, channelId, receive.requestMessageId);
    assert.ok(existsSync(path));
    assert.ok(
      (await invoke(holder, from, "write", { type: "OBSERVED", content: "Unicode sample", detail: "🧪".repeat(650) }))
        .accepted,
    );
    const { board } = await runCauseEffect(service.boardPage(channelId, {}));
    assert.ok(board);
    assert.equal(board.currentId, receive.requestMessageId);
    assert.equal(board.records.exists, true);
    assert.ok(board.records.entries.some((row) => row.text === "🧪".repeat(320)));
    const handoff = board.records.entries.find((row) => row.kind === "handoff" && row.text === "Check final value");
    assert.equal(handoff?.from, holder);
    assert.equal(handoff?.agent, peer);
    assert.ok(board.records.entries.some((row) => row.kind === "review" && row.text.includes("APPROVED")));
    assert.ok(board.records.entries.some((row) => row.kind === "result" && row.text === "Sum 42"));
    const nextId = randomUUID();
    service.store.update(service.store.get(channelId), {
      tasks: [{ ...receive, id: randomUUID(), requestMessageId: nextId, state: "queued" }],
    });
    const next = await runCauseEffect(service.boardPage(channelId, {}));
    assert.equal(next.board?.requestId, nextId);
    const old = await runCauseEffect(service.boardPage(channelId, { requestId: receive.requestMessageId }));
    assert.equal(old.board?.records.exists, true);
    assert.equal(
      old.board?.records.entries.some((row) => row.kind === "handoff"),
      true,
    );
    const hidden = await runCauseEffect(
      service.boardPage(channelId, { requestId: receive.requestMessageId }, new Set([peer])),
    );
    assert.equal(hidden.board?.records.exists, false);
    assert.equal(
      hidden.board?.runs.some((run) => run.id === receive.requestMessageId),
      false,
    );
    const wrong = await runCauseEffect(service.boardPage(channelId, { requestId: randomUUID() }));
    assert.equal(wrong.board?.records.entries.length, 0);
    assert.equal(existsSync(boardFile(home, channelId, nextId)), false);
    assert.equal(
      (
        await runCauseEffect(
          service.boardPage(channelId, {
            requestId: receive.requestMessageId,
            beforeEntry: board.records.entries[0]?.id ?? 1,
          }),
        )
      ).board?.records.entries.some((row) => row.id === board.records.entries[0]?.id),
      false,
    );
    report.sharedBoard = true;
    const finalId = randomUUID();
    service.store.update(service.store.get(channelId), {
      tasks: [{ ...receive, state: "completed" }],
      messages: [
        {
          id: finalId,
          sequence: 0,
          superseded: false,
          channelId,
          taskId: receive.id,
          author: { kind: "agent", id: c, name: "Cleo" },
          message: {
            id: finalId,
            text: "Final review passed",
            author: "assistant",
            status: "completed",
            createdAt: new Date().toISOString(),
          },
        },
      ],
    });
    await Effect.runPromise(returns.reconcile(channelId));
    await Effect.runPromise(returns.reconcile(channelId));
    const replies = mailbox.listQueue(generalId).deliveries;
    assert.equal(replies.length, 1);
    assert.ok(replies[0]?.text.includes("Final review passed"));
    assert.ok(replies[0]?.text.includes(`sample-${a}`) && replies[0]?.text.includes(`sample-${b}`));
    assert.equal(mailbox.listQueue(generalChatAgentId()).deliveries.length, 0);
    await assert.rejects(
      runCauseEffect(
        service.command(parseChannelCommand({ ...send, fromGeneralChat: true, operationId: randomUUID() }), PERSON),
      ),
    );
    const auto = {
      operationId: randomUUID(),
      channelId,
      senderAgentId: generalChatAgentId(),
      recipientAgentIds: [a, b],
      sourcePaths: [],
      text: "Independent verification",
    };
    await runCauseEffect(service.handoff(auto));
    await runCauseEffect(service.handoff(auto));
    const delegated = service.store.tasks(channelId).filter((item) => item.instruction === auto.text);
    assert.equal(delegated.length, 2);
    assert.ok(delegated.every((item) => item.blueprint && item.dependencies.length === 0));
    service.store.update(service.store.get(channelId), {
      tasks: delegated.map((item) => ({
        ...item,
        state: item.ownerAgentId === a ? "failed" : "completed",
        error: item.ownerAgentId === a ? "Input missing" : null,
      })),
    });
    await Effect.runPromise(returns.reconcile(channelId));
    await Effect.runPromise(returns.reconcile(channelId));
    const failedBatch = mailbox.listQueue(generalChatAgentId()).deliveries;
    assert.equal(failedBatch.length, 1);
    assert.ok(failedBatch[0]?.text.includes("Input missing"));
    assert.equal(mailbox.listQueue(generalId).deliveries.length, 1);
    await assert.rejects(
      runCauseEffect(
        service.handoff({
          ...auto,
          operationId: randomUUID(),
          blueprint: [
            { agentId: a, inputs: [b] },
            { agentId: b, inputs: [a] },
          ],
        }),
      ),
    );
    await assert.rejects(
      runCauseEffect(service.handoff({ ...auto, operationId: randomUUID(), recipientAgentIds: [a, "absent"] })),
    );
    report.generalChat = true;
    await runCauseEffect(deleteChannelBoards(tasks));
    assert.equal(existsSync(path), false);
    report.cleanup = true;
    report.board = true;
  }
  report.inputs = 2;
  report.passed = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  if (channels) await Effect.runPromise(channels.stop());
  database.close();

  writeFileSync(join(OUT, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
