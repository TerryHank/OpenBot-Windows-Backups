import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Effect } from "effect";

type Pending = { resolve: (text: string) => void; reject: () => void };
let current: ReturnType<typeof start> | undefined;

function start(python: string, worker: string) {
  const child: ChildProcessWithoutNullStreams = spawn(
    python,
    ["-I", "-S", "-B", "-u", "-X", "utf8", worker, "--serve"],
    { windowsHide: true, stdio: "pipe" },
  );
  const waiting = new Map<number, Pending>();
  let sequence = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const close = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(idle);
    if (current?.child === child) current = undefined;
    child.stdin.end();
    for (const item of waiting.values()) item.reject();
    waiting.clear();
  };
  child.stderr.resume();
  child.once("error", close);
  child.once("exit", close);
  child.stdin.on("error", close);
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("line", (line) => {
    const split = line.indexOf("\t");
    const item = waiting.get(Number(line.slice(0, split)));
    if (split < 1 || !item) {
      close();
      return;
    }
    item.resolve(line.slice(split + 1));
  });
  function send(path: string, payload: string, signal: AbortSignal) {
    return new Promise<string>((resolve, reject) => {
      if (stopped || signal.aborted) {
        reject(new Error("Board unavailable"));
        return;
      }
      const id = ++sequence;
      clearTimeout(idle);
      const done = () => {
        waiting.delete(id);
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (!waiting.size && !stopped) idle = setTimeout(close, 60000).unref();
      };
      const abort = () => {
        waiting.set(id, { resolve: done, reject: done });
        reject(new Error("Board request cancelled"));
      };
      const timer = setTimeout(() => {
        child.kill();
        close();
      }, 15000);
      waiting.set(id, {
        resolve: (data) => {
          done();
          resolve(data);
        },
        reject: () => {
          done();
          reject(new Error("Board worker stopped"));
        },
      });
      signal.addEventListener("abort", abort, { once: true });
      child.stdin.write(`${JSON.stringify({ id, path, payload })}\n`);
    });
  }
  return { child, python, worker, send, close };
}
export function requestBoardProcess(
  python: string,
  worker: string,
  path: string,
  payload: string,
  signal: AbortSignal,
) {
  if (current && (current.worker !== worker || current.python !== python)) current.close();
  current ??= start(python, worker);
  return current.send(path, payload, signal);
}
export const closeBoardProcess = Effect.fn("Agensh.closeBoardProcess")(function* () {
  const live = current;
  if (!live) return;
  yield* Effect.promise(
    () =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(() => live.child.kill(), 2000);
        live.child.once("close", () => {
          clearTimeout(timer);
          resolve();
        });
        live.close();
      }),
  );
});
