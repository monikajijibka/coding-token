# @local/dsh-coding-token — 验证记录

## MVP（2026-12-16 早先）

- 单元测试：`node --test --test-isolation=none test/` 通过（当时 23/23；加入 focus 测试后 28/28）。
- 隔离虚拟 DSH 实测：coding 预设可选且激活；真实会话中 `codingTokens` 投影得到 usageCalls=1、inputTokens=14256、outputTokens=5、totalTokens=14261；失败会话统计到 toolErrors=1；`/tokens` 经 commands/execute 返回成功并含 by tool 行；UI 截图确认会话面板有 Token 用量区块。
- 真实 profile 安装：plugin_manager install_bundle 返回 applied；rows `include:coding-token`、`include:preset-coding` active；预设菜单出现 Coding。
- 未验证/限制：子 agent token 未计入；缓存命中率依赖适配器上报 cache 桶；CDP 自动点击未验证。

## Coding 预设 token 优化（v2）

- 依据 875ace6b：systemTokens 44,731（tools:sdk 140,955 字符≈35.2k；其中 65 个宿主工具 93,177 字符）、助手消息 160.6k 占 surface 59%、单步输出峰值 23,226 token。
- 代码：focus.js（tools.restrict deny 65 + 空 section 覆盖 7 个 + system-prompt/assemble 过滤 cua）、persona 重写（约 1.6k 字符，输出预算）、cordis.patch.yml 加 coding-focus 行。
- 隔离虚拟 DSH（干净 web profile + 探针插件）：coding session systemTokens 7,381、tools:sdk 24,626 字符；stm32_flash（deny 名单内）从 coding SDK 消失、未在名单的 focus_noise_probe 仍在；standard 会话仍看到 stm32_flash 且 cua/timeline section 仍在 → scope 隔离成立。
- 真实 desktop profile（重启前热重载后）：新 coding 冒烟会话 42868ab6：1 步、usageCalls 1、input 13,215、输出 3；systemTokens 12,437（原 44,731，−72%）、tools:sdk 28,307 字符、宿主工具消失；cua 段 16,542 字符当时仍在（per-agent 注入）。
- 重启：首次重启后 Coding 消失，原因是清理 .virtual-dsh 时 fs.rmSync 顺着 node_modules junction 误删了 workspace/coding-token 内容；从对话历史归档重放写入代码恢复源码并重新安装。
- 重启后实测（新冒烟会话 20472758，Coding）：systemTokens **8,199**（较原 44,731 −82%）、tools:sdk 28,307 字符、sections 15 段、cua 段消失、stm32/cg/timeline 工具消失，模型回复 OK；codingTokens inputTokens=9,730, outputTokens=3。`cua_run_code` 为 per-agent 工具仍在 SDK（restrict 只过滤继承工具）。
- 途中修正：重启后曾报 `cannot get property "commands" without inject`，按历史修复改为 `ctx.get('commands')`；测试 28/28。
