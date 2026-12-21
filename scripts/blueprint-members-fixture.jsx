import { createFirstAgentDraft, FirstAgentSetup } from "@openbot/ui/features/agents/FirstAgentSetup";
import { MessageSelectionActions } from "@openbot/ui/features/conversation/SelectionActions";
import { SidePanelLauncher } from "@openbot/ui/features/conversation/SidePanel";
import { SideQuestionPanel } from "@openbot/ui/features/conversation/SideQuestionPanel";
import { Sidebar } from "@openbot/ui/features/sidebar/Sidebar";
import { PageRail } from "@openbot/ui/features/window/PageRail";
import { TextProvider } from "@openbot/ui/text";
import { render } from "@solidjs/web";
import { createMemo, createSignal, createStore, Show } from "solid-js";
import { createAgentThreadTabs } from "../src/renderer/src/features/agent-threads/agent-thread-tabs";
import { newAgentInput } from "../src/renderer/src/features/agents/agent-create-input";
import { createSideQuestionStore } from "../src/renderer/src/features/conversation/stores/side-question-store";
import { GeneralChatHistory } from "../src/renderer/src/features/sidebar/GeneralChatHistory";
import "../packages/ui/src/features/agents/first-agent-setup.css";
import "@openbot/brand/tokens.css";
import "@openbot/ui/styles.css";
import "@openbot/ui/features/conversation/conversation.css";
import "../src/renderer/src/styles/app-shell.css";
import "@openbot/ui/features/window/page-header.css";
import "../src/renderer/src/features/channels/channels.css";
import { BlueprintMembers } from "../src/renderer/src/features/channels/BlueprintMembers";
import { ChannelsControllerProvider } from "../src/renderer/src/features/channels/channels-context";
import { createChannelsController } from "../src/renderer/src/features/channels/channels-controller";
import { channelSnapshot, liveChannelFlow } from "../src/renderer/src/features/organization/channel-flow";
import { GeneralChatBlueprint } from "../src/renderer/src/features/organization/GeneralChatBlueprint";
import { OrganizationCanvas } from "../src/renderer/src/features/organization/OrganizationCanvas";

function SideChatFixture() {
  const chinese = location.search === "?side-zh";
  const [questions, setQuestions] = createStore({});
  const [shown, show] = createSignal(false);
  const [thread, select] = createSignal("first");
  const [server, connect] = createSignal("host");
  const [enabled, enable] = createSignal(true);
  const [quoted, quote] = createSignal("");
  const requests = [];
  let complete;
  const agent = {
    id: "openbot-general-chat",
    threadId: "root",
    name: chinese ? "总对话" : "General chat",
    avatarSeed: "blue",
    avatarHue: 195,
  };
  const props = {
    agent,
    platform: "win32",
    get server() {
      return { id: server() };
    },
    get threads() {
      return { open: thread() ? { id: thread() } : undefined };
    },
    runtime: {
      get sideQuestionThreads() {
        return enabled();
      },
      askSideQuestion: async (input) => {
        requests.push(input);
        if (input.question === "wait")
          return new Promise((resolve) => {
            complete = resolve;
          });
        if (input.question === "fail") throw new Error("Fixture");
        if (chinese) return "这一步只验证模型目录，不会发送推理请求。";
        return `Reply to ${input.question}`;
      },
    },
  };
  const actions = createSideQuestionStore({ props, questions, setQuestions, openPane: () => show(true) });
  const state = actions.sideQuestion;
  const close = () => {
    actions.deleteSideQuestion();
    show(false);
  };
  window.sideProbe = {
    requests,
    select,
    connect,
    enable,
    quoted,
    close,
    hide: () => show(false),
    command: actions.sideCommand,
    open: actions.openSideQuestion,
    done: () => complete("Delayed reply"),
    state: () => JSON.parse(JSON.stringify(state())),
  };
  return (
    <main
      class="conversation-panel"
      style={{
        display: "flex",
        position: "relative",
        height: "710px",
        width: chinese ? "330px" : "470px",
        "--browser-panel-width": chinese ? "330px" : "470px",
      }}
      onKeyDown={actions.sideShortcut}
    >
      <MessageSelectionActions contextKey="parent" onSend={async () => false} onSideChat={actions.openSideQuestion} />
      <div data-selection-message-id="text" style={{ position: "fixed", top: "210px", left: "605px" }}>
        Selected context
      </div>
      <Show
        when={shown()}
        fallback={
          <aside class="browser-panel side-panel-empty">
            <SidePanelLauncher
              available={
                actions.sideQuestionAvailable()
                  ? ["browser", "files", "question", "threads", "terminal", "settings", "organization"]
                  : ["threads"]
              }
              onOpen={(pane) => {
                if (pane === "question") actions.openSideQuestion();
              }}
            />
          </aside>
        }
      >
        <SideQuestionPanel
          agent={agent}
          agents={[agent]}
          exchanges={state().exchanges}
          draft={state().draft}
          error={state().error}
          focusRequest={state().focusRequest}
          onDraftChange={actions.setSideQuestionDraft}
          onAsk={actions.askSideQuestion}
          onQuoteAnswer={quote}
          onClosePanel={close}
          onOpenLink={() => {}}
        />
      </Show>
    </main>
  );
}

function HistoryFixture() {
  const id = "openbot-general-chat";
  const time = "2026-12-19T12:00:00Z";
  const entry = (key, title, extra = {}) => ({
    id: key,
    agentId: id,
    origin: "user",
    state: "idle",
    createdAt: time,
    updatedAt: time,
    title,
    ...extra,
  });
  const [items, setItems] = createSignal(
    JSON.parse(localStorage.getItem("fixture-conversations") ?? "null") ?? [
      entry("report", "Weekly report", { messages: ["Report request", "Report follow-up"] }),
      entry("archived", "Archived report", { state: "closed" }),
      entry("foreign", "Foreign chat", { agentId: "another" }),
      entry("automatic", "Worker run", { origin: "agent" }),
      entry("routine", "Scheduled task", { routineId: "daily" }),
    ],
  );
  const [history, showHistory] = createSignal(true);
  const [more, setMore] = createSignal(true);
  function saveChats(next) {
    localStorage.setItem("fixture-conversations", JSON.stringify(next));
    setItems(next);
  }
  const tasks = {
    available: () => true,
    editable: () => true,
    renameTask: async (owner, key, title) => {
      if (owner !== id) return false;
      saveChats(items().map((item) => (item.id === key ? { ...item, title, manual: true } : item)));
      return true;
    },
    closeTask: async (owner, key) => {
      if (owner !== id) return false;
      saveChats(items().map((item) => (item.id === key ? { ...item, state: "closed" } : item)));
      return true;
    },
    snapshot: () => ({ agentId: id, tasks: items() }),
    showConversations: () => {},
    conversation: () => ({ messages: [] }),
    olderArchived: () => (more() ? { loading: false } : undefined),
    loadArchivedPage: () => {
      setMore(false);
      setItems((old) => [...old, entry("extra", "Older archive", { state: "closed" })]);
    },
    reopenTask: async (owner, key) => {
      if (owner !== id) return false;
      saveChats(items().map((item) => (item.id === key ? { ...item, state: "idle" } : item)));
      return true;
    },
    startTask: async (owner, title) => {
      if (owner !== id) return null;
      const added = entry(crypto.randomUUID(), title, { messages: [title], updatedAt: new Date().toISOString() });
      saveChats([added, ...items()]);
      return added;
    },
    sendToTask: async (owner, key, text) => {
      if (owner !== id || !items().some((item) => item.id === key)) return false;
      saveChats(
        items().map((item) =>
          item.id === key ? { ...item, messages: [...item.messages, text], updatedAt: new Date().toISOString() } : item,
        ),
      );
      return true;
    },
  };
  const tabs = createAgentThreadTabs({ serverId: () => "fixture", activeAgentId: () => id, tasks });
  window.historyProbe = {
    completeTitle: (key, title) =>
      saveChats(items().map((item) => (item.id === key && !item.manual ? { ...item, title } : item))),
    state: () => tabs.activeId(id),
    messages: () => items().find((item) => item.id === tabs.activeId(id))?.messages ?? [],
    send: (text) =>
      tabs.activeId(id) === "draft" ? tabs.sendDraft(id, text, []) : tabs.send(id, tabs.activeId(id), text, []),
    directory: () => showHistory(false),
    history: () => showHistory(true),
  };
  const panel = () => (
    <GeneralChatHistory
      agent={{ id, threadId: "original", updatedAt: time }}
      serverId="fixture"
      mainMessages={[
        { author: "you", body: "请帮我整理项目计划。列出时间表。" },
        { author: "you", body: "Second question" },
      ]}
      tasks={tasks}
      tabs={tabs}
      onLatest={() => {}}
      onShow={() => {}}
    />
  );
  return (
    <div style={{ display: "grid", width: "274px", height: "560px" }}>
      <Sidebar
        serverName="Home"
        agents={[]}
        activeAgentId={id}
        people={[]}
        directThreads={[]}
        activeDirectMemberId={null}
        agentStates={{}}
        agentMoods={{}}
        pinnedItems={[]}
        peopleOrder={[]}
        layout={{ revision: 0, sections: [], order: ["people", "unassigned"], agentAssignments: {}, agentOrder: [] }}
        generalHistory={history() ? panel : undefined}
        footer={<div>Directory restored</div>}
      />
    </div>
  );
}

function App() {
  const profile = (name) => ({
    id: name,
    name,
    description: `${name} profile`,
    model: "model",
    avatarSeed: name,
    avatarHue: 180,
  });
  const [agents, setAgents] = createSignal(["Alpha", "Beta", "Gamma", "Delta"].map(profile));
  const [draft, setDraft] = createSignal({ ...createFirstAgentDraft(), name: "Newbie", purpose: "Review updates" });
  let channel = {
    id: "one",
    name: "Review",
    title: "Important",
    instructions: "Keep",
    members: [{ agentId: "Alpha" }, { agentId: "Beta" }],
    isolated: true,
    revision: 1,
    archived: false,
    leadAgentId: null,
  };
  let saves = 0;
  const [workers, setWorkers] = createSignal([]);
  const [delegateMessages, setDelegateMessages] = createSignal([]);
  const [opened, setOpened] = createSignal("");
  const agent = {
    listChannels: async () => [{ ...structuredClone(channel), unreadCount: 0, lastMessage: null, activeTasks: 0 }],
    readChannel: async () => ({
      channel: structuredClone(channel),
      messages: [],
      tasks: [],
      olderCursor: null,
      throughSequence: 0,
    }),
    channelCommand: async (cmd) => {
      if (cmd.type === "save" && !cmd.update) {
        extraChannel = { ...channel, id: cmd.channelId, ...cmd.draft };
        return structuredClone(extraChannel);
      }
      if (cmd.type !== "save" || !cmd.update || cmd.channelId !== "one") throw Error("Unexpected command");
      channel = { ...channel, ...structuredClone(cmd.draft), revision: channel.revision + 1 };
      saves++;
      return structuredClone(channel);
    },
  };
  const channels = createChannelsController({
    port: () => ({ agent }),
    scopeKey: () => "fixture",
    agents,
    readSelection: () => "one",
    writeSelection: () => {},
    remote: () => false,
    supported: () => true,
    canMarkRead: () => false,
    beforeOpen: () => {},
  });
  const members = createMemo(() =>
    agents().filter((a) => channels.state.page?.channel.members.some((m) => m.agentId === a.id)),
  );
  const [posts, setPosts] = createSignal([]);
  const [action, setAction] = createSignal("正在本地备份实验数据库和工作区文件");
  const [status, setStatus] = createSignal("running");
  let boardReads = 0;
  const [generalChatOpen, setGeneralChatOpen] = createSignal(false);
  const activeRun = { id: "active", title: "Verify the new release", at: "2026-12-19T13:30:00Z", active: true };
  const historical = { id: "history", title: "Check earlier results", at: "2026-12-19T12:00:00Z", active: false };
  const archived = { id: "older", title: "Older archived request", at: "2026-12-18T10:00:00Z", active: false };
  function record(id, kind, text, from) {
    return { id, kind, text, agent: "Alpha", at: 1797687000, from };
  }
  const sharedBoard = {
    agentName: (id) => id,
    async read(query) {
      boardReads++;
      const requestId = query.requestId ?? activeRun.id;
      const active = requestId === activeRun.id;
      return {
        currentId: activeRun.id,
        requestId,
        runs: query.olderThan ? [archived] : [activeRun, historical],
        ...(!query.olderThan ? { olderThan: historical.id } : {}),
        progress: active
          ? [
              {
                agent: "Alpha",
                state: "running",
                detail: boardReads > 1 ? "Testing the candidate build" : "Preparing the fixture",
              },
            ]
          : [],
        records: {
          exists: true,
          ...(!query.beforeEntry && active ? { beforeEntry: 10 } : {}),
          entries: query.beforeEntry
            ? [record(9, "result", "Earlier output transferred")]
            : active
              ? [
                  record(13, "claim", "Verify file hashes"),
                  record(12, "handoff", "Pass fixtures to Alpha", "Beta"),
                  record(11, "review", "Check approved"),
                ]
              : [record(1, "result", "Older evidence")],
        },
      };
    },
  };
  const flow = liveChannelFlow(() =>
    channelSnapshot({
      channel,
      messages: posts(),
      tasks: [
        {
          id: "t",
          state: status(),
          ownerAgentId: "Alpha",
          activeStep: action(),
          instruction: "核对文件",
          dependencies: [],
        },
      ],
    }),
  );
  window.probe = {
    workers: setWorkers,
    reports: setDelegateMessages,
    opened,
    state: () => ({
      saves,
      channel,
      ids: agents().map((a) => a.id),
      summary: flow().summaries.get("Alpha"),
      state: flow().states.get("Alpha"),
      boardReads,
    }),
    add: (ids) => channels.addChannelMembers("one", ids),
    report: () =>
      setPosts([
        {
          id: "p",
          taskId: "t",
          author: { kind: "agent", id: "Alpha" },
          message: { author: "assistant", text: "已核对 38 个文件。继续检查链接。", status: "streaming" },
        },
      ]),
    stop: () => setStatus("paused"),
    step: setAction,
  };
  return (
    <ChannelsControllerProvider controller={channels}>
      <div style={{ position: "absolute", right: "0", top: "0" }}>
        <PageRail
          hidden={false}
          current="agents"
          pinned={[]}
          onPinChange={() => {}}
          usageRows={[]}
          onAgents={() => setGeneralChatOpen(false)}
          onUsage={() => {}}
          onSettings={() => {}}
          help={null}
          logo={{ variant: "production", open: () => setGeneralChatOpen(true), current: generalChatOpen() }}
        />
        <Show when={generalChatOpen()}>
          <p>General conversation is open</p>
          <div style={{ position: "absolute", top: "30px", right: "0", width: "440px", height: "660px" }}>
            <GeneralChatBlueprint
              agentId="openbot-general-chat"
              messages={delegateMessages()}
              tasks={workers()}
              agents={[]}
              active={true}
              openTask={setOpened}
              openAgent={setOpened}
              openSubagent={setOpened}
            />
          </div>
        </Show>
      </div>
      <Show when={channels.state.page}>
        <OrganizationCanvas
          serverId="isolated"
          agents={members()}
          channel={{
            name: "Review",
            readOnly: false,
            activity: flow(),
            onAddress: () => {},
            goal: "Verify",
            sharedBoard,
            addMembers: () => (
              <BlueprintMembers
                channelId="one"
                renderAgentSetup={(saved, cancel) => (
                  <FirstAgentSetup
                    value={draft()}
                    mode="additional"
                    suggestions={[]}
                    onCancel={cancel}
                    onChange={setDraft}
                    onSubmit={(value) => {
                      const input = newAgentInput(value, true, true);
                      setAgents((all) => [...all, { ...profile(input.name), description: input.description }]);
                      saved(input.name);
                    }}
                  />
                )}
              />
            ),
          }}
        />
      </Show>
    </ChannelsControllerProvider>
  );
}
render(
  () => (
    <TextProvider locale={location.search === "?side-zh" ? "zh" : "en"}>
      {location.search.startsWith("?side") ? (
        <SideChatFixture />
      ) : location.search === "?history" ? (
        <HistoryFixture />
      ) : (
        <App />
      )}
    </TextProvider>
  ),
  document.getElementById("root"),
);
