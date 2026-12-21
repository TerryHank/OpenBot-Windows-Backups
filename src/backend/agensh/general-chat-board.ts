import { randomUUID } from "node:crypto";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isGeneralChatAgentId } from "@openbot/contracts/team-protocol/general-chat-v1";
import { Effect, Semaphore } from "effect";
import { channelFailure } from "../channel-effects";
import { boardEnabled, boardFile, boardRequest } from "./board";

interface TaskGroup {
  agentId: string;
  turnId: string;
  home: string;
  workers: Set<string>;
}

export class GeneralChatBoard {
  readonly #groups = new Map<string, TaskGroup>();
  readonly #workers = new Map<string, TaskGroup>();
  readonly #lock = Semaphore.makeUnsafe(1);

  has(id: string) {
    return this.#workers.has(id);
  }

  #request(group: TaskGroup, id: string, op: string, action: string, args: unknown) {
    return boardRequest(
      {
        id,
        channelId: group.agentId,
        requestMessageId: group.turnId,
        blueprint: true,
        ownerAgentId: id,
        dependencies: [],
      },
      id,
      id,
      op,
      action,
      args,
      {},
      { temporaryHome: group.home },
    );
  }

  start(agentId: string, turnId: string, id: string, title: string) {
    if (!isGeneralChatAgentId(agentId) || !boardEnabled()) return Effect.void;
    return this.#lock
      .withPermit(
        Effect.gen({ self: this }, function* () {
          const key = JSON.stringify([agentId, turnId]);
          let group = this.#groups.get(key);
          if (!group) {
            const home = yield* Effect.tryPromise({
              try: () => mkdtemp(join(tmpdir(), "openbot-task-board-")),
              catch: channelFailure,
            });
            group = { agentId, turnId, home, workers: new Set<string>() };
            this.#groups.set(key, group);
          }
          group.workers.add(id);
          this.#workers.set(id, group);
          const ready = yield* this.#request(group, id, "start", "start", {});
          if (ready.accepted)
            yield* this.#request(group, id, "claim", "write", {
              type: "CLAIM",
              label: id,
              content: title.slice(0, 100),
            });
        }),
      )
      .pipe(Effect.catch(() => Effect.void));
  }

  tools(agentId: string, id: string, callId: string, action: string, args: unknown) {
    const group = this.#workers.get(id);
    if (
      !group ||
      group.agentId !== agentId ||
      !["read", "unread", "status", "write", "grep", "unfold"].includes(action)
    )
      return;
    return this.#request(group, id, `tool:${callId}`, action, args);
  }

  finish(id: string, state: string, answer: string) {
    if (!this.has(id)) return Effect.void;
    return this.#lock
      .withPermit(
        Effect.gen({ self: this }, function* () {
          const group = this.#workers.get(id);
          if (!group) return;
          this.#workers.delete(id);
          group.workers.delete(id);
          if (group.workers.size) {
            if (answer.trim())
              yield* this.#request(group, id, randomUUID(), "write", {
                type: state === "completed" ? "FACT" : "FAIL",
                label: id,
                content: answer.trim().slice(0, 100),
                detail: answer.slice(0, 4096),
              });
            yield* this.#request(group, id, "finish", "finish", { state });
          } else {
            this.#groups.delete(JSON.stringify([group.agentId, group.turnId]));
            yield* Effect.tryPromise({
              try: async () => {
                await rm(boardFile(group.home, group.agentId, group.turnId), { force: true });
                await rmdir(join(group.home, "channel-boards"));
                await rmdir(group.home);
              },
              catch: channelFailure,
            });
          }
        }),
      )
      .pipe(Effect.catch(() => Effect.void));
  }
}
