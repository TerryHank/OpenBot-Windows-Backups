import { readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

type ContextFile = { path: string; content: string };
type ContextEvent = { systemPromptOptions?: { contextFiles?: ContextFile[]; cwd?: string } };
type ContextHost = { on(name: "before_agent_start", handler: (event: ContextEvent) => void): void };

export default function openBotContext(pi: ContextHost) {
  const root = process.env.OPENBOT_LOCAL_ROOT;
  if (!root) return;
  const installFile = join(root, "AGENTS.md");
  const canonical = (path: string) => {
    try {
      return realpathSync.native(path).toLowerCase();
    } catch {
      return resolve(path).toLowerCase();
    }
  };
  pi.on("before_agent_start", (event) => {
    const options = event.systemPromptOptions;
    if (!options) return;
    const content = readFileSync(installFile, "utf8");
    const files = options.contextFiles ?? [];
    const source = canonical(installFile);
    for (let i = files.length - 1; i >= 0; i--) {
      const file = files[i];
      if (file && typeof file.path === "string" && canonical(file.path) === source) files.splice(i, 1);
    }
    files.unshift({ path: installFile, content });
    options.contextFiles = files;
  });
}
