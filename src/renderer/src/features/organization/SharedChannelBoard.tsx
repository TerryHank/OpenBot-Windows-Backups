import { expandChatTagReferences } from "@openbot/contracts/chat-tag-references";
import type {
  ChannelBoardEntry,
  ChannelBoardEntryKind,
  ChannelBoardQuery,
  ChannelBoardRun,
  ChannelBoardView,
} from "@openbot/contracts/ipc";
import { Button, NativeSelect } from "@openbot/ui";
import { useText } from "@openbot/ui/text";
import { createMemo, createSignal, For, onCleanup, onSettled, Show } from "solid-js";
import type { ChannelSharedBoard } from "./channel-organization";

const sections = ["claim", "progress", "handoff", "review"] as const;
type Section = (typeof sections)[number];

function sectionOf(kind: ChannelBoardEntryKind): Section {
  return kind === "result" ? "handoff" : kind;
}

function mergeRuns(previous: ChannelBoardRun[], incoming: ChannelBoardRun[]) {
  const runs = new Map(previous.map((run) => [run.id, run]));
  for (const run of incoming) runs.set(run.id, run);
  return [...runs.values()];
}

export function SharedChannelBoard(props: { source: ChannelSharedBoard }) {
  const { t, format, sourceText } = useText();
  const [view, setView] = createSignal<ChannelBoardView>();
  const [runs, setRuns] = createSignal<ChannelBoardRun[]>([]);
  const [selected, setSelected] = createSignal<string>();
  const [olderThan, setOlderThan] = createSignal<string>();
  const [entries, setEntries] = createSignal<ChannelBoardEntry[]>([]);
  const [beforeEntry, setBeforeEntry] = createSignal<number>();
  const [pending, setPending] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const current = () => view()?.currentId;
  const requestId = () => view()?.requestId;
  let sequence = 0;
  let disposed = false;
  let reading = false;
  let showingOlderRecords = false;
  let showingOlderRuns = false;

  async function load(mode: "replace" | "refresh" | "runs" | "entries", choice: string | null = selected() ?? null) {
    if (disposed || (mode === "refresh" && reading)) return;
    const id = ++sequence;
    const query: ChannelBoardQuery = {};
    if (choice) query.requestId = choice;
    else if ((mode === "entries" || mode === "runs") && requestId()) query.requestId = requestId();
    if (mode === "runs") query.olderThan = olderThan();
    if (mode === "entries") query.beforeEntry = beforeEntry();
    reading = true;
    if (mode !== "refresh") {
      setPending(true);
      setFailed(false);
    }
    try {
      const next = await props.source.read(query);
      if (disposed || id !== sequence) return;
      if (!next) throw new Error("Channel board unavailable.");
      setFailed(false);
      if (mode === "runs") {
        showingOlderRuns = true;
        setRuns((previous) => mergeRuns(previous, next.runs));
        setOlderThan(next.olderThan);
        return;
      }
      setView(next);
      if (mode !== "entries") {
        if (showingOlderRuns)
          setRuns((previous) =>
            mergeRuns(
              next.runs,
              previous.map((row) => next.runs.find((run) => run.id === row.id) ?? row),
            ),
          );
        else {
          setRuns(next.runs);
          setOlderThan(next.olderThan);
        }
      }
      if (mode === "entries") {
        showingOlderRecords = true;
        const existing = new Set(entries().map((entry) => entry.id));
        setEntries((previous) => [...previous, ...next.records.entries.filter((entry) => !existing.has(entry.id))]);
      } else setEntries(next.records.entries);
      setBeforeEntry(next.records.beforeEntry);
    } catch {
      if (!disposed && id === sequence) setFailed(true);
    } finally {
      if (!disposed && id === sequence) {
        reading = false;
        setPending(false);
      }
    }
  }

  onSettled(() => {
    void load("replace");
    const timer = window.setInterval(() => {
      if (!selected() && !showingOlderRecords) void load("refresh");
    }, 5000);
    return () => window.clearInterval(timer);
  });
  onCleanup(() => {
    disposed = true;
  });

  function select(id: string) {
    if (!id || id === requestId()) return;
    const target = id === current() ? undefined : id;
    setSelected(target);
    showingOlderRecords = false;
    setView(undefined);
    setEntries([]);
    setBeforeEntry(undefined);
    void load("replace", target ?? null);
  }

  const grouped = createMemo(() => {
    const groups: Record<Section, ChannelBoardEntry[]> = { claim: [], progress: [], handoff: [], review: [] };
    for (const entry of entries()) groups[sectionOf(entry.kind)].push(entry);
    return groups;
  });
  function time(value: string | number) {
    const date = new Date(value);
    return Number.isFinite(date.getTime())
      ? format.date(date, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })
      : "";
  }
  function runLabel(run: ChannelBoardRun) {
    const title = expandChatTagReferences(run.title).replace(/\s+/gu, " ").slice(0, 88);
    return [
      run.id === current() ? t("workflow.board.current") : "",
      time(run.at),
      title || t("workflow.board.untitled"),
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return (
    <section class="org-shared-board" aria-label={t("workflow.board.title")} aria-busy={pending() ? "true" : "false"}>
      <div class="org-shared-board-controls">
        <Show when={runs().length > 0}>
          <NativeSelect
            aria-label={t("workflow.board.request")}
            value={selected() ?? requestId() ?? ""}
            onChange={(event) => select(event.currentTarget.value)}
          >
            <For each={runs()}>
              {(run) => (
                <option value={run.id} selected={run.id === (selected() ?? requestId())}>
                  {runLabel(run)}
                </option>
              )}
            </For>
          </NativeSelect>
          <Show when={olderThan()}>
            <Button variant="ghost" size="sm" disabled={pending()} onClick={() => void load("runs")}>
              {t("workflow.board.olderRuns")}
            </Button>
          </Show>
        </Show>
      </div>
      <Show when={failed()}>
        <div class="org-shared-board-empty" role="alert">
          <span>{t("workflow.board.failed")}</span>
          <Button variant="ghost" size="sm" onClick={() => void load("replace")}>
            {t("common.retry")}
          </Button>
        </div>
      </Show>
      <Show when={pending() && !view()}>
        <p class="org-shared-board-empty" role="status">
          {t("workflow.board.loading")}
        </p>
      </Show>
      <Show when={view()}>
        {(board) => (
          <>
            <Show
              when={board().requestId}
              fallback={<p class="org-shared-board-empty">{t("workflow.board.noRuns")}</p>}
            >
              <Show when={!board().records.exists}>
                <p class="org-shared-board-empty">{t("workflow.board.noRecords")}</p>
              </Show>
              <For each={sections}>
                {(section) => (
                  <section class="org-shared-board-section">
                    <h3>{t(`workflow.board.${section}`)}</h3>
                    <Show when={section === "progress"}>
                      <For each={board().progress}>
                        {(row) => (
                          <div class="org-shared-board-row">
                            <div class="org-shared-board-meta">
                              <strong>{props.source.agentName(row.agent)}</strong>
                              <span>{t(`workflow.board.state.${row.state}`)}</span>
                            </div>
                            <Show when={row.detail}>
                              <p>{sourceText(row.detail)}</p>
                            </Show>
                          </div>
                        )}
                      </For>
                    </Show>
                    <For each={grouped()[section]}>
                      {(entry) => (
                        <article class="org-shared-board-row">
                          <div class="org-shared-board-meta">
                            <strong>
                              {entry.from
                                ? t("workflow.board.transfer", {
                                    from: props.source.agentName(entry.from),
                                    to: props.source.agentName(entry.agent),
                                  })
                                : props.source.agentName(entry.agent)}
                            </strong>
                            <time>{time(entry.at * 1000)}</time>
                          </div>
                          <Show when={entry.label}>
                            <small class="org-shared-board-label">{entry.label}</small>
                          </Show>
                          <p>{expandChatTagReferences(entry.text)}</p>
                        </article>
                      )}
                    </For>
                    <Show when={!grouped()[section].length && (section !== "progress" || !board().progress.length)}>
                      <p class="org-shared-board-empty">{t("workflow.board.empty")}</p>
                    </Show>
                  </section>
                )}
              </For>
              <Show when={beforeEntry()}>
                <Button variant="ghost" size="sm" disabled={pending()} onClick={() => void load("entries")}>
                  {t("workflow.board.olderEntries")}
                </Button>
              </Show>
            </Show>
          </>
        )}
      </Show>
    </section>
  );
}
