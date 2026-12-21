import { net, session } from "electron";

export async function sessionFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  try {
    return await net.fetch(input instanceof URL ? input.href : input, {
      ...init,
      credentials: "omit",
      cache: "no-store",
    });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    const code = /^net::(ERR_[A-Z0-9_]+)$/u.exec(error.message)?.[1];
    if (code === undefined) throw error;
    throw new TypeError("fetch failed", { cause: Object.assign(error, { code }) });
  }
}

const routeFailures = new Set([
  "ERR_PROXY_CONNECTION_FAILED",
  "ERR_TUNNEL_CONNECTION_FAILED",
  "ERR_NETWORK_CHANGED",
  "ERR_NAME_NOT_RESOLVED",
]);

export async function githubSessionFetch(url: string, init: RequestInit): Promise<Response> {
  try {
    return await sessionFetch(url, init);
  } catch (error) {
    const reason = error instanceof Error ? error.cause : undefined;
    const signal = init.signal;
    if (
      (init.method ?? "GET") !== "GET" ||
      !url.startsWith("https://api.github.com/") ||
      init.body != null ||
      !signal ||
      signal.aborted ||
      !(reason instanceof Error) ||
      !("code" in reason) ||
      typeof reason.code !== "string" ||
      !routeFailures.has(reason.code)
    )
      throw error;
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      session.defaultSession
        .forceReloadProxyConfig()
        .then(resolve, () => reject(error))
        .finally(() => signal.removeEventListener("abort", abort));
    });
    signal.throwIfAborted();
    return sessionFetch(url, init);
  }
}
