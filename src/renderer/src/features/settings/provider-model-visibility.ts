import type { AgentModelId, AgentProviderId, OpenBotDesktopApi, ProviderModelVisibility } from "@openbot/contracts/ipc";
import type { ProviderModelVisibilityControl } from "@openbot/ui/features/settings/ProviderSettingsPage";
import { useText } from "@openbot/ui/text";
import { createEffect, createStore, onCleanup, untrack } from "solid-js";

export type HostModelVisibilityCalls = Pick<
  OpenBotDesktopApi["hostAdmin"],
  "getModelVisibility" | "setModelVisibility"
>;

export interface HostModelVisibilityOptions {
  calls?: HostModelVisibilityCalls;
}

export interface ProviderModelVisibilitySource extends HostModelVisibilityOptions {
  serverId: string;
}

export function createProviderModelVisibility(
  source: () => ProviderModelVisibilitySource | undefined,
  status: () => unknown,
  configuration: () => unknown,
): () => ((provider: AgentProviderId) => ProviderModelVisibilityControl) | undefined {
  const { t, errorMessage } = useText();
  const calls = (): HostModelVisibilityCalls => source()?.calls ?? window.openbot.hostAdmin;
  const snapshots = new Map<AgentProviderId, ProviderModelVisibility>();
  createEffect(configuration, () => snapshots.clear());

  function open(provider: AgentProviderId): ProviderModelVisibilityControl {
    const [state, setState] = createStore<{
      list: ProviderModelVisibility | null;
      error: string | null;
      stale: boolean;
    }>({
      list: null,
      error: null,
      stale: false,
    });
    let generation = 0;
    let reads = 0;
    let saving = false;
    let loading = false;
    let refresh = false;
    let closed = false;
    onCleanup(() => {
      closed = true;
      reads++;
    });
    let queued: { shown: AgentModelId[] | null } | null = null;

    function load(serverId: string, request: number, preserveError = false): void {
      if (loading) {
        refresh = true;
        return;
      }
      loading = true;
      const read = ++reads;
      untrack(calls)
        .getModelVisibility(provider, serverId)
        .then(
          (next) => {
            if (request === generation && read === reads && !saving) {
              snapshots.set(provider, structuredClone(next));
              setState((draft) => {
                draft.list = next;
                draft.stale = false;
                if (!preserveError) draft.error = null;
              });
            }
          },
          (error: unknown) => {
            if (request === generation && read === reads && !saving)
              setState((draft) => {
                draft.error = errorMessage(error, t("provider.settings.modelsLoadFailed"));
                draft.stale = true;
              });
          },
        )
        .finally(() => {
          if (request !== generation || read !== reads) return;
          loading = false;
          if (refresh && !saving) {
            refresh = false;
            load(serverId, request);
          }
        });
    }

    createEffect(configuration, () => {
      const serverId = untrack(source)?.serverId;
      const request = ++generation;
      loading = false;
      refresh = false;
      saving = false;
      queued = null;
      const previous = serverId === undefined ? undefined : snapshots.get(provider);
      setState(() => ({ list: previous ? structuredClone(previous) : null, error: null, stale: !!previous }));
      if (serverId !== undefined) load(serverId, request);
    });

    let opened = false;
    createEffect(status, () => {
      if (!opened) {
        opened = true;
        return;
      }
      const serverId = untrack(source)?.serverId;
      if (serverId !== undefined && !saving && queued === null) load(serverId, generation);
    });

    async function flush(serverId: string, request: number): Promise<void> {
      const target = calls();
      saving = true;
      loading = false;
      refresh = false;
      snapshots.delete(provider);
      try {
        while (queued && request === generation) {
          const { shown } = queued;
          queued = null;
          try {
            const next = await target.setModelVisibility({ provider, shown }, serverId);
            if (!closed && request === generation && queued === null) {
              snapshots.set(provider, structuredClone(next));
              setState((draft) => {
                draft.list = next;
              });
            }
          } catch (error) {
            if (closed || request !== generation) return;
            queued = null;
            setState((draft) => {
              draft.error = errorMessage(error, t("error.provider.useChangeFailed"));
            });
            saving = false;
            load(serverId, request, true);
            return;
          }
        }
      } finally {
        if (request === generation) saving = false;
      }
    }

    return {
      get stale() {
        return state.stale;
      },
      get list() {
        return state.list;
      },
      get error() {
        return state.error;
      },
      onChange: (shown) => {
        const serverId = source()?.serverId;
        if (serverId === undefined || !state.list || state.stale) return;
        setState((draft) => {
          if (draft.list) {
            draft.list.shown = [...shown];
            draft.list.changed = true;
          }
          draft.error = null;
        });
        queued = { shown: [...shown] };
        reads++;
        if (!saving) void flush(serverId, generation);
      },
      onReset: () => {
        const serverId = source()?.serverId;
        if (serverId === undefined || !state.list || state.stale) return;
        setState((draft) => {
          draft.error = null;
        });
        queued = { shown: null };
        reads++;
        if (!saving) void flush(serverId, generation);
      },
    };
  }

  return () => (source() ? open : undefined);
}
