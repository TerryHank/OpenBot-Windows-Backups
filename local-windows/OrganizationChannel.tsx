import { Button, NativeSelect, Network, Send, Textarea } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createSignal, For, onSettled, Show, untrack } from "solid-js";
import { type LiveTask, liveChannelFlow } from "../src/renderer/src/features/organization/channel-flow";
import { type ChannelAgent, teamGoal } from "../src/renderer/src/features/organization/channel-organization";
import { OrganizationCanvas } from "../src/renderer/src/features/organization/OrganizationCanvas";
import "./organization-channel.css";

type Room = { id: string; name: string; leadAgentId: string | null; members: ChannelAgent[] };
type Post = { id: string; author: string; text: string; taskId: string | null; replyToMessageId?: string };
interface ChannelHost {
  (action: "channels"): Promise<Room[]>;
  (
    action: "read",
    input: { channelId: string },
  ): Promise<{ messages: Post[]; tasks: LiveTask[]; members?: ChannelAgent[] }>;
  (
    action: "post",
    input: { channelId: string; requestId: string; text: string; recipientAgentId?: string },
  ): Promise<void>;
}
export function OrganizationChannel(props: { host: ChannelHost }) {
  const { t } = useText();
  const [rooms, setRooms] = createSignal<Room[]>([]);
  const [selected, setSelected] = createSignal("");
  const [failed, setFailed] = createSignal(false);
  onSettled(() => {
    void props.host("channels").then(
      (list) => {
        setRooms(list);
        setSelected((list.find((r) => r.name === "小组") ?? list[0])?.id ?? "");
      },
      () => setFailed(true),
    );
  });
  return (
    <main class="org-client">
      <header>
        <Network />
        <NativeSelect
          aria-label={t("workflow.org.channelPick")}
          value={selected()}
          onChange={(event) => setSelected(event.currentTarget.value)}
        >
          <For each={rooms()}>{(room) => <option value={room.id}>{room.name}</option>}</For>
        </NativeSelect>
      </header>
      <Show
        when={rooms().find((room) => room.id === selected())}
        keyed
        fallback={<p>{t(failed() ? "workflow.org.channelError" : "workflow.org.noChannel")}</p>}
      >
        {(room) => <ChannelRoom room={room} host={props.host} />}
      </Show>
    </main>
  );
}
function ChannelRoom(props: { room: Room; host: ChannelHost }) {
  const { t } = useText();
  const room = untrack(() => props.room);
  const id = room.id;
  const [roster, setRoster] = createSignal(room.members);
  const knownAgents = new Set(room.members.map((m) => m.name));
  const scope = JSON.stringify(["local", id]);
  const [editing, setEditing] = createSignal(false);
  const [recipient, setRecipient] = createSignal<string>();
  let composer!: HTMLTextAreaElement;
  const [draft, setDraft] = createSignal("");
  const [posts, setPosts] = createSignal<Post[]>([]);
  const [tasks, setTasks] = createSignal<LiveTask[]>([]);
  const activity = liveChannelFlow(() => ({
    tasks: tasks(),
    lead: room.leadAgentId,
    posts: posts().map((post) => ({
      id: post.id,
      taskId: post.taskId,
      replyTo: post.replyToMessageId,
      streaming: false,
      agent: roster().find((m) => m.name === post.author)?.id ?? null,
    })),
  }));
  const [pending, setPending] = createSignal(false);
  const [status, setStatus] = createSignal<"channelSent" | "channelError" | "channelSendError">();
  let reading = false;
  let disposed = false;
  let feed!: HTMLDivElement;
  let previous: { requestId: string; text: string; recipientAgentId?: string } | undefined;
  async function refresh() {
    if (reading || disposed) return;
    reading = true;
    try {
      const rows = await props.host("read", { channelId: id });
      if (disposed) return;
      const bottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 70;
      if (rows.members && JSON.stringify(rows.members) !== JSON.stringify(roster())) {
        for (const member of rows.members) knownAgents.add(member.name);
        setRoster(rows.members);
      }
      setPosts(rows.messages);
      setTasks(rows.tasks);
      if (bottom)
        requestAnimationFrame(() => {
          if (!disposed) feed.scrollTop = feed.scrollHeight;
        });
      setStatus((value) => (value === "channelError" ? undefined : value));
    } catch {
      if (!disposed) setStatus("channelError");
    } finally {
      reading = false;
    }
  }
  onSettled(() => {
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 1800);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  });
  async function send() {
    const text = draft().trim();
    if (!text || pending()) return;
    const addressed = { text, recipientAgentId: text.startsWith("@") ? undefined : recipient() };
    if (previous?.text !== addressed.text || previous.recipientAgentId !== addressed.recipientAgentId)
      previous = { ...addressed, requestId: crypto.randomUUID() };
    setPending(true);
    try {
      await props.host("post", { channelId: id, ...previous });
      previous = undefined;
      setRecipient(undefined);
      setDraft("");
      setStatus("channelSent");
      await refresh();
    } catch {
      setStatus("channelSendError");
    } finally {
      setPending(false);
    }
  }
  return (
    <div class="org-room" data-open={String(editing())}>
      <section>
        <div class="org-feed" ref={feed}>
          <For each={posts()} fallback={<h2>{room.name}</h2>}>
            {(post) => (
              <article>
                <strong>{post.author}</strong>
                <p>{post.text}</p>
              </article>
            )}
          </For>
        </div>
        <footer>
          <Show when={roster().find((m) => m.id === recipient())}>
            {(member) => (
              <Button
                variant="secondary"
                size="xs"
                title={t("workflow.org.unlinkTarget")}
                onClick={() => setRecipient(undefined)}
              >
                {t("workflow.org.toAgent", { name: member().name })} ×
              </Button>
            )}
          </Show>
          <Show when={status()}>{(value) => <span role="status">{t(`workflow.org.${value()}`)}</span>}</Show>
          <div>
            <Textarea
              ref={composer}
              disabled={pending()}
              value={draft()}
              onValueChange={(value) => {
                setDraft(value);
                setStatus(undefined);
              }}
              aria-label={t("workflow.org.channelMessage")}
              placeholder={t("workflow.org.channelMessage")}
              rows={3}
            />
            <Button size="sm" disabled={pending() || !draft().trim()} onClick={() => void send()}>
              <Send />
              {t("workflow.org.send")}
            </Button>
          </div>
        </footer>
      </section>
      <aside>
        <Show
          when={editing()}
          fallback={
            <>
              <strong>{t("workflow.org.channelMembers")}</strong>
              <For each={roster()}>{(member) => <div>{member.name}</div>}</For>
              <Button variant="secondary" disabled={pending()} onClick={() => setEditing(true)}>
                <Network />
                {t("workflow.org.title")}
              </Button>
            </>
          }
        >
          <Button class="org-close" variant="ghost" size="sm" onClick={() => setEditing(false)}>
            <Network />
            {t("workflow.org.title")}
          </Button>
          <OrganizationCanvas
            serverId={scope}
            agents={roster()}
            channel={{
              name: room.name,
              goal: teamGoal(
                posts().findLast((post) => !knownAgents.has(post.author) && !post.replyToMessageId)?.text ?? "",
              ),
              recipient: recipient(),
              onAddress: (id) => {
                if (!pending()) {
                  setRecipient(id);
                  composer.focus();
                }
              },
              readOnly: false,
              activity: activity(),
            }}
          />
        </Show>
      </aside>
    </div>
  );
}
