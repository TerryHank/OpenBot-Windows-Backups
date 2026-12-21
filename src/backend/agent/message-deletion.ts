import {
  type ConversationMessage,
  type ConversationSnapshot,
  type DeleteConversationMessageInput,
  isAgentAnswer,
  withDashboardPageLinkTitles,
} from "@openbot/contracts/ipc";
import { Effect } from "effect";
import type { AgentStore } from "../agent-store";
import type { AgentTasks } from "../agent-tasks/agent-tasks";
import type { MailboxStore } from "../mailbox-store";
import { type MessageDeleteAccess, MessageDeleteRefused } from "../message-delete";
import { type StoredStateFailure, storedSync } from "../stored-state-effects";
import type { ConversationRuntime } from "./conversation-runtime";
import { requestPreview } from "./delivery-content";
import { isNoUpdateAnswer } from "./routine-quiet-runs";

export interface MessageDeletionOptions {
  store: AgentStore;
  mailbox: MailboxStore;
  conversation: ConversationRuntime;
  tasks: AgentTasks;
  agentsChanged: () => void;
  stageContextDeletion: (
    agentId: string,
    threadId: string,
    taskId: string | null,
    message: ConversationMessage,
  ) => () => Effect.Effect<void, StoredStateFailure>;
}

const MESSAGE_DELETED_EVENT = "conversation.message-deleted";

interface DeletionTarget {
  agentId: string;
  threadId: string;
  taskId: string | null;
  snapshot: ConversationSnapshot;
  message: ConversationMessage;
  senderMemberId: string | null;
}

export class MessageDeletion {
  readonly #store: AgentStore;
  readonly #mailbox: MailboxStore;
  readonly #conversation: ConversationRuntime;
  readonly #tasks: AgentTasks;
  readonly #agentsChanged: () => void;
  readonly #stageContextDeletion: MessageDeletionOptions["stageContextDeletion"];

  constructor(options: MessageDeletionOptions) {
    this.#store = options.store;
    this.#mailbox = options.mailbox;
    this.#conversation = options.conversation;
    this.#tasks = options.tasks;
    this.#agentsChanged = options.agentsChanged;
    this.#stageContextDeletion = options.stageContextDeletion;
  }

  readonly delete = Effect.fn("MessageDeletion.delete")(function* (
    this: MessageDeletion,
    input: DeleteConversationMessageInput,
    access: MessageDeleteAccess,
  ): Effect.fn.Return<void, MessageDeleteRefused | StoredStateFailure> {
    const target = yield* storedSync(() => this.#target(input));
    if (!target) return yield* new MessageDeleteRefused({ reason: "not-found" });
    const { agentId, threadId, taskId, snapshot, message } = target;
    if (!access.deleteAny && !sentBy(message, target.senderMemberId, access.memberId))
      return yield* new MessageDeleteRefused({ reason: "forbidden" });
    if (this.#busy(snapshot, message)) return yield* new MessageDeleteRefused({ reason: "busy" });
    let finishContextDeletion: Effect.Effect<void, StoredStateFailure> = Effect.void;
    const mailbox = yield* this.#mailbox.deleteShownMessage(agentId, message.id, () => {
      const current = taskId ? this.#tasks.read(agentId, taskId) : this.#conversation.ensureSnapshot(agentId, threadId);
      const activeTurnId =
        current.threadId === threadId ? current.activeTurnId : this.#store.database.readActiveTurnId(agentId, threadId);
      const revision = this.#store.database.persistConversationChanges({
        agentId,
        threadId,
        activeTurnId,
        changedMessages: [],
        deletedMessageIds: [message.id],
        eventType: MESSAGE_DELETED_EVENT,
        detail: { messageId: message.id },
      });
      const applyPreview =
        !taskId && current.threadId === threadId && this.#store.get(agentId)?.threadId === threadId
          ? this.#stagePreview(current, message)
          : undefined;
      const commitContextDeletion = this.#stageContextDeletion(agentId, threadId, taskId, message);
      return () => {
        finishContextDeletion = commitContextDeletion();
        applyPreview?.();
        const published = this.#conversation.forgetDeletedMessage(agentId, threadId, message.id, revision);
        if (published) this.#conversation.publishConversation(published);
        if (taskId) this.#tasks.changed(agentId);
        if (applyPreview) this.#agentsChanged();
      };
    });
    if (mailbox === "busy") return yield* new MessageDeleteRefused({ reason: "busy" });
    yield* finishContextDeletion;
  }, Effect.uninterruptible);

  #stagePreview(current: ConversationSnapshot, message: ConversationMessage): (() => void) | undefined {
    const preview = (item: ConversationMessage) =>
      item.author === "user"
        ? requestPreview(item.text, item.attachments ?? [], this.#store.list())
        : withDashboardPageLinkTitles(item.text);
    const latest = current.messages.findLast(isPreviewMessage);
    const deletingLatest = latest?.id === message.id;
    const cached = deletingLatest
      ? current.messages.findLast((item) => item.id !== message.id && isPreviewMessage(item))
      : latest;
    const next =
      cached ?? this.#store.database.findLastConversationMessage(current.agentId, current.threadId, isPreviewMessage);
    return this.#store.stageDeletedPreview(
      current.agentId,
      next ? preview(next) : "",
      deletingLatest || !next ? undefined : preview(message),
    );
  }

  #target(input: DeleteConversationMessageInput): DeletionTarget | null {
    const agent = this.#store.list().find((candidate) => candidate.id === input.agentId);
    if (!agent) return null;
    const taskId = input.taskId ?? null;
    let snapshot: ConversationSnapshot;
    if (taskId) {
      if (!this.#tasks.has(agent.id, taskId)) return null;
      snapshot = this.#tasks.read(agent.id, taskId);
    } else {
      if (!agent.threadId) return null;
      snapshot = this.#conversation.ensureSnapshot(agent.id, agent.threadId);
    }
    const threadId = snapshot.threadId;
    if (!threadId) return null;
    const message =
      snapshot.messages.find((candidate) => candidate.id === input.messageId) ??
      this.#store.database.readConversationMessages(agent.id, threadId, [input.messageId])[0];
    if (!message) return null;
    const delivery = this.#mailbox.getDelivery(message.id)?.delivery;
    const sameScope =
      delivery?.recipientAgentId === agent.id && this.#mailbox.taskIdForDelivery(delivery.id) === taskId;
    const senderMemberId = sameScope
      ? (this.#mailbox.senderMember(delivery.messageId)?.id ?? null)
      : (message.senderMember?.id ?? null);
    const turnId = message.turnId ?? delivery?.turnId;
    return {
      agentId: agent.id,
      threadId,
      taskId,
      snapshot,
      message: turnId ? { ...message, turnId } : message,
      senderMemberId,
    };
  }

  #busy(snapshot: ConversationSnapshot, message: ConversationMessage): boolean {
    if (message.status === "streaming") return true;
    if (snapshot.activeTurnId !== null && message.turnId === snapshot.activeTurnId) return true;
    if (message.delivery && isActiveStatus(message.delivery.status)) return true;
    const delivery = this.#mailbox.getDelivery(message.id)?.delivery;
    return delivery !== undefined && isActiveStatus(delivery.status);
  }
}

function isPreviewMessage(message: ConversationMessage): boolean {
  if (message.author === "user") return message.source !== "routine" && !message.itemType;
  return message.status === "completed" && isAgentAnswer(message) && !isNoUpdateAnswer(message.text);
}

function isActiveStatus(status: string): boolean {
  return status === "queued" || status === "starting" || status === "running";
}

function sentBy(message: ConversationMessage, senderMemberId: string | null, memberId: string | null): boolean {
  return message.author === "user" && message.source !== "routine" && senderMemberId === memberId;
}
