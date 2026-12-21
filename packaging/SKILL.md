---
name: openbot-cli
description: Send a local OpenBot request to General chat and follow the original delivery receipt.
---

# OpenBot CLI

Scope this skill to the OpenBot installation selected by OPENBOT_INSTALL_ROOT. If the variable is absent, the script can locate its bundled installation or the standard per-user installation.

Use the bundled Python interpreter to run scripts/openbot.py. Run general to confirm the local General chat route. Submit a task with submit --workspace <path> --task-file <utf8-file> --job-id <unique-id>. Omit --agent to use General chat. Follow the original receipt with status --job-id <id> or wait --job-id <id> --seconds 25.

If the native interface is still starting, keep the same job ID and task text for a retry. A receipt means OpenBot accepted a delivery. Check that its status is completed and inspect the answer or the requested files before reporting success.

The owner enables local automation or the dedicated local Codex MCP grant in their OpenBot installation. Keep the user's existing permission scope and model selection. Never create a grant, change the delivery target, or repeat a delivery through another interface in response to access denial.
