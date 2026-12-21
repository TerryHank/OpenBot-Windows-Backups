import { open } from "node:fs/promises";
import { redactText } from "@openbot/logging";
import { Effect } from "effect";
import { z } from "zod";
import { channelFailure } from "../channel-effects";
import { giteaNotificationToUEM } from "./mini-router/listeners/gitea/notification";
import { mattermostEventToUEM } from "./mini-router/listeners/mattermost/notification";

const name = z.string().min(1).max(200);
const git = z.object({
  id: z.number().int().positive(),
  updated_at: name,
  repository: z.object({ full_name: name }),
  subject: z.object({ title: z.string().max(4096), type: name, url: z.string().max(2048) }),
});
const posted = z.object({
  id: name,
  user_id: name,
  channel_id: name,
  create_at: z.number(),
  edit_at: z.number(),
  message: z.string().max(16000),
});
const batch = z.object({
  channelId: name,
  requestId: name,
  repository: name.optional(),
  chatId: name.optional(),
  events: z
    .array(
      z.discriminatedUnion("source", [
        z.object({ source: z.literal("gitea"), payload: git }),
        z.object({
          source: z.literal("mattermost"),
          event: z.enum(["posted", "post_edited", "post_deleted"]),
          payload: posted,
        }),
      ]),
    )
    .max(128),
});

export const incomingEvents = Effect.fn("Agensh.incomingEvents")(function* (
  path: string,
  channelId: string,
  requestId: string,
) {
  return yield* Effect.tryPromise({
    try: async () => {
      const file = await open(path, "r").catch((error) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (!file) return [];
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size > 1048576) return [];
        const data = batch.safeParse(JSON.parse(await file.readFile("utf8")));
        if (!data.success || data.data.channelId !== channelId || data.data.requestId !== requestId) return [];
        const { repository, chatId, events } = data.data;
        return events.flatMap((entry) => {
          if (entry.source === "gitea" && entry.payload.repository.full_name !== repository) return [];
          if (entry.source === "mattermost" && entry.payload.channel_id !== chatId) return [];
          const event =
            entry.source === "gitea"
              ? giteaNotificationToUEM(entry.payload, "channel", Date.now())
              : mattermostEventToUEM(
                  {
                    event: entry.event,
                    seq: 0,
                    broadcast: { channel_id: chatId },
                    data: { channel_type: "O", post: JSON.stringify(entry.payload) },
                  },
                  "channel",
                  Date.now(),
                );
          return [{ key: event.event_id, source: event.source, kind: event.kind, text: redactText(event.summary) }];
        });
      } finally {
        await file.close();
      }
    },
    catch: channelFailure,
  }).pipe(Effect.orElseSucceed(() => []));
});
