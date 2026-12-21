import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, win32 } from "node:path";
import { promisify } from "node:util";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import type { CommandLine } from "electron";
import { useMcpProxySource } from "../backend/mcp-network";

const settingsKey = String.raw`HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`;
const proxyEnvironment = [
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_USE_ENV_PROXY",
  "npm_config_proxy",
  "npm_config_https_proxy",
  "npm_config_http_proxy",
];
const loopback = "localhost,127.0.0.1,::1";
const query = promisify(execFile);

function proxyEnabled(parsed: unknown) {
  return isDynamicRecord(parsed) && parsed.version === 1 && parsed.useSystemProxy === true;
}

function readMode(directory: string) {
  try {
    return proxyEnabled(JSON.parse(readFileSync(join(directory, "openbot-app-behavior-preference-v1.json"), "utf8")));
  } catch {
    return false;
  }
}

const registryProxy = Effect.fn("WindowsNetwork.registryProxy")(function* () {
  const result = yield* Effect.tryPromise({
    try: (signal) =>
      query(win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "reg.exe"), ["query", settingsKey], {
        windowsHide: true,
        timeout: 1800,
        maxBuffer: 131072,
        signal,
        encoding: "utf8",
      }),
    catch: () => null,
  }).pipe(Effect.catch(() => Effect.succeed(null)));
  return result?.stdout ?? "";
});

function address(input: string | undefined) {
  if (!input || !/^(?:https?:\/\/)?(?:[a-z0-9.-]+|\[[a-f0-9:]+\]):\d{1,5}$/iu.test(input)) return undefined;
  try {
    const url = new URL(input.includes("://") ? input : `http://${input}`);
    if (url.port === "0") return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

export function windowsToolProxy(settings: string) {
  if (!/^\s*ProxyEnable\s+REG_DWORD\s+0x0*1\s*$/imu.test(settings)) return undefined;
  if (/^\s*AutoConfigURL\s+REG_SZ[ \t]+\S/imu.test(settings)) return undefined;
  const proxy = /^\s*ProxyServer\s+REG_SZ[ \t]+([^\r\n]+)/imu.exec(settings)?.[1]?.trim();
  if (!proxy) return undefined;
  const shared = address(proxy);
  const entries = proxy.split(";").map((part) => part.trim());
  const http = shared ?? address(entries.find((part) => /^http=/iu.test(part))?.slice(5));
  const https = shared ?? address(entries.find((part) => /^https=/iu.test(part))?.slice(6));
  if (!http && !https) return undefined;
  const bypass = /^\s*ProxyOverride\s+REG_SZ[ \t]+([^\r\n]+)/imu.exec(settings)?.[1] ?? "";
  const hosts = bypass
    .split(";")
    .map((host) => host.trim())
    .filter((host) => /^[a-z0-9*_.:[\]-]+$/iu.test(host));
  return { http, https, noProxy: [loopback, ...hosts].join(",") };
}

export async function configureWindowsNetwork(
  commandLine: Pick<CommandLine, "removeSwitch" | "appendSwitch">,
  directory: string,
) {
  for (const key of proxyEnvironment) {
    delete process.env[key];
    delete process.env[key.toLowerCase()];
  }
  for (const key of ["proxy-server", "proxy-bypass-list", "proxy-pac-url", "proxy-auto-detect", "no-proxy-server"])
    commandLine.removeSwitch(key);
  useMcpProxySource(async () => windowsToolProxy(await Effect.runPromise(registryProxy())));
  if (!readMode(directory)) {
    commandLine.appendSwitch("no-proxy-server");
    process.env.NO_PROXY = "*";
    return;
  }
  const proxy = windowsToolProxy(await Effect.runPromise(registryProxy()));
  if (!proxy) return;
  if (proxy.http) process.env.HTTP_PROXY = proxy.http;
  if (proxy.https) process.env.HTTPS_PROXY = proxy.https;
  process.env.NO_PROXY = proxy.noProxy;
  process.env.NODE_USE_ENV_PROXY = "1";
  const { EnvHttpProxyAgent, setGlobalDispatcher } = await import("undici");
  setGlobalDispatcher(
    new EnvHttpProxyAgent({ httpProxy: proxy.http ?? "", httpsProxy: proxy.https ?? "", noProxy: proxy.noProxy }),
  );
}
