import { expandChatTagReferences } from "@openbot/contracts/chat-tag-references";
import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  Archive,
  ArchiveRestore,
  Button,
  Check,
  DropdownMenu,
  Ellipsis,
  IconButton,
  Input,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  X,
} from "@openbot/ui";
import type { AgentMessage, AgentProfile } from "@openbot/ui/data";
import { AgentDeleteHistoryDialog } from "@openbot/ui/features/conversation/AgentDeleteHistoryDialog";
import { DRAFT_THREAD_ID, MAIN_THREAD_ID } from "@openbot/ui/features/conversation/threads/thread-types";
import { useText } from "@openbot/ui/text";
import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { z } from "zod";
import type { AgentTasks } from "../agent-tasks/agent-tasks-state";
import type { AgentThreadTabsState } from "../agent-threads/agent-thread-tabs";
import "./general-chat-history.css";

interface HistoryProps {
  agent: Pick<AgentProfile, "id" | "updatedAt" | "threadId" | "name" | "avatarSeed" | "avatarHue" | "avatarUrl">;
  serverId: string;
  mainMessages: readonly AgentMessage[];
  tasks: AgentTasks;
  tabs: AgentThreadTabsState;
  onShow: () => void;
  onLatest: () => void;
  onDeleteMain?: (() => Promise<void>) | undefined;
}

function summary(value: string) {
  return expandChatTagReferences(value).replace(/\s+/gu, " ").trim();
}

const preferences = z.object({
  deleted: z.boolean().default(false),
  pins: z.array(z.string()),
  title: z.string().max(INPUT_LIMITS.agentTaskTitle),
  archived: z.boolean(),
});
type Preferences = z.infer<typeof preferences>;

function readPreferences(key: string): Preferences {
  try {
    const result = preferences.safeParse(JSON.parse(localStorage.getItem(key) ?? "null"));
    if (result.success) return result.data;
  } catch {}
  return { pins: [], title: "", archived: false, deleted: false };
}

function firstTitle(messages: readonly AgentMessage[]) {
  const first = messages.find(
    (message) => message.author === "you" && !message.exchange && !message.senderAgentId && message.body.trim(),
  );
  if (!first) return "";
  const text = summary(first.body.slice(0, 2000)).replace(/^(?:请你|麻烦你|请)?(?:帮我|给我|帮忙)?\s*/u, "");
  const subject = text.split(/[。！？!?]\s*/u, 1)[0] || text;
  const chars = Array.from(subject);
  return chars.length > 40 ? `${chars.slice(0, 39).join("")}…` : subject;
}

interface Session {
  id: string;
  title: string;
  time: string;
  archived: boolean;
}

export function GeneralChatHistory(props: HistoryProps) {
  const { t, format } = useText();
  const [search, setSearch] = createSignal("");
  const query = createMemo(() => search().trim().toLowerCase());
  const matches = (value: string) => !query() || value.toLowerCase().includes(query());
  const id = () => props.agent.id;
  const storageKey = () =>
    `openbot:general-sessions:v1:${JSON.stringify([props.serverId, id(), props.agent.threadId])}`;
  const [revision, refresh] = createSignal(0);
  const [saveError, setSaveError] = createSignal(false);
  const [editing, setEditing] = createSignal<{ key: string; id: string }>();
  const [name, setName] = createSignal("");
  const [saving, setSaving] = createSignal(false);
  const [deletingMain, setDeletingMain] = createSignal<string>();
  const saved = createMemo(() => {
    revision();
    return readPreferences(storageKey());
  });
  onSettled(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey()) refresh((n) => n + 1);
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  });
  function update(change: (current: Preferences) => Partial<Preferences>) {
    const key = storageKey();
    const current = readPreferences(key);
    try {
      localStorage.setItem(key, JSON.stringify({ ...current, ...change(current) }));
      refresh((n) => n + 1);
      setSaveError(false);
      return true;
    } catch {
      setSaveError(true);
      return false;
    }
  }
  const mainTitle = createMemo(() => saved().title || firstTitle(props.mainMessages) || t("sidebar.general.main"));
  const pinned = (key: string) => saved().pins.includes(key);
  function togglePin(key: string) {
    update(({ pins }) => ({ pins: pins.includes(key) ? pins.filter((item) => item !== key) : [key, ...pins] }));
  }
  function beginRename(entry: Session) {
    setName(entry.title);
    setEditing({ key: storageKey(), id: entry.id });
  }
  async function rename() {
    const edit = editing();
    const title = name().trim();
    if (!edit || edit.key !== storageKey() || !title || saving()) return;
    setSaving(true);
    try {
      const ok =
        edit.id === MAIN_THREAD_ID ? update(() => ({ title })) : await props.tasks.renameTask(id(), edit.id, title);
      if (ok && edit === editing()) setEditing(undefined);
    } finally {
      setSaving(false);
    }
  }
  const active = () => props.tabs.activeId(id());
  const showDraft = () => props.tabs.hasDraft(id()) && matches(t("sidebar.general.new"));
  const older = () => props.tasks.olderArchived(id());
  const threads = createMemo(() => {
    const hidden = props.tabs.hidden();
    const sessions = (props.tasks.snapshot(id())?.tasks ?? [])
      .filter((task) => task.agentId === id() && task.origin === "user" && !task.routineId && !hidden.has(task.id))
      .map((task) => ({
        id: task.id,
        title: summary(task.title) || t("sidebar.general.new"),
        time: task.updatedAt,
        archived: task.state === "closed",
      }));
    if (!saved().deleted || props.mainMessages.some((message) => message.author === "you"))
      sessions.push({
        id: MAIN_THREAD_ID,
        title: mainTitle(),
        time: props.agent.updatedAt ?? "",
        archived: saved().archived,
      });
    return sessions.sort((a, b) => b.time.localeCompare(a.time));
  });
  const chats = createMemo(() => {
    const order = new Map(saved().pins.map((key, i) => [key, i]));
    return threads()
      .filter((item) => !item.archived && matches(item.title))
      .sort((left, right) => (order.get(left.id) ?? order.size) - (order.get(right.id) ?? order.size));
  });
  const archived = createMemo(() => threads().filter((item) => item.archived && matches(item.title)));
  const date = (time?: string | null) => {
    if (!time || !Number.isFinite(Date.parse(time))) return "";
    const value = new Date(time);
    return format.date(
      value,
      value.toDateString() === new Date().toDateString()
        ? { hour: "2-digit", minute: "2-digit" }
        : { month: "numeric", day: "numeric" },
    );
  };
  function open(threadId: string) {
    if (props.tabs.sideIds(id()).includes(threadId)) props.tabs.toChat(id(), threadId);
    else props.tabs.open(id(), threadId);
    props.onShow();
    if (threadId === MAIN_THREAD_ID) props.onLatest();
  }
  function start() {
    setSearch("");
    props.tabs.startNew(id());
    props.onShow();
  }
  async function archive(threadId: string) {
    if (threadId !== MAIN_THREAD_ID) {
      await props.tabs.archive(id(), threadId);
      return;
    }
    if (!update(() => ({ archived: true })) || active() !== MAIN_THREAD_ID) return;
    const next = chats().find((item) => item.id !== MAIN_THREAD_ID);
    if (next) open(next.id);
    else if (props.tasks.available()) start();
  }
  async function restore(threadId: string) {
    if (threadId === MAIN_THREAD_ID) {
      if (update(() => ({ archived: false }))) open(threadId);
      return;
    }
    const agentId = id();
    await props.tabs.restore(agentId, threadId);
    if (id() === agentId && active() === threadId) props.onShow();
  }
  async function removeMain() {
    const key = storageKey();
    const remove = props.onDeleteMain;
    if (!remove || deletingMain() !== key) return;
    await remove();
    if (storageKey() !== key) return;
    update(({ pins }) => ({
      title: "",
      archived: false,
      deleted: true,
      pins: pins.filter((value) => value !== MAIN_THREAD_ID),
    }));
    const next = chats().find((item) => item.id !== MAIN_THREAD_ID);
    if (next) open(next.id);
    else if (props.tasks.available()) start();
  }
  function remove(entry: Session) {
    if (entry.id === MAIN_THREAD_ID) {
      setDeletingMain(storageKey());
      return;
    }
    void props.tabs.remove(id(), entry.id);
  }
  function row(entry: Session) {
    const changing = () => editing()?.key === storageKey() && editing()?.id === entry.id;
    return (
      <div class="general-session-row" data-active={!entry.archived && active() === entry.id}>
        <Show
          when={changing()}
          fallback={
            <>
              <Button
                variant="ghost"
                class="general-session-open"
                title={entry.title}
                aria-current={!entry.archived && active() === entry.id ? "true" : undefined}
                onClick={() => (entry.archived ? void restore(entry.id) : open(entry.id))}
              >
                <Show when={!entry.archived} fallback={<ArchiveRestore />}>
                  <Show when={pinned(entry.id)} fallback={<MessageSquare />}>
                    <Pin />
                  </Show>
                </Show>
                <span>{entry.title}</span>
                <time>{date(entry.time)}</time>
              </Button>
              <DropdownMenu.Root placement="bottom-end" gutter={4}>
                <DropdownMenu.Trigger
                  class="general-session-menu"
                  aria-label={t("sidebar.general.actions", { title: entry.title })}
                >
                  <Ellipsis aria-hidden="true" />
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content>
                    <Show when={entry.id === MAIN_THREAD_ID || props.tasks.editable()}>
                      <DropdownMenu.Item onSelectAfterClose={() => beginRename(entry)}>
                        <Pencil />
                        {t("sidebar.general.rename")}
                      </DropdownMenu.Item>
                    </Show>
                    <Show when={!entry.archived}>
                      <DropdownMenu.Item onSelectAfterClose={() => togglePin(entry.id)}>
                        <Show when={pinned(entry.id)} fallback={<Pin />}>
                          <PinOff />
                        </Show>
                        {t(pinned(entry.id) ? "sidebar.general.unpin" : "sidebar.general.pin")}
                      </DropdownMenu.Item>
                    </Show>
                    <DropdownMenu.Item
                      onSelectAfterClose={() => (entry.archived ? void restore(entry.id) : void archive(entry.id))}
                    >
                      <Show when={entry.archived} fallback={<Archive />}>
                        <ArchiveRestore />
                      </Show>
                      {t(entry.archived ? "conversation.threads.restore" : "conversation.threads.archive")}
                    </DropdownMenu.Item>
                    <Show
                      when={entry.id === MAIN_THREAD_ID ? props.onDeleteMain !== undefined : props.tasks.editable()}
                    >
                      <DropdownMenu.Separator />
                      <DropdownMenu.Item
                        class="ui-action-menu-danger"
                        disabled={
                          entry.id !== MAIN_THREAD_ID &&
                          props.tasks
                            .snapshot(id())
                            ?.tasks.some(
                              (task) => task.id === entry.id && (task.state === "running" || task.state === "queued"),
                            )
                        }
                        onSelectAfterClose={() => remove(entry)}
                      >
                        <Trash2 />
                        {t("common.delete")}
                      </DropdownMenu.Item>
                    </Show>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </>
          }
        >
          <Input
            ref={(element) =>
              queueMicrotask(() => {
                if (element.isConnected) {
                  element.focus();
                  element.select();
                }
              })
            }
            aria-label={t("sidebar.general.title")}
            value={name()}
            onValueChange={setName}
            maxlength={INPUT_LIMITS.agentTaskTitle}
            disabled={saving()}
            onKeyDown={(event) => {
              if (event.isComposing) return;
              if (event.key === "Enter") {
                event.preventDefault();
                void rename();
              }
              if (event.key === "Escape") {
                event.stopPropagation();
                setEditing(undefined);
              }
            }}
          />
          <IconButton
            variant="ghost"
            label={t("common.save")}
            disabled={!name().trim() || saving()}
            onClick={() => void rename()}
          >
            <Check />
          </IconButton>
          <IconButton
            variant="ghost"
            label={t("common.cancel")}
            disabled={saving()}
            onClick={() => setEditing(undefined)}
          >
            <X />
          </IconButton>
        </Show>
      </div>
    );
  }
  return (
    <nav class="general-chat-history" aria-label={t("sidebar.general.history")}>
      <AgentDeleteHistoryDialog
        agent={{ ...props.agent, name: mainTitle() }}
        open={deletingMain() === storageKey()}
        onClose={() => setDeletingMain(undefined)}
        remove={removeMain}
      />
      <div class="general-history-tools">
        <div class="general-history-search">
          <Search aria-hidden="true" />
          <Input
            type="search"
            aria-label={t("sidebar.general.search")}
            placeholder={t("sidebar.general.search")}
            value={search()}
            onValueChange={setSearch}
          />
        </div>
        <Show when={props.tasks.available()}>
          <IconButton label={t("sidebar.general.new")} onClick={start}>
            <Plus />
          </IconButton>
        </Show>
      </div>
      <div class="general-history-list">
        <h2>{t("sidebar.general.history")}</h2>
        <Show when={saveError()}>
          <p role="alert">{t("sidebar.general.storageError")}</p>
        </Show>
        <Show when={showDraft()}>
          <Button
            variant="ghost"
            aria-current={active() === DRAFT_THREAD_ID ? "true" : undefined}
            onClick={() => open(DRAFT_THREAD_ID)}
          >
            <MessageSquare />
            <span>{t("sidebar.general.new")}</span>
          </Button>
        </Show>
        <For each={chats()}>{row}</For>
        <Show when={!showDraft() && !chats().length && !archived().length}>
          <p>{t("sidebar.general.empty")}</p>
        </Show>
        <Show when={archived().length > 0 || older()}>
          <h3>{t("sidebar.general.archive")}</h3>
          <For each={archived()}>{row}</For>
          <Show when={older()}>
            <Button variant="ghost" disabled={older()?.loading} onClick={() => void props.tasks.loadArchivedPage(id())}>
              {t("sidebar.general.more")}
            </Button>
          </Show>
        </Show>
      </div>
    </nav>
  );
}
