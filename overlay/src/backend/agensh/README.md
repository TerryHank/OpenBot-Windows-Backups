# Channel blueprint beta 7

The Windows test launcher sets OPENBOT_DEV_ORGANIZATION, OPENBOT_BETA_HOME, OPENBOT_BOARD_PYTHON and OPENBOT_BOARD_WORKER. Board tools are available to live blueprint assignments in that environment. The host takes the channel, request, worker and assignment IDs from the active assignment. The tool caller supplies only note data.

The upstream source is [Microsoft Agensh at b1b4a11](https://github.com/microsoft/Agensh/tree/b1b4a11e67d5dae759240b56c2babbbbf1344f73/core). The four board files shared_lessons.py, verifier.py, gquery.py and unfold.py come from core/board-service. The event renderer in channel-delivery.ts adapts core/mini-router/src/uem_render.ts and the batch and duplicate handling in group_messages.ts and dispatcher.ts. See LICENSE for the Microsoft terms.

## Runtime

OpenBot owns workspaces, channel messages, actor access, provider connections, approvals, retries, and the two active assignments per channel. Workers start from the same channel request. A directed input is a prerequisite. Parallel links do not create a prerequisite. The channel service gathers prior results from message IDs and the shared transcript, including input that has passed into a summary. A failed input blocks the receiver. Resume the original input after correcting the failure.

The isolated worker uses the Python standard library. Each channel request gets a separate SQLite file below the test profile's home/channel-boards. It keeps notes, details, active claims, session cursors and tool receipts. This test data is local and persists across restarts. The worker runs outside Electron's event loop and exits after 60 idle seconds. SQLite transactions serialize competing claims. An agent can pass a live claim to a peer on the same run. Board retirement closes the claim session. It preserves the OpenBot identity and conversation.

For a short answer, the agent can include a work label in the part field of channel_result. The board commits the claim, fact and receipt in one transaction. The channel then validates that the same assignment is still active before posting. These are separate stores. An interrupted post can leave a recorded fact. A retry of the same task with the same label and answer reuses its receipt. Other tasks cannot take the delivered label. A dashboard fact alone does not confirm channel delivery.

## Pi and budgets

The test launcher accepts optional -PiRequestLimit and -TokenLimit values. Zero leaves the corresponding limit unset. The first counts Pi request reservations shared by the agents of a single blueprint request, including across retries. It does not include separate connection checks, other providers or HTTP retries internal to a transport. The token limit uses recorded turn totals at task boundaries. Concurrent turns already running may exceed it. Missing usage is not estimated. The Agensh token_budget and token_usage modules use the local host adapter. Their warning goes to the board session instead of launching a new model call.

The beta registers Xing4.1-Preview on the TeleAI endpoint using the Responses API. The Pi blueprint extension requests reasoning.effort none for normal effort and high for high, xhigh or max. The meter records whether the upstream returned the reasoning count. A missing count is unknown. An accepted result for the current assignment ends its Pi loop. A stale receipt or refused publication does not end it. The Pi client ignores the synthetic empty abort event after publication when computing the request count.

On Windows, the launcher detects Git Bash from the Git installation if the default is a WSL launcher or no bash is on PATH. Only managed Pi processes use the added search path. The native shell option in a project still takes priority.

## Event handling

The channel service sends activity timestamps to the local Agensh scheduler every 30 seconds during a running blueprint turn. The idle and silence watchdogs reuse the native assignment ID. A silent worker is marked in channel_board_status. OpenBot retains control over interrupting a turn, approvals and retry policy. Progress summaries include the last activity, active claims, reported facts and token counts. A duplicate normalized work description is detected locally even if two agents use different labels. This check does not ask a separate model to infer semantic similarity.

The beta runs the Agensh SkillConfig and Runtime from skills/infra through channel_runtime.py. The host binds MCP_BOARD to the channel tool prefix and persists schedule cursors and state in the request's SQLite transaction. It loads the fixed publish_nudge skill and two local hooks. Agent-supplied text cannot select or load a Python module. Session, turn and board events drive the loop. Periodic claim cleanup runs on the next event after it is due. A publication reminder waits for the same agent's next session and does not start a model request. Active claims also expire on reads. A board session is a channel assignment. It does not replace the agent's persistent chat.

A successful OpenBot tool or MCP server call can carry new peer notes on its result. A transaction leases a batch to a single call. The host acknowledges that batch after the client receives the response call. A lost response leaves the batch available again after 30 seconds. Channel and history deletion also remove their local board files.

## Verification

scripts/channel-board-performance-e2e.mjs compares the same board operation in alternating process modes. scripts/channel-pi-local-e2e.mjs exercises the installed Pi program against a loopback server. scripts/channel-agensh-loopback-e2e.mjs runs the test channel with three existing agents and restores their original model configuration. Its server supplies predetermined answers. The loopback tests measure program behavior and cannot establish provider speed or independent model decisions.

scripts/channel-blueprint-e2e.ts exercises the real channel service with simulated outputs. Set the four test environment variables above to include the board checks. scripts/channel-agensh-live-e2e.mjs uses the named development instance 16431. An initial send requires --send. A read of an existing run does not send another message. --resume resumes the two existing failed inputs once. The live report keeps the original channel and task IDs. Confirm the returned codes against the two replies before accepting the result.

## Peer review and events

The Windows adapter uses the upstream peer_review, backlog_sync, ci_gate and deadline skills. channel_board_status shows active issue claims and recent patch status. channel_board_review accepts a decision from a different agent on a specific patch receipt. The latest decision from each reviewer applies. channel_board_check records a reported test outcome, separate from approval. The optional -RunSeconds setting enables deadline notices on channel activity.

The overlap check uses adaptive_n_agent.py from the same Agensh revision. The board first checks labels and exact duplicates locally. For distinct descriptions, it gives the current agent's model the new claim and up to 200 prior peer claims from this request. The judge runs outside the SQLite transaction. The board rechecks ownership and the cited receipt before it refuses a large or complete overlap. The agent can then choose different work. A missing verdict, a marginal overlap or an invalid reference cannot reject a claim. A delivered input is available to its dependent task without a second review.

For Git integration, use channel_board_patch with the zero-based index of a shared channel repository, a full local commit ID, a label and evidence. A plain PATCH_SUMMARY cannot trigger a merge. Reviews and checks must cite the receipt and commit. After peer approval, with no outstanding change request and a reported successful check, the host runs git merge-tree and git diff --check. The test report comes from the agent. The host does not execute commands from the report. A later FAIL or replacement from the author cancels the proposal. A conflict, checkout or changed base stops integration. Submit a new proposal for the updated base.

Only the dedicated local codex/openbot branch for this channel and repository can advance. Its first base is HEAD at proposal time. Later proposals use the integration tip. An atomic reference update checks the expected old value. The adapter does not push, check out files or change the working tree. Review the resulting branch separately before publishing. The Git fixture is scripts/channel-merge-e2e.mjs.

The optional event inbox is the board file path with .events.json appended. A local publisher writes a complete JSON batch atomically. The host checks channelId and requestId against the active request, then matches repository or chatId against each entry. The events array contains Gitea notifications with source gitea and payload, or Mattermost posts with source mattermost, event and payload. Only the normalized, redacted summary reaches the board as untrusted input. Input is limited to 128 events and 1 MiB per batch. Repeated notification revisions are ignored. This adapter needs a local publisher. It does not log into a live external account or send messages to an external server.

## Capped verification

The original Agensh model_proxy, code_mode_limits and usage_meter modules run behind a temporary loopback gateway during the TeleAI trial. The test harness supplies the upstream key to the process through standard input. The gateway accepts a single model and destination and consumes a shared slot before each upstream attempt. It does not follow redirects or retry. A fresh run cannot reopen the trial ledger. The token and call reports omit prompts and response text. Run scripts/channel-teleai-audit.mjs through the named test instance to verify the saved results without any new model calls.

## Scope

The local adapter does not install the upstream Docker network, Gitea, Mattermost, identity rotation, proxy or MySQL service. The fixed event hooks run on local channel activity. The upstream container benchmark, deployment-specific repository hooks, host-wide proxy accounting and background Docker lifecycle are outside this adapter. The renderer stores graph positions and links per client. A stored board record is evidence of what an agent wrote. The evidence check does not run arbitrary commands in that note.
