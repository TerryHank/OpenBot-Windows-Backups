import { Alert, AlertDescription, Button, Checkbox, Dialog, IconButton, Input, Plus, Search, X } from "@openbot/ui";
import { ChannelMemberRow } from "@openbot/ui/features/channels/ChannelMemberRow";
import { useText } from "@openbot/ui/text";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";
import { useChannels } from "./channels-context";
import { matchesAgentSearch } from "./channels-draft";

export type RenderAgentSetup = (saved: (id: string) => void, cancel: () => void) => JSX.Element;

export function BlueprintMembers(props: { channelId: string; renderAgentSetup: RenderAgentSetup }) {
  const channels = useChannels();
  const { t } = useText();
  const scope = untrack(channels.organizationScope);
  const [open, setOpen] = createSignal(false);
  const [creating, setCreating] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [selection, setSelection] = createSignal<string[]>([]);
  const [saving, setSaving] = createSignal(false);
  let inFlight = false;
  const [failure, setFailure] = createSignal(false);
  const available = createMemo(() => {
    if (!open()) return [];
    const current = channels.state.page?.channel;
    if (current?.id !== props.channelId || current.archived) return [];
    const members = new Set(current.members.map((member) => member.agentId));
    return channels.agents().filter((agent) => !members.has(agent.id));
  });
  const filtered = createMemo(() => available().filter((agent) => matchesAgentSearch(agent, query().trim())));
  const selected = createMemo(() =>
    available()
      .filter((agent) => selection().includes(agent.id))
      .map((agent) => agent.id),
  );
  function close() {
    if (inFlight) return;
    setOpen(false);
    setCreating(false);
    setSelection([]);
    setQuery("");
    setFailure(false);
  }
  async function join(ids: string[]) {
    if (!ids.length || inFlight || scope !== channels.organizationScope()) return;
    inFlight = true;
    setSaving(true);
    setFailure(false);
    let saved = false;
    try {
      saved = await channels.addChannelMembers(props.channelId, ids);
    } catch {
      saved = false;
    } finally {
      inFlight = false;
      setSaving(false);
      if (saved) close();
      else setFailure(true);
    }
  }
  function created(id: string) {
    setCreating(false);
    setQuery("");
    setSelection([id]);
    void join([id]);
  }
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        class="no-drag org-add-members"
        aria-label={t("channel.members.add")}
        title={t("channel.members.add")}
        onClick={() => setOpen(true)}
      >
        <Plus />
        <span>{t("channel.members.add")}</span>
      </Button>
      <Show when={open()}>
        <Dialog.Root
          open
          onOpenChange={(value) => {
            if (!value && !creating()) close();
          }}
        >
          <Dialog.Portal>
            <Dialog.Overlay class="channel-dialog-backdrop">
              <Dialog.Content
                class="channel-create-dialog org-member-dialog"
                data-creating={creating() ? "true" : "false"}
              >
                <Show
                  when={creating()}
                  fallback={
                    <>
                      <header class="channel-dialog-header">
                        <Dialog.Title>{t("channel.members.add")}</Dialog.Title>
                        <IconButton label={t("common.close")} variant="ghost" disabled={saving()} onClick={close}>
                          <X />
                        </IconButton>
                      </header>
                      <div class="channel-create-form">
                        <fieldset class="channel-picker" disabled={saving()}>
                          <label class="search-field channel-member-search">
                            <Search class="channel-search-icon" aria-hidden="true" />
                            <Input
                              type="search"
                              aria-label={t("channel.create.searchAgents")}
                              placeholder={t("channel.create.searchAgents")}
                              value={query()}
                              onValueChange={setQuery}
                            />
                          </label>
                          <div class="channel-picker-list">
                            <div class="channel-picker-body">
                              <For
                                each={filtered()}
                                fallback={
                                  <p class="channel-member-menu-empty" role="status">
                                    {t("channel.create.noMatches")}
                                  </p>
                                }
                              >
                                {(agent) => (
                                  <label class="channel-picker-entry" for={`org-member-${agent.id}`}>
                                    <ChannelMemberRow
                                      agent={agent}
                                      fallbackName={agent.name}
                                      description={agent.description}
                                      leading={
                                        <Checkbox
                                          id={`org-member-${agent.id}`}
                                          checked={selection().includes(agent.id)}
                                          onChange={(event) => {
                                            const checked = event.currentTarget.checked;
                                            setSelection((ids) =>
                                              checked ? [...ids, agent.id] : ids.filter((id) => id !== agent.id),
                                            );
                                          }}
                                        />
                                      }
                                    />
                                  </label>
                                )}
                              </For>
                            </div>
                          </div>
                        </fieldset>
                        <Show when={failure()}>
                          <Alert>
                            <AlertDescription>{channels.state.error || t("channel.error.update")}</AlertDescription>
                          </Alert>
                        </Show>
                        <footer class="channel-editor-footer">
                          <Button
                            variant="secondary"
                            disabled={saving()}
                            onClick={() => {
                              setFailure(false);
                              setCreating(true);
                            }}
                          >
                            <Plus />
                            {t("sidebar.new.agent")}
                          </Button>
                          <Button disabled={saving() || !selected().length} onClick={() => void join(selected())}>
                            {t("channel.members.add")}
                            <Show when={selected().length}> · {selected().length}</Show>
                          </Button>
                        </footer>
                      </div>
                    </>
                  }
                >
                  <Dialog.Title class="sr-only">{t("sidebar.new.agent")}</Dialog.Title>
                  {props.renderAgentSetup(created, () => setCreating(false))}
                </Show>
              </Dialog.Content>
            </Dialog.Overlay>
          </Dialog.Portal>
        </Dialog.Root>
      </Show>
    </>
  );
}
