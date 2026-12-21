import type {
  CustomProviderRestart,
  CustomProviderSummary,
  SaveCustomProviderInput,
  UpdateCustomProviderInput,
} from "@openbot/contracts/ipc";
import { currentText } from "@openbot/ui/text";
import { createStore } from "solid-js";
import { desktopAnalytics } from "../../../analytics";
import type { CustomProvidersEndpointApi } from "../custom-providers-port";

interface CustomProvidersState {
  providers: CustomProviderSummary[];
  loaded: boolean;
  failed: boolean;
}

async function tracked<T>(
  action: "custom_provider_saved" | "custom_provider_removed",
  run: () => Promise<T>,
): Promise<T> {
  try {
    const result = await run();
    desktopAnalytics.track("provider_action", { action, result: "succeeded" });
    return result;
  } catch (error) {
    desktopAnalytics.track("provider_action", {
      action,
      result: "failed",
      failure_code: action === "custom_provider_saved" ? "update_failed" : "delete_failed",
    });
    throw error;
  }
}

export function createCustomProvidersStore(api: () => CustomProvidersEndpointApi | undefined) {
  const [state, setState] = createStore<CustomProvidersState>({ providers: [], loaded: false, failed: false });
  let listVersion = 0;
  let scope = 0;
  let pending: Promise<void> | undefined;

  function resetCustomProviders(): void {
    scope++;
    listVersion++;
    pending = undefined;
    setState(() => ({ providers: [], loaded: false, failed: false }));
  }

  function apply(providers: CustomProviderSummary[]): void {
    listVersion += 1;
    pending = undefined;
    setState((current) => {
      current.providers = providers;
      current.loaded = true;
      current.failed = false;
    });
  }

  function customProviders(): CustomProviderSummary[] {
    return state.providers;
  }

  function customProvidersLoaded(): boolean {
    return state.loaded;
  }

  function refreshCustomProviders(): Promise<void> {
    if (pending) return pending;
    const group = api();
    if (!group) return Promise.resolve();
    const readVersion = ++listVersion;
    setState((current) => {
      current.failed = false;
    });
    const request = Promise.resolve()
      .then(() => group.list())
      .then(
        (providers) => {
          if (listVersion === readVersion) apply(providers);
        },
        (error: unknown) => {
          if (listVersion !== readVersion) return;
          setState((current) => {
            current.failed = true;
          });
          throw error;
        },
      )
      .finally(() => {
        if (pending === request) pending = undefined;
      });
    pending = request;
    return request;
  }

  async function saveCustomProvider(input: SaveCustomProviderInput): Promise<CustomProviderRestart> {
    const group = api();
    if (!group) throw new Error(currentText().t("customProvider.saveUnavailable"));
    const target = scope;
    const result = await tracked("custom_provider_saved", () => group.save(input));
    if (scope === target) apply(result.providers);
    return result.restart;
  }

  async function updateCustomProvider(input: UpdateCustomProviderInput): Promise<CustomProviderRestart> {
    const group = api();
    if (!group) throw new Error(currentText().t("customProvider.saveUnavailable"));
    const target = scope;
    const result = await tracked("custom_provider_saved", () => group.update(input));
    if (scope === target) apply(result.providers);
    return result.restart;
  }

  async function deleteCustomProvider(id: string): Promise<CustomProviderRestart> {
    const group = api();
    if (!group) throw new Error(currentText().t("customProvider.removeUnavailable"));
    const target = scope;
    const result = await tracked("custom_provider_removed", () => group.delete({ id }));
    if (scope === target) apply(result.providers);
    return result.restart;
  }

  return {
    customProviders,
    customProvidersLoaded,
    customProvidersFailed: () => state.failed,
    resetCustomProviders,
    refreshCustomProviders,
    saveCustomProvider,
    updateCustomProvider,
    deleteCustomProvider,
  };
}
