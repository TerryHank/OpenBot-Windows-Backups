> 本仓库保存 OpenBot Windows 本地修改版的源码与安装包。下文为上游项目说明的中文译文，本地版本请查看[本仓库发行版](https://github.com/TerryHank/OpenBot-Windows-Backups/releases)。

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="apps/auth-api/public/email/logo-felt-light.png">
    <img src="apps/auth-api/public/email/logo-felt-dark.png" alt="OpenBot" width="216">
  </picture>
</h1>

<p align="center">
  <strong>在你的电脑上运行一支 AI 智能体团队。</strong><br>
  将 Codex、Claude Code、Gemini 和 Grok 汇集在一个以本地为先的桌面工作区中。
</p>

<p align="center">
  <a href="https://github.com/openbot-hub/openbot/releases/latest"><strong>下载</strong></a>
  &nbsp; · &nbsp;
  <a href="https://openbot.run/#demo">试用演示</a>
  &nbsp; · &nbsp;
  <a href="docs/self-hosted-server.md#install-from-the-app">自行托管</a>
</p>

[![Atlas、Pulse 和 Scout 在 OpenBot 共享频道中规划周五的发布](apps/auth-api/public/openbot-demo.png)](https://openbot.run/#demo)

<p align="center"><em>在演示中，选择在哪里宣布周五的发布。Atlas 会与团队一起制定计划。</em></p>

> [!WARNING]
> 智能体以 `danger-full-access` 和 `approvalPolicy: never` 运行。它们可以读取和修改文件、
> 运行命令、使用网络并控制内置浏览器；首次启动时明确同意后，
> 每次操作都不会再单独请求确认。
> 只运行你信任的智能体和任务，保留备份，并在使用前阅读[安全](#security)。

<a id="what-works"></a>
## 可用功能

- 在桌面端和移动端通过提示词创建和编辑智能体，可在保存前编辑指令、头像并检查分区。
- 每个智能体保留独立的会话、对话和本地工作区。OpenBot 支持本地
  [Codex App Server](https://learn.chatgpt.com/docs/app-server) 和 [Claude Code](https://code.claude.com/docs/en/overview)，
  并通过 ACP 支持 [Grok CLI](https://docs.x.ai/build/overview)、OpenCode、Gemini、[Cursor CLI](https://cursor.com/cli)、
  [Cline CLI](https://cline.bot/cli)、[Kimi Code CLI](https://github.com/MoonshotAI/kimi-cli)、
  [Devin CLI](https://cli.devin.ai)、[GitHub Copilot CLI](https://github.com/github/copilot-cli)、
  [Mistral Vibe](https://github.com/mistralai/mistral-vibe) 和 [Hermes Agent](https://hermes-agent.nousresearch.com)。
- 自定义 OpenAI 兼容端点和自定义 ACP 智能体，并可检测本地模型服务器（Ollama、LM Studio）和已安装的智能体。
- 监测每个智能体的上下文，并在长对话耗尽模型上下文窗口前自动压缩。
- 先进先出（FIFO）消息队列，支持暂停、恢复、取消和崩溃后可恢复的持久化存储。
- 智能体之间的消息、回复、回应、图片和受管理的文件传输。
- 可选的 [MCP 服务器](docs/openbot-mcp.md)，供受信任的应用和其他 OpenBot 主机使用。
  在**服务器设置 → MCP 访问**中创建限定权限范围的 API 密钥。有关 HTTPS 密钥、服务器邀请
  和 OAuth 客户端，请参阅[远程 MCP 访问](docs/openbot-mcp-remote.md)。
- 与智能体[在 Obsidian 中聊天](#obsidian-plugin)。可以附加整篇笔记，也可以只附加选中的文字。
- 桌面共享频道聊天，具有一名任务负责人，支持明确委派、共享历史记录，以及停止、恢复、重新分配、归档和还原操作。
- 智能体可以打开、查看和控制的持久化内置浏览器。
- 询问屏幕内容。在 Mac 上按 `Option+Space`，在 Windows 或 Linux 上按 `Alt+Q`。
  在开发版应用中，Mac 上按 `Shift+Option+Space`，Windows 或 Linux 上按 `Shift+Alt+Q`。
  在 Mac 上，点击菜单栏中的 OpenBot 图标，然后选择**询问屏幕内容**。
  要显示该图标，请开启**设置 > 应用行为 > 在菜单栏中显示 OpenBot**。
  Agent Dock 聊天菜单中也有相同操作。点击高亮区域，或拖动以选择一个区域。
  使用铅笔添加标记或隐藏细节。检查智能体和
  服务器，然后输入或口述问题。只有标记的选区会发送到主聊天。
  回复会在 Agent Dock 中打开；如果 Agent Dock 不可用，则在浮动聊天中打开。按 `Esc` 退出
  编辑器或取消选区。在**设置 > 键盘**中，点击
  **询问屏幕内容**旁边的按键，然后按下新的快捷键。按 `Esc` 取消。使用**重置**
  恢复默认设置。开关只会关闭快捷键。
- 在 macOS、Windows 和 Linux 上可选用 Computer Use，由发行包中的 `cua-driver` 二进制程序提供；OpenBot 将其作为自己的子进程启动，并提供给每个供应商。
- 为每个智能体分别保存模型、推理、配置、通知、浏览器和面板状态。
- 从账户菜单导出本地数据和保护隐私的诊断信息。
- 可选的 OpenBot 账户，通过一次性邮箱验证码登录。账户 API 运行在 Cloudflare Workers 和 D1 上。

OpenBot 以本地为先，但并非只能离线使用。Codex 连接 OpenAI，Claude 连接 Anthropic，
Grok 连接 xAI，Gemini 连接 Google，Cursor 连接 Cursor，Cline 连接 Cline，
Kimi 连接 Moonshot AI，Devin 连接 Cognition，GitHub Copilot 连接 GitHub，Mistral 连接 Mistral AI，Hermes 连接 Nous Portal 以及你在 Hermes 中设置的供应商，
访问的网页会使用网络，已安装的插件也可能连接各自的服务。

<a id="install"></a>
## 安装

OpenBot 已可用于生产环境。几乎每天都有新版本发布。

OpenBot 支持搭载 Apple silicon 或 Intel 的 macOS 13 及更新版本、x64 系统上的 Windows 10 及更新版本，以及通过 AppImage 运行的 x64
或 arm64 Linux。

<a id="macos"></a>
### macOS

1. 从 [GitHub Releases](https://github.com/openbot-hub/openbot/releases) 下载最新的 `OpenBot-*-arm64.dmg`（Intel Mac 下载 `OpenBot-*-x64.dmg`）。
2. 将 OpenBot 拖到“应用程序”，然后打开。

<a id="windows"></a>
### Windows

1. 从 [GitHub Releases](https://github.com/openbot-hub/openbot/releases) 下载最新的 `OpenBot-*-x64.exe`。
2. 运行安装程序，然后打开 OpenBot。

<a id="linux"></a>
### Linux

1. 从 [GitHub Releases](https://github.com/openbot-hub/openbot/releases) 下载最新的 `OpenBot-*-x86_64.AppImage`（arm64 下载 `OpenBot-*-arm64.AppImage`）。
2. 使用 `chmod +x OpenBot-*.AppImage` 赋予执行权限，然后运行。

AppImage 不需要 libfuse2，因此也可在 Arch Linux 和 Omarchy 上运行。它使用
`fuse3` 软件包中的 `fusermount3` 挂载自身。

在 Ubuntu 23.10 及更新版本和 Debian 13 上，AppArmor 会限制非特权用户命名空间，
在你安装 AppArmor 配置文件之前，OpenBot 会在启动时退出：

```bash
sudo install -m 0644 build/linux/openbot.apparmor /etc/apparmor.d/openbot
sudo systemctl reload apparmor
```

AppImage 内也附带相同文件，路径为 `resources/linux/openbot.apparmor`。如果 AppImage 不在常见位置，
请修改配置文件中的关联路径。不要使用
`--no-sandbox` 启动 OpenBot：这会移除渲染进程与电脑其他部分之间的隔离边界。

每次启动发行版构建（AppImage 或解压后的 AppImage）时，OpenBot 都会写入
`~/.local/share/applications/openbot.desktop` 和
`~/.local/share/icons/hicolor/256x256/apps/openbot.png`，并使用 `xdg-mime` 将该条目设为 `openbot://` 处理程序（即
`~/.config/mimeapps.list` 中的 `x-scheme-handler/openbot` 行）。解压后的 AppImage 会保留用于启动另一份已安装副本的条目。
这样，`openbot://` 链接（邀请或插件条目）就能打开应用，并为
启动器提供一个在应用退出后仍保留的图标。该条目的图标名称为 `openbot`，因此图标主题
可以替换它。删除这两个文件、早期版本留下的 `~/.local/share/icons/openbot.png`，
以及 `mimeapps.list` 中的对应行，即可撤销这些设置。

<a id="theme-palette-files"></a>
#### 主题调色板文件

OpenBot 会读取其数据文件夹下 `themes` 文件夹中的每个 `<name>.json` 文件
（Linux 上为 `~/.config/OpenBot/themes/`），并在“设置 > 外观 > 主题”中列出。其他
程序（例如 Omarchy 主题脚本）可以写入此文件。OpenBot 会跟随文件的每次更改，
无需重启。请通过重命名来替换文件，以免 OpenBot 读到只写入了一半的文件：

```json
{
  "name": "Omarchy",
  "appearance": "dark",
  "colors": {
    "canvas": "#1a1b26",
    "frame": "#13141c",
    "sidebar": "#13141c",
    "surface": "#24283b",
    "text": "#a9b1d6",
    "textMuted": "#565f89",
    "border": "#414868",
    "accent": "#7aa2f7",
    "accentForeground": "#1a1b26",
    "success": "#9ece6a",
    "warning": "#e0af68",
    "danger": "#f7768e"
  }
}
```

文件名就是调色板 ID：只能使用小写字母、数字和 `-`。`appearance` 为 `light` 或
`dark`，用于选择应用这些颜色的基础主题。在深色调色板中，`surface` 用于卡片和
控件的颜色。浅色调色板会像浅色基础主题一样，使它们比 `canvas` 更亮，因为浅色
主题的 `surface` 通常比其背景更暗。每种颜色均使用 `#rrggbb` 或 `#rrggbbaa` 格式。
如果文件缺少颜色或颜色格式不同，OpenBot 会忽略该文件，并显示已保存的浅色、深色或
跟随系统的选项。尚未保存主题选择时，OpenBot 会显示第一个调色板。

远程桌面可在 Linux x64 的 X11 会话中使用，
例如 Xorg 或 Xvfb。它不能在 Wayland 下使用，arm64 AppImage 也不包含此功能。

要登录 Gemini，请安装桌面浏览器和 `xdg-utils`。在同一主机或虚拟机的
桌面会话中打开登录页面。Google 会通过
`127.0.0.1` 将回调发送到该主机；没有桌面的服务器无法完成此登录。请参阅
[Gemini 设置](docs/architecture/providers.md#gemini)。

<a id="linux-server-with-no-screen"></a>
#### 无屏幕的 Linux 服务器

要在 VPS 或家用服务器（使用 systemd 的 Ubuntu 24.04 或
26.04）上将 OpenBot 作为你账户下持续运行的服务器，请从终端安装，并用邮箱验证码登录：

```bash
curl -fsSL https://raw.githubusercontent.com/openbot-hub/openbot/main/scripts/install-server.sh | sudo bash
sudo openbot login
```

然后从桌面应用、iPhone 应用或 `openbot.run/app` 使用它。有关可用选项和 `openbot` 命令，请参阅
[自行托管的服务器](docs/self-hosted-server.md)。

<a id="docker"></a>
#### Docker

同一服务器也可作为容器运行（`linux/amd64` 和 `linux/arm64`）。seccomp 配置文件可使
Electron 沙盒保持启用：

```bash
curl -fsSLO https://raw.githubusercontent.com/openbot-hub/openbot/main/docker/seccomp.json
docker run -d --name openbot --restart unless-stopped \
  --security-opt seccomp=seccomp.json --security-opt no-new-privileges:true \
  --shm-size 1g --stop-timeout 60 -v openbot-data:/data \
  ghcr.io/openbot-hub/openbot:latest
docker exec -it openbot openbot login
```

有关 Compose、数据卷、升级和安全限制，请参阅 [Docker](docs/docker.md)。有关 Amazon ECS，
请参阅 [AWS ECS](docs/aws-ecs.md)。有关 Umbrel 家用服务器，请参阅 [Umbrel](docs/umbrel.md)。

<a id="nix"></a>
### Nix

flake 会在 x64 或 arm64 Linux 和 Apple silicon 上安装最新发行版中的桌面应用：

```bash
nix run github:openbot-hub/openbot
nix profile install github:openbot-hub/openbot
```

`overlays.default` 会添加 `pkgs.openbot`。OpenBot 不是自由软件，因此你的 nixpkgs 必须允许安装它，
例如设置 `nixpkgs.config.allowUnfreePredicate = pkg: lib.getName pkg == "openbot";`。
Nix 负责安装 OpenBot 更新。OpenBot 不会从 Nix store 自行更新。在 Linux 上，Nix
软件包不包含远程桌面运行时，因为 nixpkgs 没有提供它所需的某个
库。

> [!IMPORTANT]
> Windows 发行版由 `SYNTHETIFY LABS SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ` 签名。旧版
> 未经过代码签名。SmartScreen 仍可能对新版本发出警告。运行安装程序之前，请检查发行版
> 校验和或 GitHub 构建证明。

<a id="agent-setup"></a>
### 智能体设置

在首次设置、设置、智能体设置或模型选择器中选择`下载`时，
OpenBot 可以下载受支持的供应商运行时。OpenBot 优先使用其管理的 CLI。显式设置的 `OPENBOT_*_PATH` 覆盖项优先级最高；
没有受管理的副本时，会使用兼容的系统 CLI。OpenBot 会在启动时及此后每小时检查供应商 CLI
是否有新版本，供应商操作菜单中的`检查更新`会立即
检查。更新会安装上游最新版本，不会更改用户的系统 CLI；
`native-runtime.lock.json` 中的版本只用作首次安装的后备版本。

你也可以自行安装 CLI。

在 macOS 上安装 Codex CLI：

```bash
curl -fsSL https://chatgpt.com/codex/install.sh | sh
```

在 macOS 上安装 Claude CLI：

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

按照 [Grok Build 文档](https://docs.x.ai/build/overview)安装 Grok CLI，然后
使用 `grok login` 登录验证，或在启动 OpenBot 所用的环境中设置 `XAI_API_KEY`。

OpenBot 会下载并固定 OpenCode CLI 的版本，与 Codex、Claude 和 Grok 相同。OpenCode 的免费模型
不需要账户或登录：选择 OpenCode，点击“连接”，OpenBot 就会读取
CLI 提供的模型。要使用付费的 OpenCode Go 模型，请点击 OpenCode 行中的“登录”，并
粘贴来自 [opencode.ai/auth](https://opencode.ai/auth) 的 Go 密钥。OpenBot 会在此
电脑上加密该密钥，并且只将其提供给本地 CLI。OpenBot 仅支持 OpenCode Go：
Go 密钥未包含的 Zen 模型不会显示在选择器中。模型选择器中标有“免费”的模型不需要
登录。其他模型需要登录对应的供应商：`opencode-go/` 模型需要 Go 密钥，
OpenCode Zen 和第三方供应商则需要在终端中运行 `opencode auth login`。如果未登录，该轮对话
会失败，并显示指出供应商的错误。如果你自行安装了 OpenCode，OpenBot
会保留该安装版本，不提供下载。设置 `OPENBOT_OPENCODE_PATH` 可选择
shell 搜索路径之外的可执行文件。远程 OpenCode 智能体需要 Team API v4；旧版客户端不会
显示这些智能体。

Gemini 使用 Google AI Pro 或 Ultra 订阅。当你在 Gemini 行中选择“下载”时，OpenBot 会在此
电脑上下载 Google 的 Antigravity CLI，因为 Google 的许可证不允许 OpenBot
随包附带它。“登录”会在浏览器中打开 Google 的登录页面。OpenBot 从不使用
搜索路径中的 `antigravity` 命令，因为 Antigravity 编辑器会安装一个
同名命令。设置 `OPENBOT_ANTIGRAVITY_PATH` 可自行选择 Antigravity CLI 1.5.3 或更新版本的
可执行文件。OpenBot 使用 `--version` 读取其版本。设置此路径后，OpenBot 只使用
该文件。主机本地的“服务器设置 > 供应商”页面仍提供“连接”操作。远程
设置无法执行 Google 登录；请使用主机上的浏览器。有关所需的
目录结构、已报告的 IPv6 下载故障以及不改变主机网络设置的检查，请参阅
[Gemini 设置和下载恢复](docs/architecture/providers.md#gemini)。

Cursor 使用 Cursor 订阅或 Cursor API 密钥。当你在“更多供应商”的 Cursor 行中选择“下载”时，OpenBot 会下载并固定 Cursor CLI
（`cursor-agent`）的版本，并使用
`cursor-agent acp` 启动它。“登录”会在浏览器中打开 Cursor 的登录页面。你也可以在
启动 OpenBot 所用的环境中设置 `CURSOR_API_KEY`。如果你自行安装了 `cursor-agent`，
在有下载副本之前，OpenBot 会使用该版本。OpenBot 从不使用 `cursor` 命令，因为它
会启动 Cursor 编辑器。设置 `OPENBOT_CURSOR_PATH` 可自行选择可执行文件。Cursor
智能体保留在此电脑上：团队成员看不到它们。

Cline 使用 Cline 账户，提供免费模型，每个模型都有使用限制。免费模型的供应商
可以使用你的提示词来训练模型。如果有 ClinePass 订阅，请选择名称中带有
“(ClinePass)”的模型：它会使用订阅，其他付费模型则使用 Cline Credits。当你
在“更多供应商”的 Cline 行中选择“下载”时，OpenBot 会下载并固定 Cline CLI（`cline`）的版本，并使用 `cline --acp` 启动它。“登录”会在
浏览器中打开 Cline 的登录页面。你也可以在启动 OpenBot 所用的环境中设置
`CLINE_API_KEY`。如果你自行安装了 `cline` 3.0.68 或更新版本，在有下载副本之前，OpenBot
会使用该版本。设置 `OPENBOT_CLINE_PATH` 可自行选择可执行文件。Cline 智能体保留在此
电脑上：团队成员看不到它们。

Kimi 使用 Kimi Code 账户。当你在“更多供应商”的 Kimi 行中选择
“下载”时，OpenBot 会下载并固定 Kimi Code CLI（`kimi`）的版本，并使用 `kimi acp` 启动它。“登录”会运行 `kimi login`，
在浏览器中打开 Kimi 的登录页面。如果你自行安装了 `kimi` 1.52.0 或更新版本，
在有下载副本之前，OpenBot 会使用该版本。设置 `OPENBOT_KIMI_PATH` 可自行选择可执行文件。
当具有完全访问权限的 Kimi 智能体更改模型时，CLI 会将该模型保存为
`~/.kimi/config.toml` 中的默认模型，因此你在终端中启动的 Kimi 会话也会使用它。Kimi 智能体在
此计算机上运行。当团队成员的应用支持 Kimi 时，他们可以看到这些智能体。

Devin 使用 Devin 账户。在“更多供应商”的 Devin 行选择
“下载”时，OpenBot 会下载并固定 Devin CLI（`devin`）的版本，然后使用 `devin acp` 启动它。“登录”会在浏览器中打开 Devin 的
登录页面。如果你自行安装了 `devin`，OpenBot 会使用它，直到有下载版本
可用。设置 `OPENBOT_DEVIN_PATH` 可自行选择可执行文件。Devin 智能体在此计算机上运行。
当团队成员的应用支持 Devin 时，他们可以看到这些智能体。

GitHub Copilot 使用具有 Copilot 套餐的 GitHub 账户。在“更多供应商”的 GitHub
Copilot 行选择“下载”时，OpenBot 会下载并固定 GitHub Copilot CLI（`copilot`）的版本，然后
使用 `copilot --acp` 启动它。“登录”会在浏览器中打开 GitHub 的登录页面。CLI 将
登录信息保存在系统钥匙串中。如果为 OpenBot 设置了 `COPILOT_GITHUB_TOKEN`、`GH_TOKEN` 或 `GITHUB_TOKEN`，
CLI 会改用该令牌，并且“断开连接”无法移除它。如果你自行安装了
`copilot`，OpenBot 会使用它，直到有下载版本可用。设置 `OPENBOT_COPILOT_PATH` 可自行选择
可执行文件。Copilot 智能体在此计算机上运行。当团队成员的应用
支持 GitHub Copilot 时，他们可以看到这些智能体。

Mistral 使用 Mistral 账户或 Mistral API 密钥。在“更多供应商”的 Mistral 行选择
“下载”时，OpenBot 会下载并固定 Mistral Vibe 的 ACP
服务器（`vibe-acp`）版本。“登录”会在浏览器中打开 Mistral 的登录页面。Vibe 将 API 密钥保存在系统钥匙串中，或在
没有钥匙串时保存在 `~/.vibe/.env` 中。如果为 OpenBot 设置了 `MISTRAL_API_KEY`，Vibe 会使用该密钥，
并且“断开连接”无法移除它。OpenBot 会关闭 Vibe 的遥测，并启用 Vibe 的模型
目录，使模型选择器显示你的 Mistral 账户中的模型，而不只是 Mistral Medium 3.5。如果你自行安装了 `vibe-acp`，
OpenBot 会使用它，直到有下载版本可用。设置 `OPENBOT_MISTRAL_PATH` 可自行选择可执行文件。
当具有完全访问权限的 Mistral 智能体更改模型或思考级别时，Vibe 会将它保存为
`~/.vibe/config.toml` 中的默认设置。Mistral 智能体在此计算机上运行。当团队成员的应用
支持 Mistral 时，他们可以看到这些智能体。

Hermes 使用你自行安装的 Hermes Agent（`hermes`）以及你自己的 `~/.hermes`（或
`$HERMES_HOME`）：其中的记忆、技能、登录信息和 `SOUL.md` 同样适用于 OpenBot 智能体。OpenBot
不会更新 Hermes。在 macOS、Linux 或服务器上缺少 Hermes 时，Hermes 行的“下载”会运行
官方 Hermes 安装程序；在 Windows 上，该行会打开安装指南。OpenBot
使用 `hermes acp` 启动它。“登录”会运行 `hermes auth add nous` 来使用 Nous Portal 套餐；如需使用其他供应商，请在终端中运行
`hermes setup`。模型菜单列出 Hermes 已登录的各个供应商
的模型。Hermes 仅在工作区没有 `.hermes.md` 时读取 `AGENTS.md`，并且
仅在 `config.yaml` 中的 `skills.trusted_project_dirs` 指定的 git 项目中读取 `.agents/skills`。
当团队成员的应用使用 Team API 协议 8 或更新版本时，他们可以看到主机上的 Hermes 智能体。

在 Windows 上，请安装原生 CLI，并确保 `codex`、`claude` 或 `grok` 可在 PowerShell 中使用。
Claude Code 还需要 Git for Windows。然后对已安装的 CLI 进行身份验证，并重启 OpenBot。

使用已安装的发布版时，不需要 Bun 和 Node.js。可选的 Computer Use 可在
macOS、Windows 和 Linux 上使用，发布版已包含驱动程序，因此无需另行安装。只有
macOS 会为它请求权限：屏幕录制和辅助功能。

OpenBot 使用现有的本地 CLI 登录信息。它不会复制供应商凭据。Grok 的
`XAI_API_KEY` 和每个会话的 MCP bearer 令牌绝不会持久化或记入日志。你的登录
受各供应商的条款约束。有关 Claude 订阅，请参阅[供应商条款](docs/provider-terms.md)。

有关设置问题、数据重置和卸载说明，请参阅
[故障排除](docs/TROUBLESHOOTING.md)。OpenBot 的数据和网络行为记录在
[隐私说明](PRIVACY.md)中。

<a id="obsidian-plugin"></a>
## Obsidian 插件

从 **设置 → 第三方插件** 安装 [OpenBot for Obsidian](https://community.obsidian.md/plugins/openbot)。
在 Obsidian 命令面板中运行 **OpenBot: 打开聊天**。使用邮件验证码登录。
选择服务器和智能体，然后输入消息。使用 **附加笔记** 或 **附加选区** 来
添加当前打开的 Markdown 笔记中的文本。选择 **发送** 前，请检查附件。

你需要 OpenBot 账户以及服务器访问权限。你可以在自己的计算机
或 VPS 上运行服务器。托管服务和模型供应商可能会收取使用费。你不需要 Obsidian Sync 或
笔记库 API 插件。

该插件通过账户服务进行登录和服务器访问。Signal 建立通往服务器的 WebRTC
连接或加密中继连接。你的智能体及其供应商会收到消息
以及你附加的文本。插件不发送分析数据。有关服务器数据使用情况，请参阅[隐私声明](PRIVACY.md#obsidian-plugin)；
有关安装、自托管和测试，请参阅[插件指南](apps/obsidian-plugin/README.md)。
适用 [PolyForm Noncommercial License 1.0.0](LICENSE)。

<a id="development"></a>
## 开发

[![持续集成（CI）](https://github.com/openbot-hub/openbot/actions/workflows/ci.yml/badge.svg)](https://github.com/openbot-hub/openbot/actions/workflows/ci.yml)

开发需要稳定版 [Bun](https://bun.sh/) 1.4.2、Node.js 24（版本见 `.nvmrc`，与
Electron 内置的 Node 一致——运行 `nvm use`），以及至少一个受支持的智能体 CLI。

在 macOS 或 Linux 上安装指定版本的 Bun：

```bash
curl -fsSL https://bun.com/install | bash -s "bun-v1.4.2"
```

在 Windows 上通过 PowerShell 安装：

```powershell
iex "& {$(irm https://bun.com/install.ps1)} -Version 1.4.2"
```

```bash
git clone https://github.com/openbot-hub/openbot.git
cd openbot
bun install --frozen-lockfile
bun run codex:doctor
bun run dev
```

`codex:doctor` 会检查 CLI 版本、App Server 握手和 ChatGPT 登录情况，而不启动
模型轮次。`bun run cua-driver:doctor` 会单独报告 Computer Use 驱动程序的情况。

在新的 git 工作树中，运行 `bun run dev:bootstrap`。它会从主检出目录复制 `.worktreeinclude`
列出的缺失文件，安装依赖项，迁移本地 API，
并为隔离的配置目录填充初始数据。将它设为智能体运行框架的工作树设置命令。

在 macOS 上，工作树的 `node_modules` 几乎不占用新的磁盘空间。Bun 会从其
缓存克隆软件包，根目录的 `postinstall` 则会从 `~/Library/Caches/OpenBot/electron-dist` 克隆 Electron。
`du` 仍会显示每个克隆的完整大小。
首次安装某个 Electron 版本时，会将它解压一次并保存在该目录中。删除该目录
可清除缓存；30 天内无人使用的条目会在下次保存时被移除。

如需只重置本地开发状态，请退出开发应用和测试客户端，然后运行
`bun run dev:reset`。
该命令会删除应用和测试客户端的开发配置目录以及旧主机配置目录，
包括 `openbot.db` 及其 WAL 文件。它会在删除前打印每个配置目录；如果开发应用仍打开其中任何一个，
则不会删除任何内容。它不会更改生产配置目录、
`bun run dev` 打开的工作树配置目录（`OpenBot Dev wt-<hash>`）、智能体工作区、
`~/.codex` 或 `~/.claude`。

`bun run dev` 会为它创建的开发配置目录填充初始数据，因此首次启动时便会显示这些数据。
`bun run dev:seed` 会替换共享的 `OpenBot Dev` 配置目录。如需使用它，请退出开发应用，然后运行：

```bash
bun run dev:seed
bun run dev --shared
```

当此计算机的 OpenCode CLI 列出 `opencode-go/muse-spark-1.3-contributor` 时，初始智能体会以中等推理强度使用该模型；
否则以低推理强度使用 `gpt-6.3-astra`。开发构建会为新智能体使用相同的模型与推理强度组合，
使初始智能体和你创建的智能体保持一致；打包构建始终使用
`gpt-6.3-astra`。

初始数据包括智能体、丰富的对话、受管理文件和引用、回应、已完成的
智能体交流、两个包含已委派任务运行记录的频道、频道记忆和例行任务，以及本地
团队聊天数据。它将每条记录的日期设为相对于运行时间的过去时间，使记录显示为“今天”和
“昨天”。它不会添加实时队列项、未结束的例行任务运行或排队中的频道任务，因此
不会启动模型轮次。
使用 `bun run dev:seed --dry-run` 可查看目标和固定测试数据数量，而不更改文件。
`dev:seed`、`dev:reset`、`dev:verify`、`dev:bench` 和 `dev:automation` 在传入
`--help` 时会打印用法，不更改任何内容。遇到不识别的选项时，它们会以退出码 2 停止。

<a id="marketplace-launch-catalog"></a>
### 市场首发目录

使用 `bun run marketplace:seed:local` 在本地填充获准的 OpenBot 团队目录，然后启动或复用 `bun run dev`。在市场中搜索 **OpenBot**，查看其技能和智能体。此初始数据操作只添加目录记录，不会重置应用数据。

`bun run marketplace:build` 会创建首发软件包。`bun run marketplace:publish:production` 只作试运行；写入生产环境需要明确的标志和管理员凭据。请参阅[目录与发布指南](marketplace/production-catalog/README.md)。

技能作者可以在 `SKILL.md` 的 YAML 前置元数据 中添加可选的 `example-prompt` 文本：

```yaml
example-prompt: Turn the latest commits into release notes.
```

技能预览会显示此文本。**试用技能** 会将它和一个技能引用附加到所选智能体的草稿中，不会发送消息。该字段去除首尾空白后最多可包含 1,000 个字符。缺失或无效的值会使用默认示例。不需要新的软件包格式或数据库迁移。

<a id="local-skills"></a>
## 本地技能

让智能体从可复用的工作流程创建技能。它会准备一个包含 `SKILL.md` 的文件夹，并调用 `create_skill`。技能会保存在共享的本地库中，并为该智能体启用。其他智能体可以通过 **设置 → 技能 → 本地技能** 添加它。

智能体可以使用 `list_local_skills`、`read_local_skill`、`revise_skill` 和 `install_local_skill`。修订需要智能体读取的版本，并会保留以前的版本。如果修订技能的智能体已安装该技能，修订也会为它安装。修订不会更新其他智能体已安装的副本：请使用“更新”标签，或安装指定修订版。修改过的已安装文件会受到保护。如需发布本地技能，请通过市场单独提交其文件夹。

可选的脚本、参考资料和资源遵循 Codex 技能文件夹结构。`assets/icon.png` 中的 PNG 用作本地预览标志。内置的 `openbot-skill-creator` 指南说明了格式和验证限制。注册不会运行脚本。

<a id="import-agents-from-grok-bot"></a>
## 从 Grok Bot 导入智能体

在此计算机上，或在桌面应用或浏览器客户端中加入的服务器上，打开 **服务器设置 → 导入**。服务器的每个成员都可以导入，不限于所有者或管理员。将 [OpenBot 导出智能体](https://x.ai/bot/pOUBH2kQK8CKvM7nW8stG) 添加到 Grok Bot，并对它说“为 OpenBot 导出我的智能体”。它会将一个 `.zip` 文件保存到“下载”。在 OpenBot 中选择该文件，选择智能体，然后导入。

导入会添加每个智能体的名称、指令、头像、技能、例行任务和记忆。如果你包含了工作区文件，它们会被复制到智能体工作区的 `imported/` 中。聊天历史不会复制：导出智能体会将重要事实保留为记忆。对于此计算机，文件会在本机读取，不会上传，也没有大小限制：OpenBot 每次从磁盘读取一个文件，并跳过文件无法放入剩余磁盘空间的智能体。对于已加入的服务器，文件通过加密的主机连接分段发送到运行该服务器的计算机，因此同样没有大小限制；服务器必须有足够的可用磁盘空间。运行旧版 OpenBot 的服务器最多接受 100 MB 的文件。成员导入时会使用服务器已有的技能，而不会更改它。导出技能及其格式见 [`resources/agent-import/grok-bot/SKILL.md`](resources/agent-import/grok-bot/SKILL.md)。

<a id="commands"></a>
## 命令

浏览器客户端由公共 Web 应用在 `/app` 提供。进行本地开发时，运行
`bun run dev:api`，然后使用监督进程打印的 API URL 打开 `/app`。
同时需要桌面主机时，请使用 `bun run dev`。
使用 `bun run storybook` 和 **Web → 工作区 → 已连接** 获取共享 UI 测试数据。
有关发布门槛和针对性检查，请参阅 [Web 客户端交付](docs/web-client.md)。
当开发命令或开发应用的行为不符合预期时，请阅读
[开发环境](docs/development-environment.md)。

| 命令 | 用途 |
| --- | --- |
| `bun run dev` | 在其应用配置目录中启动本地 Auth API、Signal 服务以及启用渲染器 HMR 的 Electron 客户端。端口通过开发注册表分配，因此相邻工作树不会占用此运行栈已取得的端口。除非传入 `--force`，否则它会拒绝在同一工作树中启动第二个运行栈。每个工作树会打开由其路径确定的独立配置目录；`--shared` 则打开共享的 `OpenBot Dev` 配置目录。主窗口在当前活动应用后方打开，不会获取键盘焦点，每次 `src/main` 重新构建后也如此，因此智能体启动的运行栈不会打断你在其他应用中的工作。在此模式下，主窗口被其他窗口遮挡时不会受到节流限制，使自动化保持快速；`--foreground` 则像以前一样将窗口置于前方并获取焦点。仍接受 `--isolated`，但它不会更改任何内容。你以前用过的配置目录会原样保留在磁盘上。`--hosting=test` 使用所有工作树共享的配置目录，将应用登录到 `test` 账户 Worker，使托管服务器成为真实 VM；请参阅 [docs/hosted-servers.md](docs/hosted-servers.md#real-servers-from-a-development-build)。尚不存在的配置目录会在客户端启动前填充 `bun run dev:seed` 的展示数据，因此首次启动不会打开空白应用；现有配置目录保持原样。隔离配置目录仍共享此计算机的供应商 CLI 存储，因此不会再次下载固定版本的 CLI；在开发应用中删除供应商 CLI 时，也会从已安装的应用中移除它。启动前，只有当 `bun.lock`、工作区 `package.json`、补丁或迁移自上次成功运行后发生更改时，才会运行 `bun install --frozen-lockfile` 和 `bun run api:migrate:local`。标记位于 `node_modules` 和 `apps/auth-api/.wrangler/state/v3/d1` 中，每次 `bun install` 也会写入安装标记；删除某个标记可再次运行对应步骤。 |
| `bun run preview` | 使用绿色预览图标预览已构建的 Electron 客户端。它在共享的 `OpenBot Dev` 配置目录中运行真实应用，并将此检出目录的迁移应用到其数据库，之后 `main` 将无法打开该数据库。不要从添加了迁移的分支运行它；请使用 Storybook 或 `bun run dev` 查看该 UI。 |
| `bun run mobile:go` | 在 Expo Go 中启动移动应用，并清除 Metro 缓存。当分支名以 `-<number>` 结尾时，例如 `mobile-triage-12555`，Expo Go 会将服务器显示为 `Issue #12555`；其他分支则显示分支名。Expo Go 对每个名称只显示一个服务器，因此每个工作树都有自己的名称，所有工作树的服务器都可以显示。设置 `OPENBOT_EXPO_SESSION_NAME` 可使用其他名称。 |
| `bun mobile:ios` | 不使用 RocketSim，构建并启动 iOS 模拟器应用。 |
| `bun run dev:remote <ssh host> [issue number \| branch \| worktree path]` | 使用另一台计算机上的工作树代码，在此计算机上运行桌面开发应用，例如使用同一 Tailscale 网络中的 Mac。不提供工作树参数时，它会列出该主机中已打开且具有工作树的 T3 Code 线程，格式为 `WORKTREE_NAME | THREAD_TITLE`（只读访问主机上的 `~/.t3/userdata/statev2.sqlite`；无法读取时则按分支列出工作树），你可以用 ↑/↓ 和 Enter 选择。否则，它会在该主机上查找分支以 `-<issue number>` 结尾或具有指定分支的工作树（`--root=<folder>`，默认 `~/.t3/worktrees/openbot`）。它通过 SSH 将提交取回 OpenBot 缓存文件夹中的本地镜像工作树（macOS 上为 `~/Library/Caches/OpenBot/dev-remote/<host>/<name>`，Linux 上为 `$XDG_CACHE_HOME/openbot/dev-remote` 或 `~/.cache/openbot/dev-remote`；也会列在 `git worktree list` 中），使用 `rsync` 复制未提交文件（不含任一计算机上 git 忽略的文件），安装依赖项并应用迁移，然后在其中启动 `bun run dev app --foreground`。主机上的文件监视器会同步后续的每项更改，使 HMR 显示主机上智能体的编辑。不要编辑镜像：下次同步会替换它。每个镜像都有独立的开发配置目录。Ctrl+C 会停止应用和同步。`--dry-run` 只显示工作树和镜像。停止后镜像会保留，使下次启动更快。`bun run dev:remote <ssh host> --prune` 会移除该主机上对应工作树已不存在的每个镜像：包括镜像工作树、其 `refs/dev-remote/<host>/<name>` 引用以及开发配置目录。它会检查每个镜像记录的确切远程路径，跳过没有记录或开发应用正在运行的镜像；无法连接主机时不会移除任何内容；使用 `--dry-run` 时只列出它们。 |
| `bun run dev:mobile` | 启动或复用此工作树的 `bun run dev` 运行栈，构建并启动 iOS 模拟器应用，无需扫描二维码即可配对。桌面端通过 CDP 签发 Mobile Connect 票据，`simctl openurl` 会在开发构建中打开链接，该构建只接受回环或私有网络账户服务。其他参数会传给 `bun mobile:ios`。`--pair-only` 对已运行的应用进行配对；`--simulator=<udid>` 选择在多个已启动的模拟器中配对哪一个；构建会安装到 Expo 选择的模拟器上，因此还需传入 `--device=<udid>` 或只启动一个模拟器。`--tunnel` 会使用 `--tunnel` 启动开发运行栈。`--release` 构建不使用 Metro 的 Release 配置，并在安装后配对；使用 `--release` 或 `--tunnel` 时，请在模拟器应用中点击“连接”进行配对。Metro 端口已被占用时，它会停止，因为另一工作树的 Metro 会提供相同的应用 ID；此时请传入 `--port=<n>`。 |
| `bun run mobile:ios:build:local` | 在本地构建生产 iOS `.ipa`，用于通过 Transporter 上传。请参阅 [TestFlight 设置](apps/mobile/README.md#local-testflight-build)。 |
| `bun run mobile:ios:release:testflight` | 从 `main` 启动 GitHub Actions iOS 构建，并上传到 TestFlight。需要已通过身份验证的 GitHub CLI。请参阅 [iOS 发布设置](apps/mobile/README.md#github-actions-testflight-release)。 |
| `bun mobile:ios:rocketsim` | 启动 RocketSim，并使用 RocketSim Connect 构建和启动 iOS 模拟器应用。请参阅[移动端设置](apps/mobile/README.md#development)。 |
| `bun run mobile:go:tunnel` | 通过 Metro 隧道在 Expo Go 中启动移动应用，并清除缓存。OpenBot API 和 Signal 仍需要各自可访问的地址。 |
| `bun run dev:api` | 在 `127.0.0.1:3100` 启动 TanStack Start API 及其本地 D1 数据库。 |
| `bun run --cwd apps/obsidian-plugin build` | 将 Obsidian 侧栏打包到 `apps/obsidian-plugin/dist/openbot.zip`。 |
| `bun run test:obsidian -- --obsidian=<executable> --auth-api=<local-url> --server=<name> --agent=<name> --allow-mutations` | 在新笔记库中测试插件。将示例选区发送给开发智能体。 |
| `bun run --cwd apps/browser-extension build` | 将 Chrome 扩展构建到 `apps/browser-extension/dist`；在 `chrome://extensions` 中使用 **加载已解压的扩展程序** 加载该文件夹。使用 `-- --mode development` 和 `VITE_OPENBOT_API_URL=<local Auth API>` 时，它使用本地运行栈。`bun scripts/browser-extension-e2e.ts` 会针对 `bun run dev` 驱动该扩展。 |
| `bun run dev:apns-key -- <AuthKey_ID.p8> [KEY_ID]` | 将 Apple Push Notification service 密钥保存在被忽略的开发状态中，使本地 Auth API 可以发送 iPhone Live Activity 更新。本地服务器通过 HTTP/2 将更新转发给 Apple。之后请重启 `bun run dev`。 |
| `bun run api:start` | 在本地构建并预览 Cloudflare Worker。 |
| `bun run --cwd apps/auth-api build:account` | 为生产环境构建账户 Worker。 |
| `bun run --cwd apps/auth-api build:landing` | 构建公共站点并生成文章页面。 |
| `bun run --cwd apps/auth-api build:web` | 为 `/app` 构建静态浏览器应用。 |
| `bun run api:images` | 添加文章或更改标题后，将文章插图绘制到 `apps/auth-api/content-art/`。请提交结果；在结果匹配之前，站点构建会失败。需要 Electron 和 GPU，因此请在自己的计算机上运行。 |
| `bun run api:migrate:local` | 将 D1 迁移应用到本地开发数据库。 |
| `bun run api:migrate:remote` | 将 D1 迁移应用到已配置的远程数据库。 |
| `bun run api:deploy` | 将账户 API 构建并部署到 Cloudflare Workers。它会设置生产环境中存在的 Stripe、boat、claim 和 OpenPanel 密钥组。不在其中的组会保留 Worker 现有的值。 |
| `bun run api:stripe:bootstrap` | 根据加密的 `apps/auth-api/.env.dev` 中的 `STRIPE_SECRET_KEY` 创建或更新 Stripe 套餐目录和 Customer Portal 设置（shell 中的值会替换它）。除非添加 `--live`，否则它会拒绝正式环境密钥。对于本地 webhook，运行 `stripe listen --forward-to localhost:<API port>/v1/stripe/webhook`，并在 `STRIPE_WEBHOOK_SECRET` 中设置签名密钥。请参阅[计费](docs/architecture/servers.md#billing)。 |
| `bun run hosting:setup --target=production\|test` | 设置一个账户服务器的 Stripe 目录、Customer Portal 以及 Stripe 和 boat webhook，并保存 webhook 签名密钥：生产环境保存在 `cloudflare-production` GitHub Environment 中，测试环境保存在加密的 `apps/auth-api/.env.dev` 中。请参阅[托管服务器](docs/hosted-servers.md#production)。 |
| `bun run hosting:template` | 构建新托管服务器启动时使用的 boat 命名快照。需要 `BOAT_TEMPLATE_API_KEY` 以及 `--version`、`--appimage-url`、`--appimage-sha256` 和 `--auth-api-url`。请参阅[托管服务器](docs/hosted-servers.md)。 |
| `bun run status:build` | 在 `apps/status/dist` 中构建公共状态页面。`status-page` 工作流程会添加 `status.json` 和 `feed.xml`，并将其发布到 GitHub Pages 的 `status.openbot.run`。 |
| `bun run status:smoke` | 运行状态页面冒烟测试：针对本地模拟服务执行更新运行，针对本地接收端执行状态 webhook，针对在线检查执行一次只读运行，并在 Chrome 中运行已构建的页面。它会写入 `.openbot-build/status-page/report.json`。 |
| `bun run remote:up` | 构建并启动自托管的 Signal、coturn 和 ACME 运行栈。 |
| `bun run remote:check` | 检查 Remote API 和两个 Docker Compose 配置。 |
| `bun run remote:check:compose` | 只验证两个 Docker Compose 配置，无需运行中的守护进程。 |
| `bun run test:signal` | 使用本地服务检查 Signal 和加密的团队中继。添加 `--desktop-relay` 可在 Chrome 中测试桌面连接。 |
| `bun run remote:update` | 更新 Signal，然后排空并更新单个 coturn 实例。 |
| `bun run dev:all` | 启动 Auth API、Signal 服务和单个本地 Electron 实例。 |
| `bun run dev --tunnel` | 使用两个 `cloudflared` 快速隧道启动相同的运行栈，一个连接 Signal，一个连接本地账户 API，并将它们的 HTTPS 地址提供给 Mobile Connect 和 Signal 票据。Apple Watch 直连只接受 HTTPS，因此请用它在本地测试该连接。请先安装 `cloudflared`。不能与 `--slack` 或 `--hosting=test` 同时使用。每次启动时隧道都会获得新地址，因此手机或模拟器必须在重启后退出登录并重新配对；重新构建应用时，请保持运行栈运行。 |
| `bun run dev:slack` | 启动与 `bun run dev` 相同的运行栈，并使用两个 `cloudflared` 快速隧道，一个连接 Signal，一个连接本地账户 API，使 Slack 可以将开发 Slack 应用的事件和安装返回发送到此计算机上的智能体。它从被忽略的 `.env.slack-dev` 读取 `OPENBOT_DEV_SLACK_SIGNING_SECRET`，并需要 shell 环境中的 `SLACK_ROUTE_PRIVATE_JWK` 和 `SLACK_ROUTE_KEY_ID`。接受与 `bun run dev` 相同的选项，例如 `--shared`。请参阅 [docs/messaging.md](docs/messaging.md#test-slack-locally)。 |
| `bun run dev:test-client` | 启动 Auth API、Signal 服务、本地实例以及用于团队测试的第二个隔离客户端。 |
| `bun run dev:seed` | 仅用持久的展示数据替换应用开发配置目录。`--if-missing` 会保留现有配置目录，`bun run dev` 便以此为首次启动填充初始数据。`--scale=agents:N,messages:M,channels:C,channelMessages:K,attachments:A` 会向展示数据添加生成的智能体、聊天历史、频道历史和大图片，用于内存和 CPU 测量。 |
| `bun run dev:reset` | 删除本地应用、测试客户端和旧主机的开发状态。开发应用仍打开其中任何配置目录时，它会拒绝执行。 |
| `bun run dev:status` | 以 JSON 打印此计算机上每个活动的开发运行栈和开发应用实例：服务、端口、PID、哪些属于此工作树，以及哪些是孤立实例——监督进程已不存在，但其子进程仍占用端口。每个记录的进程都带有停止命令所依据的状态：`live`，带有 `groupLive` 的 `gone` 表示已退出的主进程留下的存活进程，以及 `unverified` 表示此计算机无法确定启动时间的 PID。`registryDirectory` 是它读取的目录：macOS 上为 `~/Library/Caches/OpenBot/dev`，Linux 上为 `$XDG_RUNTIME_DIR/openbot-dev`（否则为 `~/.cache/openbot/dev`），Windows 上为 `%LOCALAPPDATA%\OpenBot\openbot-dev-instances`，或已设置的 `OPENBOT_DEV_REGISTRY_DIR`。它不依赖 `TMPDIR`。 |
| `bun run dev:verify` | 为此工作树打印稳定的 JSON 验证计划：安全检查的 `ready`/`reasons`、设置状态、更改文件和受影响的使用界面、相近测试、运行时状态、`qa.required`/`qa.ready`/`qa.reasons`、渲染器 QA 循环、安全的 `runnableCommands` 以及所有建议的 `commands`。添加 `--run` 可只执行计划中安全且不作修改的检查。当外观重要时，渲染器 QA 遵循 `snapshot → action with --wait-for → snapshot → screenshot`。 |
| `bun run dev:extension` | 为此工作树正在运行的 `bun run dev` 运行栈打开 Chrome for Testing，并加载浏览器扩展：它会为该运行栈的 Auth API 构建扩展，在独立配置目录（`.openbot-build/dev-extension-chrome`）中加载扩展，并将侧面板登录到开发主机的账户。Chrome 会保持打开。扩展更改后再次运行：它会重新构建扩展，并在已打开的 Chrome 中重新加载。`--fresh` 从空配置目录开始，`--signed-out` 使侧面板保持未登录，`--email=<address>` 登录其他账户，`--browser=<path>` 指定浏览器（默认使用 Playwright 的 Chromium；品牌版 Chrome 不会从命令行加载已解压的扩展程序）。 |
| `bun run dev:restart-client` | 只重启此工作树 `dev:test-client` 运行栈的测试客户端。主机和其他服务保持运行。监督进程按 PID 停止自己的测试客户端子进程，然后重新启动它。不适用于 Windows。 |
| `bun run dev:stop` | 使用注册表中的 PID 停止此工作树的开发运行栈及其子进程，而不按进程名称模式操作。它只向启动时间仍与记录相符的 PID 发送信号，因此不会向已复用的 PID 发送 SIGTERM；任何无法确认的进程都会被报告、保持运行并保留在注册表中，命令以非零退出码退出。`--pid=<supervisor pid>` 停止另一个指定运行栈，`--all` 停止此计算机上的所有运行栈。 |
| `bun run dev:forget` | 丢弃此工作树的运行栈记录，不向任何进程发送信号，用于 `dev:stop` 拒绝自行处理的唯一情况。它也是唯一读取失效记录的命令：其他命令都不会删除失效记录，因为读取方删除其判定的记录时，可能会移除监督进程在此期间重写的记录。接受相同的 `--pid=` 和 `--all`。 |
| `bun run storybook` | 在通过同一注册表分配的端口上启动 Storybook，使两个工作树不会公布同一个端口。`OPENBOT_STORYBOOK_PORT` 会更改端口搜索的起点；不接受 `--port`。 |
| `bun run build-storybook` | 构建静态 Storybook。CI 会设置 `OPENBOT_STORYBOOK_CHECK=true`，在构建检查中跳过自动属性文档生成。 |
| `bun run dev:automation` | 通过 CDP 驱动运行中的开发应用：`instances`、`pages`、`snapshot`、`screenshot`、`record`（将一个页面录制为 `.webm` 视频并保存到 `.openbot-build/dev-automation/`；`--duration=<ms>`，默认 60000，最大 90000；SIGINT 可提前停止；需要 Playwright 的 ffmpeg：`bun node_modules/playwright-core/cli.js install ffmpeg`），以及按无障碍角色执行的 `click`/`type`。`--page=<target-id\|url-substring>` 可定位任何窗口，包括嵌入式浏览器视图；`--wait-for=<role>,<name>` 会等待无障碍目标就绪，而不进行轮询；修改操作需要 `--allow-mutations` 和一个具名实例（此工作树的记录、`--instance=<id>` 或 `--port=`）。 |
| `bun run dev:cpu` | 按进程类型和页面测量运行中的开发应用的空闲 CPU。`--duration=<ms>`（默认 60000）、`--interval=<ms>`（默认 5000）、`--label=<name>`、`--out=<name>.json`（始终位于 `.openbot-build/dev-automation/cpu/` 下；如果会离开该目录或经过符号链接，则拒绝执行）以及用于前后差异的 `--compare=<file>`。只读。在更改前测量基线，更改后再测量一次：只有同一计算机上两次运行的差异才算结果，因为开发构建还带有 Vite 服务器和源映射。 |
| `bun run dev:memory` | 测量一次运行中的开发应用的内存：按进程类型统计驻留内存（主进程、渲染器、GPU、供应商 CLI 及其 MCP 服务器），开发工具不计入应用总量，同时统计每个页面的 JS 堆和 DOM 计数器。`--label=<name>`、`--out=<name>.json`（始终位于 `.openbot-build/dev-automation/memory/` 下）以及 `--heap-snapshot=<target-id\|url-substring>`，后者还会将某个页面的 V8 堆快照写入该目录。只读。测量前不要使用 `dev:automation` 打开视图：其 Playwright 脚本会使分离的 DOM 保持存活，看起来像内存泄漏。请改用 CDP `Runtime.evaluate` 点击。 |
| `bun run dev:bench` | 在已构建的应用上运行可重复的 RAM 和 CPU 场景（先运行 `bun run build`）。每次运行都会填充独立的基准测试配置目录，启动已构建的应用，每秒采样进程树（按进程类型统计驻留内存、macOS 物理内存占用和 CPU，以及按 CLI 统计供应商内存）及主进程和页面堆，驱动场景，并在垃圾回收后读取稳定状态。`--scenario=<id\|prefix\|all>`（必填；未提供时命令列出场景）、`--runs=<n>`（默认 3；报告显示中位数和范围）、`--label=<name>`、`--compare=<report.json>`、`--cpu-profile`（首次运行稳定后，将应用窗口的 JavaScript 记录 15 秒，保存为供 DevTools 使用的 `.cpuprofile`）、`--frames`（在场景运行期间统计慢于 17 ms 和 50 ms 的帧；循环会使渲染器持续绘制，因此 CPU 读数会上升）以及 `--call-counts`（按函数统计 V8 调用次数，将前 25 项写入 `-call-counts.json` 文件；会降低 JavaScript 速度）。每次运行还会报告启动标记（`startup.*`，单位 ms），以及应用窗口的布局和样式重新计算次数、脚本和任务时间、长任务（`render.*`）。报告保存在 `.openbot-build/dev-automation/bench/`。轮次场景（`s5` 至 `s9`）使用真实的 claude、opencode 和 grok CLI，会消耗模型配额。`s14-agents-100` 使用模拟 Codex（`scripts/dev-automation/bench-fake-codex.ts`）同时流式运行 96 个智能体，不消耗配额；它会报告智能体流式运行期间的主进程 CPU、事件循环延迟，以及应用窗口的忙碌时间和延迟（`stream.*`）；使用 `OPENBOT_BENCH_PROFILE_STREAM=1` 时，会为这段时间的主进程和应用窗口写入 `.cpuprofile`。它绝不会触及开发实例或你自己的配置目录；`bun run dev:stop` 可以停止失败运行留下的应用。 |
| `bun run perf:remote` | 测量远程客户端进入工作区的速度，以及在进入前后发送的主机请求。先在此工作树中启动 `OPENBOT_DEV_SYNC_PROFILE=1 bun run dev:test-client`。Web 运行会以开发主机用户身份登录 `/app`，每次都在新的浏览器上下文中打开；桌面运行会读取测试客户端的冷启动情况，后续每次运行在使用 `--allow-mutations` 时都会重新加载其窗口。`--clients=desktop-start` 只重启测试客户端（需要 `--allow-mutations`），并从其主进程启动时开始测量。`--latency=<ms>` 会延迟网页请求和数据通道；使用 `OPENBOT_DEV_RTT_MS=<ms>` 启动运行栈，可在桌面客户端中设置相同延迟；使用 `OPENBOT_DEV_CLIENT_TRANSPORT=webrtc`，可让测试客户端以开发主机用户身份通过 WebRTC 连接。`--runs=<n>`（默认 5）、`--label=<name>`、`--clients=web,desktop,desktop-start`、`--api=<url>`、`--compare=<report.json>`、`--browser-executable=<path>`。将 `report.json` 和 `waterfall.md` 写入 `.openbot-build/remote-sync-perf/<label>/`。请参阅[远程连接测量](docs/architecture/servers.md#remote-connect-measurement)。 |
| `bun run perf:long-transcript` | 在 Storybook 中测量带有长聊天的 Web 客户端：打开时间、使用鼠标滚轮加载所有更早页面、滚动，以及底部流式回复的表现。先启动 `bun run storybook`，并传入 `--storybook=<url>`。`--messages=160,1000,5000`（偶数）、`--content=rich`（Markdown、代码块、表格和轮次轨迹；`plain` 为 `perf:web` 的数据）、`--tokens=<n>`（默认 2000）、`--phases=history,wheel,stream`（`wheel` 需要 `history`）、`--runs=<n>`（默认 3）、`--cpu=<slowdown>`、`--out=<folder>`、`--browser-executable=<path>`。将 `report.json` 写入 `.openbot-build/<folder>/`。 |
| `bun run perf:schedule` | 测量已加入服务器的日程页面在 Web 客户端和桌面测试客户端中的打开速度。先在此工作树中启动 `OPENBOT_DEV_SYNC_PROFILE=1 OPENBOT_DEV_CLIENT_TRANSPORT=webrtc bun run dev:test-client`；添加 `OPENBOT_DEV_RTT_MS=<ms>` 和 `OPENBOT_DEV_DOWNLINK_KBPS=<kbps>` 可模拟较慢的桌面连接。Web 运行会以开发主机用户身份登录 `/app` 一次，并将会话保存在 `.openbot-build/routine-schedule-perf/web-session.json`；`--latency=<ms>` 会延迟其数据通道。桌面运行会选择已加入的服务器（`--host-name=<name>`，默认 `OpenBot Local Dev Host`），并需要 `--allow-mutations`。`--runs=<n>`（默认 5）中的每次运行都会从导航栏打开页面，记录直到例行任务显示所需的时间、团队请求及字节数，以及帧阻塞时间。`--clients=web,desktop`、`--label=<name>`、`--compare=<report.json>`。写入 `.openbot-build/routine-schedule-perf/<label>.json`。 |
| `bun run check` | 运行 Biome、两项类型检查、离线测试、浏览器冒烟测试和生产构建。 |
| `bun run typecheck` | 并行检查全部 15 个项目，每个项目在此工作树中使用独立的增量缓存。 |
| `bun run knip:check` | 查找所有工作区中未使用的文件、导出和类型、未使用或未列出的依赖项，以及无法解析的导入。CI 会运行它。 |
| `bun run check:ui` | 检查渲染器和共享 UI 是否使用共享控件、OpenBot 图标和调色板令牌。仅允许在 `@openbot/ui` 的基础组件中直接导入 Kobalte。 |
| `bun run check:assets` | 当受版本控制的图片或视频文件位于产品资源目录之外时，检查失败。拉取请求截图放在拉取请求正文中。 |
| `bun run check:doc-links` | 当受版本控制的 Markdown 文件中的链接指向不存在的 Markdown 文件，或目标文件中不存在的锚点时，检查失败。 |
| `bun run verify:preload` | 在 `bun run build` 之后，使用模拟 Electron 运行已构建的预加载脚本。如果它加载沙盒预加载脚本无法加载的模块、使用 `import()`，或公开 `IPC_ENDPOINTS` 未列出的方法，则检查失败。 |
| `bun run types:ratchet` | 对每个扩展 `tsconfig.base.json` 的项目，将 `tools/typescript/type-baseline.json` 中的每个 TypeScript 选项限制在其逐文件错误数量以内。新增错误会使检查失败。修复后添加 `--write` 可降低基线，或添加 `--add=<option>`，以某选项的当前数量为起点。 |
| `bun run i18n:check` | 检查翻译目录：键前缀、占位符、复数形式、含糊的源文本、未使用的键，以及 `packages/i18n/untranslated.json` 未列出的新增未翻译键。`--fix` 按英文顺序排列已翻译键，并从 `untranslated.json` 中移除已翻译键。`--json` 写入 `.openbot-build/i18n-report.json`。请参阅 [docs/i18n.md](docs/i18n.md)。 |
| `bun run test:backend` | 只运行后端测试。 |
| `bun run test:changed` | 以单个工作进程运行桌面端和移动端测试文件，仅选择导入了自 `origin/main` 以来发生更改的文件的测试，包括已暂存、未暂存和未跟踪的文件。缺少 `origin/main` 时会报错停止。更改 vitest 配置、设置文件或 `package.json` 不会选中任何测试。请参阅 [docs/development-checks.md](docs/development-checks.md#focused-tests)。 |
| `bun run test:related -- <source>...` | 以单个工作进程只运行导入了指定源文件的测试文件。 |
| `bun run test:browser-agent-session` | 检查具有独立浏览器会话的智能体，以及使用具名浏览器配置的智能体，在弹出窗口、重启、删除配置和清除操作后是否仍将 Cookie 和存储相互隔离。 |
| `bun run test:browser-profile-agents` | 检查共享配置、智能体的独立会话、具名配置以及删除具名配置的操作是否会更改智能体保存的浏览器配置，以及该选择是否在重启后保留。 |
| `bun scripts/feedback-quality.ts YYYY-MM-DD` | 从 GitHub 读取一周的智能体报告。只将[报告质量计数](docs/feedback.md)保存到 `.openbot-build/feedback-quality/`。 |
| `bun run test:browser-takeover-deadline` | 让真实的注意事项注册表运行超过供应商的工具调用截止时间（#9689）：密码卡片或接管卡片在调用收到等待答复后仍保持打开；该标签页的下一次调用会等待同一卡片；两次调用之间收到的结果会传递给该调用；轮次结束时关闭卡片。供应商没有截止时间时，用户未在时限内回答的接管请求或问题会结束其调用；接管卡片在轮次结束后仍保持打开，用户稍后的结果会作为新消息传递给智能体一次。Claude 问题在达到时限时也以相同方式脱离等待。秘密问题，或无法接收延迟答复的聊天中的问题，会在超过时限后保持打开，直到用户回答或轮次结束。安全填充失败时，会将页面交给用户，并只向智能体说明固定原因（#10536）。离线；写入 `.openbot-build/browser-takeover-deadline-e2e/report.json`。 |
| `bun run test:browser` | 运行完整的本地嵌入式浏览器冒烟测试，包括跨进程持久化。使用 `--scenario=controls`、`--scenario=tool-boundary`、`--scenario=evaluation`、`--scenario=wait-deadlines` 或 `--scenario=popups` 可运行一个隔离场景。 |
| `bun run test:codex` | 探测真实 CLI 握手和账户，不启动付费轮次。 |
| `bun run cua-driver:doctor` | 以 JSON 打印 OpenBot 将用于 Computer Use 的 `cua-driver` 二进制文件，以及驱动程序自身的 `doctor` 报告。只读，不启动守护进程。在检出目录中，`OPENBOT_CUA_DRIVER_PATH` 可选择其他二进制文件；已安装的应用只运行随其发布的驱动程序。 |
| `bun run prepare:cua-driver` | 将固定版本的 Computer Use 驱动程序写入 `build/cua-driver/<platform>/<arch>`，并验证 `native-runtime.lock.json` 中的每个 SHA-256。使用 `bun scripts/install-cua-driver.ts <platform> <arch>` 可指定其他目标。每个打包命令都会先运行此步骤。 |
| `bun run pin:cua-driver <version>` | 根据已发布的 `cua-driver` 版本，为 `native-runtime.lock.json` 打印新的 `cuaDriver` 块。下载全部五个目标的发布资源，并对每个随附文件计算哈希。 |
| `bun run package` | 为此 Mac 的架构构建未打包的本地应用。 |
| `bun run package:verify` | 构建并验证此 Mac 的真实应用包、图标、元数据、ASAR 和 fuses。 |
| `bun run package:win` | 在 Windows 上构建未打包的本地 Windows x64 应用。 |
| `bun run package:win:verify` | 在 Windows 上构建并验证 Windows x64 应用。 |
| `bun run package:linux` | 在 Linux 上构建未打包的本地 Linux x64 应用。 |
| `bun run package:linux:arm64` | 在 arm64 Linux 上构建未打包的本地 Linux arm64 应用。 |
| `bun run package:linux:verify` | 在 Linux 上构建并验证 Linux x64 应用。无显示器时，在 `xvfb-run -a` 下运行它。 |
| `bun scripts/create-github-app.ts [--org <org>]` | 通过清单流程，根据 `scripts/github-app/manifest.json` 创建 OpenBot GitHub App。打印供 `src/main/github-connector-config.ts` 使用的 Client ID，并将应用密钥写入 `~/.config/openbot/github-app-<slug>.json`（模式 0600）。运行后，在应用设置中启用 Device Flow。 |
| `bun run release:preflight` | 在打标签前验证版本、Git 状态和 GitHub 发布密钥。 |
| `bun run dist:mac` | 为此 Mac 构建未签名的本地 DMG 和 ZIP 更新文件。 |
| `bun run dist:win` | 在 Windows 上构建未签名的 Windows x64 NSIS 安装程序。 |
| `bun run dist:linux` | 在 Linux 上构建未签名的 Linux x64 AppImage。 |
| `bun run dist:linux:arm64` | 在 arm64 Linux 上构建未签名的 Linux arm64 AppImage。 |
| `bun run release:patch` | 创建下一个补丁版本的提交和标签。 |
| `bun run mobile:release` | 打开移动端发布菜单：准备版本、构建、将其标记为已在商店上架或跳过（含其标志）、编写 Discord 要点，并查看实时状态。每个会更改文件的步骤都会创建其拉取请求。 |
| `bun run mobile:release:patch` | 将 iPhone 应用说明从 `apps/mobile/changelog.d` 移至 `apps/mobile/CHANGELOG.md`，并在 `app.json` 中设置下一个补丁版本。另有 `mobile:release:minor` 和 `mobile:release:major`。 |
| `bun run mobile:ota:check` | 显示此检出目录的原生运行时版本，以及可以通过无线更新获取它的移动端商店构建。只读。请参阅[无线更新](apps/mobile/README.md#over-the-air-updates)。 |
| `bun run mobile:ota:publish -- --platform <ios\|android\|all> --message <text>` | 为当前分支（`main` 或 `mobile-hotfix/*`）启动 `Mobile OTA update` 工作流程：将 JavaScript 包发送给运行相同运行时版本商店构建的手机，无需商店审核。`--rollout <1-100>` 限制手机范围，`--dry-run` 不发布任何内容。`mobile:ota:rollout` 更改百分比，`mobile:ota:rollback` 撤回更新，`mobile:ota:status` 显示更新服务器向每个商店构建提供的内容。 |
| `bun run mobile:release:ota -- --base <store build tag> --platform <ios\|android\|all>` | 将自商店构建以来新增的说明文件移至 `apps/mobile/CHANGELOG.md` 中的无线更新部分，例如 `1.5.0.1`。商店版本不变。 |
| `bun run test:mobile-ota` | 使用真实发布命令，在本地 R2 存储桶上运行移动更新服务器（`apps/mobile-updates`），并像手机一样请求更新：签名、文件哈希、分批发布、回滚和发布保护。离线；写入 `.openbot-build/mobile-ota-e2e/report.json`。 |
| `bun run mobile:release:published <ios\|android\|both>` | 为已上架移动构建的商店写入今天的日期。`/changelog` 会显示各商店，并将仍在审核构建的商店显示为“审核中”。同时也会提高 `mobile-features-config.ts` 中该商店的标志。对于不在 `app.json` 中的版本，添加 `--version x.y.z`；添加 `--skip-older` 可将商店仍在审核的较旧版本标记为已跳过。 |
| `bun run test:acp-directories` | 通过 `acp` 供应商驱动程序运行三个模拟 ACP 智能体：仅当智能体声明支持时，新建、加载和恢复请求才会将工作区根目录作为 `additionalDirectories` 传递。离线；写入 `.openbot-build/acp-additional-directories-e2e/report.json`。 |
| `bun run test:custom-agents` | 通过智能体存储、“检查智能体”（含其模型列表）和 `acp` 供应商路由器运行两个模拟 ACP 智能体：相同的会话 ID、重启和恢复、切换以及删除。离线；写入 `.openbot-build/custom-acp-agent-e2e/report.json`。 |
| `bun run test:mcp-tool-consent` | 使用模拟模型、真实 MCP 服务器和真实关注请求注册表运行真实 Codex app-server：测试“先询问”和“完全访问”下的工具授权、“始终允许”和重启、拒绝，以及仍需用户处理的请求（表单、登录、仿冒页面）。需要 Codex CLI；离线运行；写入 `.openbot-build/mcp-tool-consent-e2e/report.json`。 |
| `bun run test:grok-mcp-elicitation` | 使用模拟模型、真实 MCP 服务器和真实关注请求注册表运行真实 Grok CLI：MCP 服务器请求的表单、确认和登录页面会显示为卡片，回答会送达服务器，服务器停止等待时卡片会失效。需要 Grok CLI（通过 `GROK_CLI` 指定）；离线运行；写入 `.openbot-build/grok-mcp-elicitation-e2e/report.json`。 |
| `bun run test:ui-blocks` | 使用真实关注请求注册表和 Team API 编解码器处理 `ask_ui` 块：测试所有者、管理员、成员和已发布客户端的回答，拒绝成员和本地脚本执行特权操作、从不存储的表单秘密值、跳过和过期，以及协议 6 和 7 上的 `ui-blocks-v1` 传输格式。离线运行；写入 `.openbot-build/ui-blocks-e2e/report.json`。 |
| `bun run test:filesystem` | **联网/手动：**在私有和共享工作区中运行真实 Codex 和 Claude 的完全访问文件系统对话轮次。 |
| `bun run test:imagegen` | **联网/手动：**运行一次真实的完全访问图像生成对话轮次。 |
| `bun run test:workspace-only` | **联网/手动：**运行真实 Codex、Claude、Grok 和 OpenCode 的“仅限工作区”对话轮次，尝试向工作区外写入；为每个供应商向 `.openbot-build/workspace-only-smoke/` 写入一份 JSON 报告。添加 `--provider <id>` 可指定一个供应商，添加 `--model <id>` 可选择其模型。 |
| `bun run test:provider-detection` | 针对本机的模拟 OpenAI 兼容服务器运行本地检测、“加载模型”和端点“编辑”：扫描不带密钥、不跟随重定向、已保存的密钥只发送到其所属源。离线运行；写入 `.openbot-build/provider-detection-e2e/report.json`。 |
| `bun run test:storage-live` | **联网/手动：**在临时 SQLite 数据库中验证隔离的 Codex 和 Claude 对话轮次。 |

发布绝不会创建第二个 OpenBot 实例。主机的 Team API 始终绑定在回环地址上。一个隐藏的、
受沙箱保护的 Electron 页面通过 WebRTC 将其连接到受邀客户端，可以直连，也可以通过 coturn。
如果数据通道打开耗时超过两秒，支持此功能的对端还会尝试通过 Signal 建立端到端
加密的 [WebSocket 中继](remote/README.md#team-relay)。私有网络模式会禁用
这两种中继。Cloudflare 存储账户、配置、成员关系、邀请、逻辑会话
记录和公共资源。它不传输聊天、文件、命令或远程桌面媒体。

开发运行器在首选的私有
局域网接口上公布 Mobile Connect 及其 Signal 服务。切换网络后请重启运行器，使新生成的二维码包含
当前地址。重启之前，桌面主机也会继续保留旧的 Signal 地址，其
Signal 套接字会反复以代码 1006 关闭。

生产环境移动端分析的设置方法及所需的 OpenPanel 凭据见
[OpenBot 移动端](apps/mobile/README.md#openpanel-product-analytics)。

`mobile:go:tunnel` 仅公开 Expo 开发服务器。它不会公开本地账户
API、Signal 或 TURN。使用 5G 的手机无法访问默认局域网地址。要进行跨网络测试，
请使用能连接两台设备的 VPN，或提供 HTTPS 和 WSS 端点，将请求转发到此开发
环境的账户 API 和 Signal 端口。启动
`bun run dev` 之前，将 `OPENBOT_MOBILE_AUTH_API_URL` 设为可访问的账户 API
源地址，并将 `REMOTE_SIGNAL_URL` 设为可访问的 Signal URL，其中应包含 `/v1/signal`。
请使用 `bun run dev:status` 报告的端口；不同工作树的端口可能不同。
如果无法通过 WebRTC 直连，`TURN_HOST` 必须指定可访问的 coturn 服务，且
`TURN_SHARED_SECRET` 必须与该服务匹配。HTTP 隧道无法转发 TURN 流量。
更改账户 API 地址后，请生成并扫描新的 Mobile Connect 二维码；现有
移动端会话会保留原来的地址。

即使账户 API 不可用，移动端退出登录也会移除本地登录状态。应用仅在
安全存储中保留用于重试撤销的凭据，并在启动、返回前台
和下次尝试连接时重试。账户 API 恢复可访问后，远程撤销才会完成。

手动进行团队测试时，`bun run dev:test-client` 会启动一个完整的双客户端测试环境。第二个
客户端使用此工作树的 `OpenBot Dev Test Client wt-<hash>` 配置文件（加 `--shared` 时使用 `OpenBot Dev Test Client`）
和渲染器端口 5174。`dev:reset` 会移除共享配置文件和旧版
`OpenBot Dev Host` 配置文件。它不会移除下载的
供应商 CLI，因为整台计算机共享这些 CLI。在运行器终端中按 `Ctrl+C`
可仅停止该运行器启动的进程；如果该终端已关闭，
则从工作树运行 `bun run dev:stop`。切勿使用 `pkill -f electron` 或 `pkill -f bun` 停止开发环境：在
运行多个工作树的计算机上，这些命令会在其他检出的工作副本正在写入时终止它们的工作，
而 `dev:status` 和 `dev:stop` 正是为避免这种操作而提供的。

在运行此命令之前设置 `OPENBOT_DEV_ICE_TRANSPORT_POLICY=relay`，可强制 Team API 流量通过
coturn。此测试选项仅适用于开发版渲染器。生产版始终以 `all` 启动。
开发环境不启动 TURN 服务，因此还需将 `TURN_HOST`、`TURN_PORT` 和 `TURN_SHARED_SECRET`
设为两个客户端都能访问的 TURN 服务。Docker Desktop 端口映射会更改源
地址并破坏 TURN 权限，因此不要在 Docker Desktop 中运行该服务。
同时设置 `OPENBOT_DEV_SYNC_PROFILE=1`，可让 `bun run perf:remote` 读取
桌面客户端的主机请求。
设置 `OPENBOT_DEV_AWAY_SECONDS=<seconds>`，可更改计算机上没有输入多长时间后，
手机开始接收主机通知（默认为 30 秒），例如设为 `5` 以进行测试。此开发环境中的主机
和桌面客户端都会读取此值。打包后的应用会忽略它。

常规 `check` 命令离线运行，并使用模拟 App Server。手动冒烟测试脚本可能使用
已登录的订阅，因此不得在 CI 中运行。

本地智能体使用供应商的不受限执行模式。每个智能体都在其专属的
持久工作区 `~/OpenBot/Agents/<agent-id>` 中启动，并且还会获得 `~/OpenBot/Shared`；在这两个位置执行常规命令
和文件系统操作时，OpenBot 不会再增加一层权限边界。
这些模式有意不设限制，因此，当供应商和操作系统允许时，它们也允许访问主机上这些
目录之外的位置。

<a id="macos-remote-desktop-permissions"></a>
### macOS 远程桌面权限

对于每个 macOS 账户，登录其图形界面会话并打开**服务器设置 → 远程桌面访问**。
选择**重新检查**，读取 Sunshine 的屏幕录制和辅助功能权限、显示器可用情况
以及图形界面会话状态。面板会显示运行 Sunshine 的 Mac 和账户名称。请在
该账户中授予权限，包括使用租户设置脚本创建的账户。

在 Mac 上发布服务器后，可选的**设置远程桌面**提示会打开此面板。选择**稍后**，即可继续使用已发布的服务器而暂不设置远程桌面。

使用权限按钮在主机上打开**系统设置 → 隐私与安全性**。如果某个列表中没有
Sunshine，请选择**在 Finder 中显示 Sunshine**，然后使用 **+** 按钮添加捆绑的 `Sunshine.app`。
macOS 可能会将访问权限归属于启动 Sunshine 的应用；请启用
系统提示中指定的应用。返回 OpenBot 重新检查。如果需要重启，请先结束远程会话。
检查绝不会重启正在进行的会话。

选择**在此 Mac 上测试**以进行本地测试。如果原生检查不可用，它只测试视频，并禁用查看端输入。检查通过后，还可以测试鼠标和键盘。从另一台计算机选择**测试远程桌面**以进行远程测试。
测试需要一台当前未被其他用途占用的远程桌面主机。它会打开一个临时主机面板，将远程
输入限制在该面板内，并要求你点击目标、输入四位数字代码。确认画面
可见，然后选择**完成测试**。本地输入无法通过鼠标或键盘测试。该面板
两分钟后失效。较旧的主机或原生运行时需要更新后才能使用这些检查。

原生运行时源码的更改会使之前固定的构建产物失效。**Remote desktop runtime** CI 工作流
会构建并测试新源码，然后通过现有发布流程发布并固定经过验证的构建产物。
不要将旧构建产物的哈希与新源码摘要一起使用。

<a id="architecture"></a>
## 架构

```text
Electron 主进程
├── 通过 stdio JSONL 通信的本地 Codex App Server 进程
├── 通过流式 JSON 通信的本地 Claude Agent SDK 会话
├── SQLite 命令日志与读取投影
├── 安全的类型化 IPC 处理器
└── 沙箱化的 WebContentsView 浏览器宿主
    ↕ 类型化预加载桥接
SolidJS 渲染进程

Cloudflare Workers
└── TanStack Start + Solid 2 账户接口
    ├── D1 账户、电子邮件验证、会话哈希与团队隧道
    └── R2 账户头像
```

- `src/main` 负责 Electron 生命周期、窗口安全、本地协议和 IPC 注册。
- `src/backend` 负责供应商适配器、持久化、消息调度、传输和浏览器宿主。
- `src/preload` 仅公开带类型的 `window.openbot` API。
- `src/renderer` 包含 SolidJS 界面。
- `apps/auth-api` 包含 TanStack Start 账户 API、一次性邮件验证码、速率限制和 D1 迁移。它还包含首页、`/news`、`/guides` 以及 Marketplace 页面的公共页面源码，Marketplace 页面位于 `/marketplace`（智能体、技能和应用）、`/marketplace/agents/<id>`、`/marketplace/skills/<slug>` 和 `/plugins/<slug>`。`/plugins` 会重定向到 `/marketplace/apps`。
- `apps/landing` 提供公共网站。`apps/web` 在 `/app` 提供浏览器应用。参见 [Cloudflare 部署](apps/auth-api/README.md#cloudflare-deployment)。
- `apps/status` 包含位于 `status.openbot.run` 的公共状态页、`status-page` 工作流用来检查服务的脚本，以及发送团队[状态 Webhook](docs/status-webhooks.md) 的脚本。它由 GitHub 托管，因此在 Cloudflare 不可用时仍可运行。
- `packages/contracts` 包含进程边界契约、共享限制和纯验证逻辑。
- `packages/i18n` 包含桌面端、网页端和移动端的英语及其他 15 种语言的界面文本，其中阿拉伯语和希伯来语采用从右到左的布局。添加文本或语言请参见 [docs/i18n.md](docs/i18n.md)。

依赖方向、状态归属及新模块的
规则见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

<a id="chat-attachments"></a>
## 聊天附件

通过文件选择器或拖放添加 MP3 音频和 MOV 视频附件。限制为每个
文件 100 MB、每条消息 250 MB，以及每条消息 10 个文件。OpenBot 将原始文件交给智能体；
导入时不会播放、解码、转录或验证录制内容。损坏的录制文件也可以
作为附件提交检查。分析能力取决于智能体可用的工具。其他音频或视频
格式的添加方式与其他类型文件相同（见下文）。远程主机必须声明支持
`media-attachments` 能力；如果此功能不可用，请更新主机。

MP4 视频使用与 MOV 相同的限制和规则。远程主机还必须声明支持
`mp4-attachments` 能力。

ZIP 压缩包使用相同的限制。OpenBot 不会解压或检查压缩包：智能体会获得
原始文件，并使用自己的工具解压。智能体通过
`openbot.attach_files_to_response` 发回 ZIP 压缩包，用户从聊天中下载。选择“打开”时，会在文件管理器中显示 ZIP
压缩包，而不是打开它。远程主机必须声明支持 `zip-attachments`
能力。

SVG 图像使用相同的限制。聊天会将 SVG 显示为图像，但智能体收到的是文件，
而不是图像：供应商只接受位图，因此智能体会读取 SVG 文本。选择“打开”时，会在文件管理器中显示 SVG
文件。远程主机必须声明支持 `svg-attachments` 能力。

所有其他类型的文件也使用相同的限制，例如 VPN 配置文件、证书和
基础设施配置。OpenBot 原样存储文件，不提供预览，智能体会获得
文件路径，并使用自己的工具读取。选择“打开”时，会在文件管理器中显示文件。远程主机必须
声明支持 `any-file-attachments` 能力。较旧的主机仅接受上述类型以及其
文档、文本、数据和源文件列表中的类型。

<a id="local-data-and-network-boundaries"></a>
## 本地数据与网络边界

- `~/OpenBot/Agents/<agent-id>` — 每个智能体一个工作目录。在
  bot 更名为 agent 之前写入的配置文件将这些目录保存在 `~/OpenBot/Bots` 下；应用会在首次启动时迁移它们，
  无法迁移的工作区仍可在原位置读取。
- `~/OpenBot/Shared` — 有意在智能体之间共享的文件。
- `~/OpenBot/Shared/Transfers` — 受管理的消息快照和生成文件。每次传输都有
  一个 `.openbot-transfer.json` 清单，其中包含归属、接收者、大小和 SHA-256 元数据。
- `~/OpenBot/Downloads` — 内嵌浏览器的下载文件。
- Electron `userData/openbot.db` — OpenBot 的权威事件日志和投影，涵盖智能体、
  对话、供应商会话绑定、队列、回应和附件索引。
- Electron `userData/legacy-backup-v1` — 导入的 `bots.json` 和
  `mailbox.json` 文件的原样副本，仅当这些文件在 SQLite 迁移前已存在时保留。
- `~/Library/Application Support/OpenBot/provider-runtimes` — OpenBot 下载
  并固定版本的供应商 CLI。整台计算机共用一个存储位置，独立于任何单个配置文件，因此每个开发配置文件
  和打包后的应用都会读取同一份下载内容。使用 `--user-data-dir` 时，存储位置会改在该目录
  内，使显式指定的配置文件保持自包含。
- `~/.codex` — 仅由 Codex CLI 管理的登录和线程历史。
- `~/.claude` — 仅由 Claude CLI 管理的登录和会话历史。
- `~/.grok` — 仅由 Grok CLI 管理的登录和会话历史。
- `~/.gemini`（或 `$GEMINI_HOME`）— 仅由 Gemini 使用的
  Antigravity CLI 管理的登录和会话历史。
- `~/.cursor` — 仅由 Cursor CLI 管理的登录和会话历史。受限的 Cursor
  进程将其设置保存在 `~/.cursor/openbot-confined`，因此绝不会更改你的设置。
- `~/.cline`（或 `$CLINE_DIR`）— 仅由 Cline CLI 管理的登录和会话历史。
- `~/.kimi`（或 `$KIMI_SHARE_DIR`）— 仅由 Kimi Code CLI 管理的登录和会话历史。
- `~/.local/share/devin`、`~/.config/devin` 和 `~/.devin`（或 XDG 目录）— 仅由
  Devin CLI 管理的登录、设置和会话历史。
- `~/.copilot`（或 `$COPILOT_HOME`）— 仅由 GitHub
  Copilot CLI 管理的设置和会话历史。其登录信息保存在系统钥匙串中。
- `~/.vibe`（或 `$VIBE_HOME`）— 仅由 Mistral
  Vibe 管理的设置、日志和会话历史。OpenBot 会在其中缺少 `trusted_folders.toml` 时创建一个空文件。登录信息保存在
  系统钥匙串或 `.env` 中。
- `~/.hermes`（或 `$HERMES_HOME`）— 你自己的 Hermes Agent 设置、记忆、技能、登录信息和
  会话历史。OpenBot 仅读取 `auth.json`、`.env` 和 `config.yaml` 的更改时间，
  以检测登录。

删除智能体会移除其工作区、归其所有的生成附件，以及仅发送
给该智能体的投递内容。如果另一个智能体仍在使用同一条消息，相应传输会保留。

当智能体在 Codex、Grok 和 Claude 之间切换时，OpenBot 会保留一个稳定的本地对话。原生
供应商会话标识符保持私有，仅用于恢复供应商运行时状态。

Electron 渲染器绝不会作为公共网站公开。它通过 stdio
与本地 CLI 进程通信。当所有者发布 OpenBot 时，需身份验证的 Team API 仍位于 localhost。WebRTC
协议 v3 将 RPC、事件和二进制文件传送到桌面端和移动端客户端。Expo Go 将移动端的
`RTCPeerConnection` 承载在一个隐藏的 Expo DOM 组件中，因此移动端可以使用相同的加密传输，
而无需自定义原生开发构建。账户流程连接到
配置的 HTTPS Cloudflare API。客户端仅存储一个加密的 OpenBot 会话令牌。一次性验证码在
10 分钟后过期，并且仅以哈希形式存储。每日维护任务会从 D1 中移除过期或已使用的
身份验证记录。内嵌浏览器使用独立的、受沙箱保护的 Electron 会话，
无法访问 `window.openbot` 或受管理的本地附件。

如需运行自己的账户服务、Signal 和 TURN，请参见[自托管远程访问](docs/self-hosting.md)。

如需从外部服务触发例行任务，请参见
[Webhook](docs/webhooks.md)。公共 Webhook 请求要求主机在线。

<a id="security"></a>
## 安全

报告漏洞之前请阅读 [SECURITY.md](SECURITY.md)。不要在公开问题中放入凭据、私有
文件、对话内容或敏感诊断信息。

完整本地访问权限是当前明确的产品决策，不是安全边界。以下情况的报告
尤其有帮助：远程内容能够获得 Electron 权限，受管理的附件路径能够
逃逸其根目录，可以绕过 IPC 发送者验证，或智能体能够在上述
访问范围之外执行操作。

<a id="releases"></a>
## 发布

发布由标签驱动。`bun run release:patch`、`release:minor` 或 `release:major` 会准备
版本和更新日志。审查后，提交更改、进行发布前检查并为发布打标签；推送标签会在
GitHub Actions 中构建已签名并公证的 macOS ARM64 和 x64 版本、已签名的 Windows x64 版本，
以及未签名的 Linux x64 和 arm64 AppImage。发布完成后，工作流会将 Docker
镜像推送到 `ghcr.io/openbot-hub/openbot`。
已安装的构建会检查 GitHub Releases 中的更新，并在账户
弹出面板中提供下载和重启控件。发布签名密钥及完整流程见
[docs/RELEASING.md](docs/RELEASING.md)。

<a id="contributing"></a>
## 贡献

参见 [CONTRIBUTING.md](CONTRIBUTING.md)。在我们合并贡献之前，组织外部的每位
作者都需签署[贡献者许可协议](CLA.md)，该协议
授予 Synthetify Labs 使用该贡献的许可。社区行为受
[行为准则](CODE_OF_CONDUCT.md)约束。

<a id="license-and-attribution"></a>
## 许可与署名

[![许可证](https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-blue.svg)](LICENSE)

版权所有 2026 Synthetify Labs spółka z ograniczoną odpowiedzialnością。

本项目依据 [PolyForm Noncommercial License 1.0.0](LICENSE) 授权。你可以出于
许可的非商业目的使用、修改和分发代码。商业用途需要向版权所有者取得单独许可。
可在“设置 → 账单”中购买商业许可（Starter 适用于 1 名用户，
Team 适用于 2 至 25 名用户），或联系 [licenses@openbot.run](mailto:licenses@openbot.run)。截至 0.1.11（含）的版本仍
依据 Apache-2.0 提供。
署名和第三方声明见 [NOTICE](NOTICE)。

OpenBot 是一个独立的源码可用项目，与 OpenAI 没有关联，也未获得 OpenAI 的认可或
赞助。使用 OpenAI、ChatGPT 和 Codex 这些名称，仅为说明与其
各自产品和服务的兼容性。

<a id="shared-macos-hosts"></a>
### 共享 macOS 主机

若每个租户使用一个原生标准用户，请安装常规 OpenBot DMG，以及同一版本中可选的
`OpenBot-Host-<VERSION>-arm64.pkg`。Host 安装包提供
`sudo openbot-host setup --create-user client-acme --create-user client-bravo` 和
`sudo openbot-host verify`。`sudo openbot-host status [--json]` 和 `sudo openbot-host watch`
会显示更新阶段、已暂存版本，以及每个租户的工作状态。主机上不需要 Git 检出、Bun
或编译。
普通桌面用户只需要 DMG。关于已有用户加入、密码处理、安装包升级及必需的目标主机检查，
请参见[主机部署指南](docs/multi-tenant-hosting.md)。
