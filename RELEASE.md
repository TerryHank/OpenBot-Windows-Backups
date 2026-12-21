OpenBot Windows 9.0.3 私有备份版，包含已通过真实模型回执验证的总对话派活修复。MCP 消息入队和启动时使用同一套总对话授权规则。

安装包包含已编译的 OpenBot、Electron、Node、Python 看板运行环境、Pi、OpenCode、DSH，以及原生 MCP、CLI 和通用 Skill。MCP、CLI 和 Skill 作为脚本随包提供。安装时选择一个新的目录。现有的个人配置和数据库不随包分发，首次启动将创建空白配置。Git 或 Bash 相关功能需要自行安装 Git for Windows。

GitHub 提供完整的 Setup.exe。Gitee 若提供分卷，请将同一发行版的全部分卷放在同一目录，用 7-Zip 从 .001 解出 Setup.exe。请对照 SHA256SUMS.txt 验证下载文件。

源码归档由上游提交 5a03cdb 和此版本的本地源码差量组成。source-manifest.json 记录基线与逐文件哈希。

这是手动安装的 Windows 构建。安装程序未签名。未发布任何自动更新清单，也未修改上游发行版。
