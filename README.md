# @local/dsh-coding-token

一个面向 **DeepSeek Harness** 的 coding Agent 预设 + token 用量观测插件，一个 bundle 两个能力：

- **Coding 预设**（`coding`，显示名 Coding）：在 Agent 预设选择器里可选。
  - 精简自内置 PTC 预设：保留 `run_code` 批量工具调用、文件读写搜索、pwsh/bash、子 agent、待办、提问、技能、网络工具；去掉与 coding 无关的 goal/schedule/plugin-manager。
  - **Persona 工作纪律**：先定位再精读、最小 diff、改后必须跑验证、不重复读同一内容、独立调用合批（Promise.all）、大范围调研交给子 agent、回复只给结论与验证。
  - **更积极的上下文省钱设置**：tool-result-pruner 阈值从 8192/4096/1024 收紧到 4096/2048/512（只在 compaction 触发时生效，不改变正常结果）。
- **Token 用量观测**（`codingTokens` 会话投影）：
  - 从每个 `assistant/message` 的 `usage` 累加未缓存输入、输出、缓存读/写、推理 token；按工具统计调用次数与失败数（含 `run_code` 内层 PTC 子调用）；记录 compaction 裁剪次数。
  - 派生指标：prompt tokens、total tokens、cache hit rate；并根据数据给出**优化提示**（命中率低、工具失败、单次响应工具调用过多、已裁剪）。
  - **会话面板 → Token 用量** 区块（跟随宿主主题，会话无数据时自动隐藏）。
  - **`/tokens` 命令**：不消耗模型 token，直接返回文本摘要。
  - 投影纯同步、确定性、JSON 安全，可从持久化检查点 + 后缀重放重建。

## 安装

把本目录（或打包后的 .tgz）装进 DSH profile，例如通过插件管理器的「Add plugin」或：

```
dsh plugin --profile <profile> add <本目录绝对路径>
```

安装后新开一个会话，在预设选择器里选 **Coding**。

## 开发与测试

```
node --test --test-isolation=none test/
```

（本机沙箱禁止 node --test 的子进程隔离模式，所以用 `--test-isolation=none` 单进程跑。）

## 结构

| 文件 | 作用 |
|---|---|
| `cordis.patch.yml` | 插入根插件 `coding-token` 与 Agent 预设 `preset-coding`（id: coding） |
| `index.js` | Host 端：注册 `codingTokens` 投影、`/tokens` 命令 |
| `stats.js` | 纯函数折叠/派生指标/文本摘要（无依赖，可单测） |
| `client.js` | 浏览器端：会话面板 Token 用量 section，`useProjection('codingTokens')` |
| `locale/*.json` | 插件管理器展示标题/描述（en/zh） |
| `test/` | node:test 单元测试 |

## 局限

- 用量只统计 **本会话** 已记录的 `assistant/message`；子 agent 的 token 不在父会话投影内。
- 缓存命中率依赖适配器上报 `cacheReadTokens`；未上报时显示 n/a。
- 没有为 token 统计单独发模型请求，也不估算货币成本。

## 2026-12-16 优化（v2）

依据 875ace6b 的用量分析，Coding 预设做了三件事（都只在 coding 预设 scope 生效，不影响其它预设）：

1. **工具可见性收窄**（`focus.js`）：`ctx.tools.restrict({ deny })` 屏蔽 65 个宿主级工具（stm32_*、cg/stg/lingshu、timeline_*、cua、serial_*、ui_card、sessions_*、history_* 等）；预设自带 22 个 coding 工具不受影响。PTC SDK 从 140,955 字符（35.2k token）降到 28,307 字符（真实 profile 实测）。
2. **宿主大段提示置空**（`focus.js`）：在 preset scope 用空文本覆盖 `agent-team-playbook`、`timeline:planning`、`ui:deliverable-file-references`、`app:web-surface`、`context:file-reference`、`harness:source`；`computer-use:dsh-cua` 在 per-agent scope 注册（更近，覆盖不掉），改为 `system-prompt/assemble` 事件里过滤。
3. **Persona 输出预算**：单步 1–2k 输出 token、结论先行、推理从简、禁止复述旧步骤、工具参数用 diff/路径+行号、长文写文件只回摘要。

实测（真实 profile，重启前冒烟会话 42868ab6）：systemTokens 44,731 → 12,437（−72%），tools:sdk 140,955 → 28,307 字符，宿主工具从 SDK 消失，模型正常回复 OK。隔离虚拟 DSH 亦验证：standard 会话仍看到探针工具和 cua/timeline 段，coding 看不到。重启 DSH 后（冒烟会话 20472758）：cua 段过滤生效，systemTokens **8,199**（较原 −82%），inputTokens 9,730，模型正常回 OK；`cua_run_code` 属 per-agent 工具仍留在 SDK。

## 2026-12-16 再优化（v3，按两会话对比结论）

对比 80d48804（deep-ptc）与 64df67b3（coding，MiniMax-M3.1-Flash/max）后发现：Coding 单次调用更省（systemTokens 63,925→9,763、每响应 total −40.8%），但响应数 73 vs 22 使总 token 达 1.97 倍、耗时约 1.8 倍；`1-2k` 输出预算只是软约束（30/73 步 >2k、最大 12,601，90% 输出是 reasoning）；还派出了一个无果的后台子 agent。据此做 v3：

1. **硬输出上限**（`focus.js`）：新增 `agent/request` 监听，对 Coding 预设发出的每个模型请求把 `maxTokens` 钳制到 `maxOutputTokens`（`coding-focus` 配置项，默认 16,384；低于上限的原值保留、缺失则补上限）。不改 provider/model/reasoningEffort。DSH 对命中上限的响应给出合法结束 `max-tokens`，不会无限生成。参照观测：两会话单步最大 13,097 与 12,601 token，16,384 不会截断当时任何正常步骤，但把默认 128,000 的极端上限压到 1/8。
2. **Persona 范围阀门**：先答问题；一旦能得到可靠结论就停下，不再扩边。全量重编/链接、穷举扫描、生成/删除产物、长验证链等都是 opt-in——除非用户明确要求，否则先说明要做什么、为什么或直接询问；可把额外验证作为下一步选项提出；优先做一次定向检查，不重复已回答问题的命令。
3. **子 agent 纪律**（v3；v4 已按用户要求放宽为按需派发，见下节）：仅对真正广而独立的工作才派子 agent（小审查不要派）；派了要追踪到完成再给最终答复；失败/被停止时要说明未覆盖部分（或就地快速补查），不留悬空的后台子 agent。
4. **工具调用稳健性**：传齐必填参数、保证生成代码语法有效；工具报错先读错误信息修正，不盲目重试。
5. **结构化评审保留并明确**：结论先行 → 按严重度列 finding（path:line、证据、具体修法）→ 优先处理顺序 → 值得保留的优点 → 未验证项；不要长论文。
6. **打开 `interrupt_agent`**：移除 `tool-subagent-control` 的 `interrupt: false`，Coding 可以主动停掉失控/无果的子 agent。

测试：`node --test --test-isolation=none test/` 30/30 通过（新增 agent/request 上限与配置回退用例）。虚拟 DSH 实测：Coding 会话的 request/header `config.maxTokens=16384`（默认 128000）、persona 含 Scope gate、SDK 出现 `interrupt_agent` 且无 stm32_/cua 段、模型正常回 OK；干净环境 systemTokens 7,722（v2 为 7,381，因 persona 变长约 +341）。**真实 profile 的 v3 需重启 DSH 后生效**（热重载返回 restart-required/unmanaged-plugin）。

## 2026-12-16 v4：按需派发子 agent

按用户要求放宽子 agent 政策（v3 的「Subagents are opt-in / 小审查不要派」已移除）。新的 persona 段落：

- **Delegate on demand**：`subagent` / `subagent_fork` 可按需使用——独立的并行调查、大范围检索/审查、可拆分的子任务都可以派，不需要每次等用户发话；给每个子 agent 紧凑 brief 与明确交付物，主线程同时做不重叠的工作。
- **Close the loop**：每个子 agent 都要追踪（`list_agents` / `wait_agent`）到完成再给最终答复，并核验关键结果；失败/被停止时说明未覆盖部分，必要时就地快速补查；跑偏的 child 可用 `interrupt_agent` 停止。

其余 v3 改动（硬输出上限 16,384、Scope gate、工具错误处理、结构化评审、开启 interrupt_agent）保留。测试 30/30。

虚拟 DSH 实测：Coding 描述含「按需子 agent」；新 Coding 会话 persona 含 Delegate on demand / without waiting for the user to ask / Close the loop，SDK 同时有 `subagent`、`subagent_fork`、`interrupt_agent`，maxTokens 仍为 16384，模型正常回 OK；systemTokens 7,795。**真实 profile 的 v4 需重启 DSH 后生效**。

## 2026-12-16 v5：借鉴 pstack/skills（poteto/plugins）

研究了 https://github.com/poteto/plugins/tree/main/pstack/skills —— 34 个技能：`poteto-mode` 主入口（15 个 playbook + 内联原则索引）、一组 `principle-*`（Laziness、Guard the Context Window、Prove It Works、Never Block on the Human、Fix Root Causes、Sequence Work into Verifiable Units、Boundary Discipline 等）、以及 `how`/`why`/`architect`/`arena`/`interrogate`/`tdd`/`unslop`/`show-me-your-work`/`reflect` 等。

**采纳进 Coding 预设的内容**（写入 persona 的 Principles + Working method）：
- Guard the context window → 选择性阅读；大块读取、大范围检索、独立模块/独立审查都尽量并行交给子 agent（`subagent`/`subagent_fork`，不用等用户发话），主线程只留带证据的摘要；追踪子 agent 到完成，**核验其真实产物而不是自述**；失败要说清未覆盖部分或用 `interrupt_agent` 停掉。
- Prove it works → 验证真实产物（跑测试、读实际值、走真实路径），不用代理指标或「能编译」代替；明确区分已验证与推断。
- Laziness protocol → 删除优先、最小 diff、层级扁平、不做投机抽象、不给症状加 guard；不必要不改无关代码，产生的临时文件要清理。
- Fix root causes → 先复现，追到根因，检查同类模式后修在根因处。
- Sequence work into verifiable units → 多步改动拆成每步有检查的小单元，过了检查再推进。
- Never block on the human + Autonomy → 可逆工作（读、改代码、在 workspace 临时目录跑测试/构建）直接做，不请示；只对不可逆/对外动作（删用户数据、force-push、发消息）暂停确认。回答所问，能得到可靠结论就收尾；优先用能证明结论的最小检查，全量重编/链接只在确实需要或用户要求时做并说明。
- Show me your work（轻量版） → 多步任务每 4–6 次工具调用或阶段完成时给一句用户语言的进度；约 10 次工具调用仍无结果先报中期发现与剩余工作。
- 保留结构化评审（Investigation playbook）：结论先行 → 按严重度列 finding（path:line、证据、具体修法）→ 优先级/值得保留的优点 → 未验证项。
- 上调硬上限 16,384 → **32,768**（`focus.js` 默认 + `coding-focus` config）：上一轮 875884a8 用 MiniMax-M3.1-Flash/max 连续两次把 16,384 全花在 reasoning 上并被 `max-tokens` 截断（浪费 32,768 output、要两次「继续」+换模型）。32,768 是默认 128,000 的 1/4，给长推理留余量；persona 也明确被截断时从断点继续。

**没有照搬的部分及原因**：`poteto-mode` 的 `/` 路由与 15 个 playbook 原文（DSH 没有对应 slash-playbook 机制，全文放进常驻 persona 太贵）；多模型编排 `/arena` `/interrogate` `/setup-pstack` 与模型角色映射（依赖 Cursor 的模型配置，超出本 bundle）；`/why` 的 MCP/issue tracker 集成、`/automate-me` `/reflect` 的 Cursor transcript 挖掘；`/show-me-your-work` 的 TSV 决策日志文件（先用轻量内联进度，若长自主任务需要再考虑落盘）；`typescript-best-practices`（语言特定）；全部 34 个技能目录（会让 skill catalog 变大、违背省 token 目标）。

测试：`node --test --test-isolation=none test/` 30/30 通过（focus 测试更新为 pstack 原则关键词、32,768 上限与配置断言）。

虚拟 DSH 实测：Coding 描述为 pstack 风格新版；新 Coding 会话 persona 3,894 字符命中全部新原则与 32,768 说明；request header `config.maxTokens=32768`（v4 为 16384）；SDK 仍含 subagent / subagent_fork / interrupt_agent，无 cua/stm32；模型正常回 OK；systemTokens 7,923（v4 7,795，+128）。**真实 profile 的 v5 需重启 DSH 后生效**。

## 2026-12-16 v6：运行时进度提醒

v5 的 persona 已要求「每 4–6 次工具调用给一句进度」，但实测两个 Coding 会话（b45c5c0a 19 响应、6b85d7d4 39 响应）仍是全程零进度、最后才给一条完整答复（后者静默约 14 分钟）；同期 deep-ptc 会话（6b1c50e8）却有 13 条进度。deep-ptc 的做法是运行时的 `lib/context/progress.mjs`：监听 `session/event`，统计连续无可见文本的工具步，达到阈值后通过动态 runtime context 给模型一句提醒。v6 在 `focus.js` 里做了独立、同思路的轻量实现（只在 Coding 预设 scope 生效）：

- 监听 `session/event`：`turn/start`/`turn/end` 清空状态；`assistant/message` 含非空 `text` 块 → `{ silent: 0, spoke: true }`；否则只含 `tool-call` 块 → `silent = min(quietSteps, silent + 1)`（纯 reasoning 消息不计数）。
- 注册 `systemPrompt.context({ name: 'coding:progress-reminder', order: 123, text })`：当该会话 `silent >= quietSteps` 时返回一句提醒，否则返回空字符串（不进入上下文）。两种措辞：本轮还没说过话 → 提示先告诉用户在做什么/为什么；本轮已说过话 → 提示连续 N 个工具步没有可见文本，下一次工具调用前先说发现了什么/接下来做什么。均要求「用用户语言一句话、简短」并「尊重用户明确的安静请求」。
- 阈值默认 **5**；`coding-focus` 配置支持 `progressEverySteps: <正整数>` 与 `progressReminder: false`（关闭提醒，不注册监听/上下文）。
- persona 同步加了一句：运行时在 5 个静默工具步后的提醒是发送一行进度更新的信号，并尊重明确的安静要求。

测试：`node --test --test-isolation=none test/` → **34/34**（新增 4 个进度提醒用例：阈值触发、说话后的措辞与重置、turn 边界/空文本忽略、阈值可配与关闭）。

虚拟 DSH 实测：把副本阈值调成 1 后，首个仅工具调用的 assistant 消息之后，日志中自动出现一条带『You started this turn with 1 tool steps and no visible text…』的 runtime-context 用户消息（注入 1 次），模型继续执行未被打断；无工具 Coding 会话正常完成回 OK。测试中模型读取文件那步因虚拟环境已知的 windows-acl 沙箱限制失败（非提醒导致）。**真实 profile 的 v6 需重启 DSH 后生效**（v5 仍在当前进程里）。
