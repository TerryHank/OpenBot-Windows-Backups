import type { AgentTask, ConversationSubagent } from "@openbot/contracts/ipc";
import { AlarmClock, Bot, Check, CircleAlert, Network } from "@openbot/ui";
import type { AgentMessage, AgentProfile } from "@openbot/ui/data";
import { PageHeader } from "@openbot/ui/features/window/PageHeader";
import { useText } from "@openbot/ui/text";
import { createMemo } from "solid-js";
import type { ChannelFlow } from "./channel-flow";
import { teamGoal } from "./channel-organization";
import { OrganizationBoard } from "./OrganizationBoard";
import type { OrgGraph } from "./organization-graph";
import "./organization.css";

type Phase = "running" | "queued" | "completed" | "failed" | "paused" | "waiting";
interface Call {
  key: string;
  title: string;
  detail: string;
  state: Phase;
  open: () => void;
}
interface Props {
  agentId: string;
  messages: readonly AgentMessage[];
  tasks: readonly AgentTask[];
  agents: readonly AgentProfile[];
  active: boolean;
  openTask: (id: string) => void;
  openSubagent: (id: string) => void;
  openAgent: (id: string) => void;
}

function taskState(task: AgentTask): Phase {
  if (task.state === "running" || task.state === "queued") return task.state;
  if (task.error || task.outcome === "failed") return "failed";
  if (task.outcome === "interrupted" || (task.state === "closed" && task.outcome !== "completed")) return "paused";
  return task.outcome === "completed" ? "completed" : "waiting";
}

function subagentDetail(worker: ConversationSubagent) {
  if (worker.status === "failed") return worker.error ?? "";
  if (worker.status !== "running") return "";
  return worker.steps.findLast((step) => step.kind === "text")?.text ?? worker.agentType ?? "";
}

function timestamp(value: string | undefined) {
  return value ? Date.parse(value) || 0 : 0;
}

export function GeneralChatBlueprint(props: Props) {
  const { t, sourceText } = useText();
  const objective = createMemo(() =>
    props.messages.findLast((message) => message.author === "you" && !message.exchange),
  );
  const calls = createMemo(() => {
    const start = timestamp(objective()?.createdAt);
    const result = new Map<string, Call>();
    for (const task of props.tasks) {
      if (task.agentId !== props.agentId || task.origin !== "agent" || task.routineId) continue;
      const state = taskState(task);
      if (timestamp(task.updatedAt) < start && state !== "running" && state !== "queued") continue;
      const key = `task-${task.id}`;
      result.set(key, {
        key,
        title: task.title,
        state,
        detail: state === "running" ? sourceText(task.progress ?? "") : state === "failed" ? (task.error ?? "") : "",
        open: () => props.openTask(task.id),
      });
    }
    for (const message of props.messages) {
      const current = timestamp(message.createdAt) >= start;
      for (const worker of message.subagents ?? []) {
        const key = `sub-${worker.id}`;
        if (!current && worker.status !== "running") {
          result.delete(key);
          continue;
        }
        result.set(key, {
          key,
          title: worker.title || worker.agentType || t("workflow.live.worker"),
          detail: subagentDetail(worker),
          state: worker.status === "stopped" ? "paused" : worker.status,
          open: () => props.openSubagent(worker.id),
        });
      }
      const exchange = message.exchange;
      if (!exchange || !current || exchange.senderTaskId) continue;
      if (exchange.direction === "outgoing") {
        for (const delivery of exchange.deliveries) {
          const id = delivery.recipientAgentId;
          if (id === props.agentId) continue;
          const agent = props.agents.find((item) => item.id === id);
          if (!agent) continue;
          const key = `peer-${exchange.messageId}-${id}`;
          const status = delivery.status;
          const state =
            status === "completed"
              ? exchange.expectsReply === false
                ? "completed"
                : "waiting"
              : status === "failed"
                ? "failed"
                : status === "cancelled" || status === "interrupted"
                  ? "paused"
                  : status === "running"
                    ? "running"
                    : "queued";
          result.set(key, {
            key,
            title: agent.name,
            detail: state === "running" ? message.body.slice(0, 140) : "",
            state,
            open: () => props.openAgent(id),
          });
        }
      } else if (exchange.replyToMessageId) {
        const peer = result.get(`peer-${exchange.replyToMessageId}-${exchange.senderAgentId}`);
        if (peer) {
          peer.state = "completed";
          peer.detail = "";
        }
      }
    }
    return result;
  });
  const root = "general";
  const layout = createMemo(() => {
    const all = [...calls().values()];
    const graph: OrgGraph = { nodes: [{ id: root, agentId: root, x: 280, y: 156 }], edges: [] };
    const activity: ChannelFlow = { links: [], states: new Map() };
    const width = all.length === 1 ? 1 : 2;
    all.forEach((call, index) => {
      const row = Math.floor(index / width);
      const count = Math.min(width, all.length - row * width);
      const x = 280 + ((index % width) - (count - 1) / 2) * 238;
      graph.nodes.push({ id: call.key, agentId: call.key, x, y: 308 + row * 138 });
      graph.edges.push({ from: root, to: call.key, kind: "flow", returned: call.state === "completed" });
      if (call.state === "running") activity.links.push({ from: root, to: call.key });
      if (call.state !== "completed")
        activity.states.set(
          call.key,
          call.state === "failed" || call.state === "paused" ? "dependencyFailed" : call.state,
        );
    });
    if (props.active) activity.states.set(root, "running");
    return { graph, activity };
  });
  const title = (key: string) => (key === root ? t("app.rail.generalChat") : (calls().get(key)?.title ?? ""));
  const detail = (key: string) => {
    if (key === root) {
      if (props.active) {
        const step = props.messages
          .findLast((message) => message.plan && timestamp(message.createdAt) >= timestamp(objective()?.createdAt))
          ?.plan?.steps.find((item) => item.status === "inProgress");
        return step?.activeText || step?.text || t("workflow.live.processing");
      }
      if ([...calls().values()].some((call) => call.state === "running" || call.state === "queued"))
        return t("workflow.live.awaiting");
      if (calls().size) return t("workflow.live.ended");
      return objective() ? t("workflow.live.direct") : t("workflow.live.ready");
    }
    const call = calls().get(key);
    return call ? call.detail || t(`workflow.board.state.${call.state}`) : "";
  };
  const avatar = (key: string) => {
    if (key === root) return <Network />;
    const state = calls().get(key)?.state;
    if (state === "completed") return <Check />;
    if (state === "failed" || state === "paused") return <CircleAlert />;
    if (state === "waiting" || state === "queued") return <AlarmClock />;
    return <Bot />;
  };
  return (
    <main class="org-page org-docked org-live">
      <PageHeader title={t("workflow.org.swarm")} class="org-header" />
      <div class="org-content">
        <section class="org-space" aria-label={t("workflow.org.swarm")}>
          <OrganizationBoard
            graph={layout().graph}
            flow={layout().activity}
            selection=""
            kind="flow"
            locked
            edge={undefined}
            channel={{
              name: t("app.rail.generalChat"),
              goal: teamGoal(objective()?.body ?? "").slice(0, 160),
              recipient: undefined,
              onAddress: () => {},
              readOnly: true,
              avatar,
              activity: layout().activity,
            }}
            fitRequest={calls().size}
            label={(node) => title(node.id)}
            subtitle={(node) => detail(node.id)}
            onSelect={(id) => calls().get(id)?.open()}
            onLink={() => {}}
            onEdge={() => {}}
            onMove={() => {}}
            nodeStatus={(node) => detail(node.id)}
            goalLabel={t("workflow.live.goal")}
          />
        </section>
      </div>
    </main>
  );
}
