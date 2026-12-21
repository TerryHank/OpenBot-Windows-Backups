import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isCustomAgentId } from "@openbot/contracts/agent-providers";
import type { CustomAgentConfig } from "./custom-acp-agents-client";
import type { CustomProviderConfig } from "./opencode-config";

export function dshAgents(
  providers: readonly CustomProviderConfig[],
  existing: readonly CustomAgentConfig[],
): CustomAgentConfig[] {
  const root = process.env.OPENBOT_LOCAL_ROOT;
  if (!root) return [];
  const homeRoot = process.env.OPENBOT_LOCAL_DSH_HOME ?? join(root, "desktop", "harness");
  const sharedRules = process.env.OPENBOT_CHANNEL_BLUEPRINT === "1" || process.env.OPENBOT_DEV_ORGANIZATION === "1";
  const skillHome = process.env.DSH_AGENTS_HOME?.trim() || join(homedir(), ".agents");
  const command = join(root, "node.exe");
  const cli = join(root, "dsh", "node_modules", "@deepseek-ai", "dsh", "lib", "bin.js");
  return providers.flatMap((provider): CustomAgentConfig[] => {
    if (provider.harness !== "acp" || !provider.models.length) return [];
    const id = provider.id;
    if (existing.some((a) => a.id === id) || !isCustomAgentId(id)) return [];
    const home = join(homeRoot, createHash("sha256").update(id).digest("hex").slice(0, 24));
    const models = provider.models.map((model) => ({
      id: model.id,
      name: model.name,
      ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
      ...(model.maxOutput ? { maxTokens: model.maxOutput } : {}),
      input: model.inputs?.includes("image") ? ["text", "image"] : ["text"],
      ...(model.reasoningEfforts?.length ? { reasoning: true } : {}),
    }));
    const firstModel = models[0];
    if (!firstModel) return [];
    const patch = JSON.stringify([
      ...(sharedRules ? [{ id: "skill-filesystem", config: { agentsHome: skillHome } }] : []),
      {
        id: "llm-pi-ai",
        config: {
          providers: {
            obendpoint: {
              api: "openai-completions",
              baseURL: provider.baseUrl,
              models,
              ...(provider.apiKey ? { apiKeyEnv: "OPENBOT_DSH_ENDPOINT_KEY" } : {}),
            },
          },
        },
      },
      { id: "agent-default-model", config: { provider: "obendpoint", model: firstModel.id } },
    ]);
    const path = join(home, `${createHash("sha256").update(patch).digest("hex").slice(0, 24)}.yml`);
    mkdirSync(home, { recursive: true });
    if (!existsSync(path)) writeFileSync(path, patch, { encoding: "utf8", mode: 0o600 });
    return [
      {
        id,
        name: provider.name,
        command,
        args: [cli, "--profile", "acp", "--patch", path],
        env: [
          { name: "DSH_HOME", value: home },
          ...(sharedRules ? [{ name: "DSH_AGENTS_HOME", value: root }] : []),
          ...(provider.apiKey ? [{ name: "OPENBOT_DSH_ENDPOINT_KEY", value: provider.apiKey }] : []),
        ],
        usagePrompt: null,
        dshModels: provider.models,
      },
    ];
  });
}
