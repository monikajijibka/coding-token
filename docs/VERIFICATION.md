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

## v3（按两会话对比结论再优化）

- 依据：80d48804（deep-ptc，22 响应/2.93M total，12m33s）vs 64df67b3（coding，73 响应/5.76M total，22m07s）：Coding 单响应 total −40.8%、缓存命中 96.45% vs 94.86%、systemTokens 9,763 vs 63,925；但响应数 3.32×、总 token 1.97×。高输出步骤几乎全是 reasoning（B turn2 工具中间步 4k–9.5k 输出、正文 0 字），1–2k 预算仅软约束（B 30/73 步 >2k、最大 12,601；A 9/22 步 >2k）。B 还派了 driver-review 子 agent 但失败被停、token 不可考；B 有 3 次工具错误、1 次 prune。
- 改动：focus.js 新增 `agent/request` 钩子（`DEFAULT_MAX_OUTPUT_TOKENS=16384`，config.maxOutputTokens 可覆盖；低于上限保留原值；不改 provider/model/reasoningEffort）；cordis.patch.yml 新 persona（Output budget 硬上限说明、Scope gate、子 agent opt-in 与追踪纪律、工具错误处理、结构化评审）；coding-focus config `maxOutputTokens: 16384`；移除 tool-subagent-control 的 interrupt:false。
- 测试：node --test --test-isolation=none test/ → 30/30（新增 agent/request 上限、配置覆盖/非法值回退、persona 关键词与 config 断言）。
- 虚拟 DSH 验证（独立 DSH_HOME `.verify-dsh`，bundle 副本，zzz/claude-haiku-5-5）：presets 含 coding 且描述为新版；新会话 session-08392d96-eabd-42dc-8eeb-09e84331371e：persona 3089 字符含 Scope gate/16,384；SDK 24,926 字符，出现 `interrupt_agent`，无 stm32_/cua section；**request/header config.maxTokens=16384**（原来 128000，证明 agent/request 钩子生效）；模型正常回 OK；systemTokens 7,722（干净环境，比 v2 的 7,381 +341 token，因 persona 变长）。
- 真实 desktop profile：源码已落盘、测试 30/30；plugin_manager set_plugin / set_bundle 均返回 restart-required(unmanaged-plugin)，所以运行中的 DSH 仍是 v2，**重启 DSH 后 v3 生效**。

## v4：按需派发子 agent

- persona 子 agent 段改为「按需派发」：可用 subagent / subagent_fork 做独立并行调查、大范围检索/审查、可拆分子任务，无需每次等用户指示；仍要求 tight brief、追踪到完成并核验关键结果、失败/停止要说明或就地补查、跑偏可用 interrupt_agent 停止。
- 同时更新 preset 描述（含「按需子 agent」）；focus.test 更新关键词断言（Delegate on demand / without waiting for the user to ask / subagent_fork / interrupt_agent，并断言不再含「Subagents are opt-in」）；persona 3,821 字符。
- 测试 30/30。
- 虚拟 DSH 实测（独立 home + bundle 副本，zzz/claude-haiku-5-5）：预设描述含「按需子 agent」；新会话 session-82708eb9-5008-44ba-b773-380d6285909e：persona 3380 字符，含 Delegate on demand / without waiting for the user to ask / Close the loop / interrupt_agent / subagent_fork，不再含旧「Subagents are opt-in」；SDK 24,926 字符含 subagent、subagent_fork、interrupt_agent，无 stm32_/cua 段；request header config.maxTokens=16384；模型正常回 OK；systemTokens 7,795（比 v3 的 7,722 +73）。
- 生效：真实运行中的 DSH 需重启后使用 v4（plugin_manager set_plugin 返回 changed:false/application:applied，未能确认在线切换；v3 同类改动也需重启）。

## v5：借鉴 pstack/skills

- 来源：poteto/plugins 的 pstack/skills（poteto-mode + 原则 + how/reflect/tdd/unslop/show-me-your-work 等 34 个技能）。
- 采纳：Guard the context window（大块内容/独立模块交子 agent、主线留摘要、核验产物非自述）、Prove it works、Laziness protocol、Fix root causes、Verifiable units、Never block 式自主（可逆工作不请示，只有不可逆/对外需确认；最小充分验证）、轻量进度更新（每 4–6 工具调用/阶段一句话，10 次无结果先报中期发现）、结构化评审保留。
- 调参：`DEFAULT_MAX_OUTPUT_TOKENS` 与 `coding-focus.config.maxOutputTokens` 16,384 → **32,768**（应对 875884a8 中两次 16,384 全 reasoning 截断；仍为默认 128,000 的 1/4）；persona 说明被截断后从断点继续。
- 未采纳：Cursor 专属的 `/` 路由、多模型 arena/interrogate/setup-pstack、`/why` MCP、`/automate-me`/`/reflect`、TSV 决策日志、全部 34 个技能目录（体积/平台不匹配）。
- focus.test 更新：pstack 关键词（Guard the context window / Prove it works / Laziness protocol / Fix root causes / Verifiable units / progress update / Autonomy）、32,768 配置与默认值；30/30 通过。
- 虚拟 DSH 实测（独立 home + bundle 副本，zzz/claude-haiku-5-5）：预设描述为 pstack 风格新版；新会话 session-cb0fa544-601b-4d22-b335-d02b3c0a24ed：persona 3,894 字符，Guard the context window / Prove it works / Laziness protocol / Fix root causes / Verifiable units / progress update / 4-6 tool calls / Autonomy / 32,768 output tokens / delegate to subagents (subagent / subagent_fork) in parallel without waiting for the user to ask / interrupt_agent 全部命中；SDK 24,926 字符含 subagent、subagent_fork、interrupt_agent，无 stm32_/cua 段；request header config={provider:zzz,model:claude-haiku-5-5,maxTokens:32768}；模型回 OK；systemTokens 7,923（v4 为 7,795，+128）。
- 真实 profile：源码已更新、测试 30/30；Preset 子插件热重载仍受 unmanaged-plugin 限制（需重启 DSH 后使用 v5）。

## v6：运行时进度提醒

- 依据：v5 的 persona 进度要求在 A（b45c5c0a，19 响应）和 D（6b85d7d4，39 响应，仅最终1条，静默14分钟）均未被执行；deep-ptc 的 C 有 13 条进度（deep-ptc-mode 的运行时 progress.mjs：session/event 计数 silent 工具步 + 动态 context 提醒）。
- 实现（focus.js）：按会话状态 { silent, spoke }；assistant/message 有非空 text → 清零并 spoke=true；仅 tool-call → silent++; silent 封顶 quietSteps；turn 边界重置；纯 reasoning 不计数。`systemPrompt.context` 名 `coding:progress-reminder`、order 123，在 silent ≥ quietSteps 时给模型提醒（两种措辞），否则空字符串。默认 quietSteps=5；config `progressEverySteps` 可调、`progressReminder:false` 可关。persona 与描述同步更新（运行时进度提醒）。
- 测试：34/34 通过（新增 4 个 progress 用例 + manifest 配置/关键词断言）。
- 虚拟 DSH 实测（独立 home + bundle 副本，副本中 progressEverySteps 暂调为 1 以便触发；真实源码仍为 5；模型 zzz/claude-haiku-5-5）：会话 session-e8416702-5bf8-43a2-acf1-88c21f81852a 在 t1s1 仅 reasoning + run_code 工具调用（无可见文本）后，于 21:58:11 自动注入一条新的 runtime-context 用户消息（1349 字符，末尾追加『You started this turn with 1 tool steps and no visible text. Before your next tool call, tell the user in one sentence what you are doing and why, in the user's language. Honor an explicit request for silence.』），全日志 reminder 注入次数 = 1；随后模型继续第 2 步工具调用且遵守了测试消息里的保持静默要求（未被打断）。该会话读取文件用的 run_code 因虚拟环境已知的 windows-acl grantWrite 沙箱错误（Win32 5）失败，故本轮未完成文件读取（环境问题，不是提醒导致）。
- 同一虚拟 DSH 中另一无工具 Coding 会话 session-8fb873d4-f9be-4e81-bd0b-6903bf03f8c4 正常完成：outcome=idle，回复 OK。
