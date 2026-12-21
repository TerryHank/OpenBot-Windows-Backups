import { AGENT_PROVIDERS, type AgentProviderId, type AgentStatus, isAgentProvider } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createSignal } from "solid-js";

const STORAGE_KEY = "openbot:local-provider-settings:v2";
const [snapshotKey, setSnapshotKey] = createSignal<string | null>(null);
export const providerAccountScope = snapshotKey;
let scopeVersion = 0;

export function providerSnapshotStorage() {
  const key = snapshotKey();
  if (!key) return undefined;
  try {
    const storage = window.localStorage;
    return {
      getItem: () => storage.getItem(key),
      setItem: (_name: string, value: string) => storage.setItem(key, value),
      removeItem: () => storage.removeItem(key),
    };
  } catch {
    return undefined;
  }
}

export async function selectProviderSnapshotAccount(account: string | null): Promise<void> {
  const version = ++scopeVersion;
  setSnapshotKey(null);
  try {
    const hash = account === null ? null : await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account));
    if (version !== scopeVersion) return;
    const key = hash
      ? `${STORAGE_KEY}:${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")}`
      : null;
    const storage = window.localStorage;
    for (let i = storage.length - 1; i >= 0; i--) {
      const name = storage.key(i);
      if (name && name !== key && (name.startsWith(`${STORAGE_KEY}:`) || name === "openbot:local-provider-settings:v1"))
        storage.removeItem(name);
    }
    setSnapshotKey(key);
  } catch {
    return;
  }
}
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const RENEW_AFTER_MS = MAX_AGE_MS / 2;

export type ProviderSettingsSnapshot = Partial<Record<AgentProviderId, number>>;

export function readProviderSettingsSnapshot(storage: Pick<Storage, "getItem">, now: number): ProviderSettingsSnapshot {
  const confirmed: ProviderSettingsSnapshot = {};
  try {
    const saved = storage.getItem(STORAGE_KEY);
    if (!saved || saved.length > 1024) return confirmed;
    const parsed = JSON.parse(saved);
    if (!isDynamicRecord(parsed)) return confirmed;
    for (const [id, stamp] of Object.entries(parsed)) {
      if (
        isAgentProvider(id) &&
        typeof stamp === "number" &&
        Number.isFinite(stamp) &&
        stamp <= now &&
        now - stamp < MAX_AGE_MS
      )
        confirmed[id] = stamp;
    }
  } catch {
    return confirmed;
  }
  return confirmed;
}

export function updateProviderSettingsSnapshot(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  current: ProviderSettingsSnapshot,
  status: AgentStatus | undefined,
  offProviders: readonly AgentProviderId[],
  now: number,
): ProviderSettingsSnapshot {
  const previous = readProviderSettingsSnapshot(storage, now);
  const confirmed = { ...previous };
  for (const id of offProviders) delete confirmed[id];
  for (const row of status?.providers ?? []) {
    if (
      row.off ||
      offProviders.includes(row.id) ||
      row.state === "not-installed" ||
      row.state === "outdated" ||
      row.state === "sign-in-required"
    ) {
      delete confirmed[row.id];
    } else if (row.state === "available") {
      const savedAt = confirmed[row.id];
      if (savedAt === undefined || now - savedAt >= RENEW_AFTER_MS) confirmed[row.id] = now;
    }
  }
  if (AGENT_PROVIDERS.some((id) => previous[id] !== confirmed[id])) {
    try {
      if (Object.keys(confirmed).length === 0) storage.removeItem(STORAGE_KEY);
      else storage.setItem(STORAGE_KEY, JSON.stringify(confirmed));
    } catch {
      return confirmed;
    }
  }
  return AGENT_PROVIDERS.some((id) => current[id] !== confirmed[id]) ? confirmed : current;
}
