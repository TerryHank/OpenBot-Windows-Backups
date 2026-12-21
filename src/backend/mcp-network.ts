import { isIP } from "node:net";
import { Effect } from "effect";
import { Agent, type Dispatcher, ProxyAgent } from "undici";

export interface McpProxySettings {
  http: string | undefined;
  https: string | undefined;
  noProxy: string;
}

let lookup: (() => Promise<McpProxySettings | undefined>) | undefined;
let current: McpProxySettings | undefined;
let pending: Promise<void> | undefined;
let expires = 0;
const dispatchers = new Map<string, Dispatcher>();
const localHosts = [
  "localhost",
  ".localhost",
  "127.0.0.1",
  "::1",
  "0.0.0.0",
  ".local",
  ".lan",
  "127.0.0.0/8",
  "10.0.0.0/8",
  "192.168.0.0/16",
  "172.16.0.0/12",
  "169.254.0.0/16",
];

function adopt(value: McpProxySettings | undefined) {
  current = value;
  for (const [key, dispatcher] of dispatchers) {
    if (!key || key === value?.http || key === value?.https) continue;
    dispatchers.delete(key);
    void dispatcher.close().catch(() => undefined);
  }
}

export function useMcpProxySource(source: () => Promise<McpProxySettings | undefined>) {
  lookup = source;
  expires = 0;
}

async function refresh() {
  const load = lookup;
  if (!load) return;
  if (pending) return pending;
  if (Date.now() < expires) return;
  pending = load()
    .then(adopt, () => adopt(undefined))
    .finally(() => {
      expires = Date.now() + 5000;
      pending = undefined;
    });
  return pending;
}

export const refreshMcpNetwork = Effect.fn("McpNetwork.refresh")(function* () {
  if (lookup) yield* Effect.promise(refresh);
});

export function invalidateMcpNetwork() {
  expires = 0;
}

export function mcpChildEnvironment(): Record<string, string> {
  if (!lookup) return {};
  if (!current) return { NO_PROXY: "*" };
  const bypass = new Set(localHosts);
  for (const entry of current.noProxy.split(",")) {
    const host = entry.trim().toLowerCase();
    if (host && !host.includes("[") && !host.includes("]") && !host.includes(":")) bypass.add(host);
  }
  return {
    ...(current.http ? { HTTP_PROXY: current.http } : {}),
    ...(current.https ? { HTTPS_PROXY: current.https } : {}),
    NO_PROXY: [...bypass].join(","),
    NODE_USE_ENV_PROXY: "1",
  };
}

function localAddress(host: string): boolean {
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".lan"))
    return true;
  if (isIP(host) === 6) {
    if (host.startsWith("::ffff:")) {
      const [a, b] = host
        .slice(7)
        .split(":")
        .map((part) => Number.parseInt(part, 16));
      if (a !== undefined && b !== undefined) return localAddress([a >> 8, a & 255, b >> 8, b & 255].join("."));
    }
    return host === "::1" || host === "::" || /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/u.test(host);
  }
  if (isIP(host) === 4) return /^(?:0\.|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|169\.254\.)/u.test(host);
  return !host.includes(".");
}

export function mcpProxyFor(url: URL) {
  if (!current) return undefined;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$|\.$/gu, "");
  if (localAddress(host)) return undefined;
  const port = url.port || (url.protocol === "https:" ? "443" : "80");
  for (const rule of current.noProxy.toLowerCase().split(",")) {
    const key = rule.trim();
    if (key === "*" || key === host || key === `${host}:${port}`) return undefined;
    if (key.startsWith("*.") && host.endsWith(key.slice(1))) return undefined;
    if (key.startsWith(".") && host.endsWith(key)) return undefined;
    if (key.endsWith(".*") && host.startsWith(key.slice(0, -1))) return undefined;
  }
  return url.protocol === "https:" ? current.https : url.protocol === "http:" ? current.http : undefined;
}

export async function mcpFetch(
  input: string | URL,
  init?: RequestInit,
  fallback?: (url: string, init: RequestInit) => Promise<Response>,
): Promise<Response> {
  if (!lookup) return fallback ? fallback(input.toString(), init ?? {}) : fetch(input, init);
  await refresh();
  const proxy = mcpProxyFor(new URL(input));
  if (!proxy && fallback && !current) return fallback(input.toString(), init ?? {});
  const key = proxy ?? "";
  let dispatcher = dispatchers.get(key);
  if (!dispatcher) {
    dispatcher = proxy ? new ProxyAgent(proxy) : new Agent();
    dispatchers.set(key, dispatcher);
  }
  const options: RequestInit & { dispatcher: Dispatcher } = { ...init, dispatcher };
  return fetch(input, options);
}
