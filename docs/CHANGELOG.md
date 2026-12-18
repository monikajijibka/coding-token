# 开发与验证记录（CHANGELOG）

> 本文件保留 `dsh-coding-token` 自 v2 起的开发日志、版本改动与验证记录，供维护与评测参考；面向使用者的说明见 [README](../README.md)。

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

## 2026-12-17 v7：禁止以通过换正确（反暗伤护栏）

针对「agent 为了让代码跑起来而把 bug 藏起来、留下暗伤」的担忧，persona 新增三组护栏（纯文本、零代码，focus.js 运行参数未动）：

1. **No silent success（负面清单 + 例外申报）**：禁止「以通过换正确」——吞异常/空 catch、删除或放宽断言、跳过测试、桩/no-op 路径、静默降级、用 sleep/重试/调超时掩盖症状。确需保留的 catch 必须申报三要素：捕什么、为何不能上抛、失败后的行为。修的是行为，不是让报错消失。
2. **红→绿协议（并入 Prove it works）**：修 bug 必须先有一个在旧代码上失败、在新代码上通过的检查，并两者都展示；新写的测试做一次反向自检——把实现故意改错，测试必须变红，否则它什么也证明不了。
3. **三行交代（并入 Report facts）**：交付固定三行——改了什么 / 没改什么 / 已知风险与未验证项。让「隐藏」必须靠主动隐瞒才能做到，成本翻转。

其余段落做无损精简，去缩进正文 4,014 → **3,997 字符（回到 ≤4,000 预算）**，既有断言短语全部保留；preset 描述加「红绿验证反暗伤」。

测试：`node --test --test-isolation=none test/` → **34/34**（focus 的 manifest/persona 用例新增 12 条护栏断言：四类禁令 + 掩盖症状 + 申报三要素 + 红绿两条 + 三行交代；长度断言改为对去缩进正文判 ≤4,000）。

本轮为纯 persona/文档/测试改动，无运行时行为变化，未做虚拟 DSH 冒烟；护栏的实际约束效果需在真实 Coding 会话观察。**真实 profile 的 v7 需重启 DSH 后生效**。

## 2026-12-17 v7.1：评审结论前逐条回读源码（修误报）

依据 0d3248d8（Coding）对 STM32 固件的评审：它把 `motor_coast()` 误报为「未复位 `dir_state`」，而 `motor.c:108` 明确写着 `dir_state[index] = MOTOR_STATE_COAST;`（文件 12-02 后未改）。这是「精简/少读一遍」倾向下的误读。

- persona 的 Code review 条款改为：结论先行 → **verify each cited definition/line against source before reporting**（上报前对源码逐条核实引用处，不把误读当缺陷）→ 按严重度 finding → 优先级/优点/未验证项；其余段落无损精简，去缩进正文 3,997 → **3,999 字符（≤4,000）**，既有断言短语全部保留。
- focus.test 的 manifest/persona 用例新增对该条款的断言；`node --test --test-isolation=none test/` → **43/43**。
- 仍为纯文本改动，未在真实会话验证效果；真实 profile 需重启 DSH 后生效。

## 2026-12-17 v7.2：审阅协议（更少重推演、更深交付）

依据同一天三会话对比（同一张 STM32 固件截图、同一模型 deepseek-v4.1-flash/high）：
- 实际任务时长（turn/start→turn/end）：Deep PTC **14.1 min** / Coding **22.9 min** / PTC 26.6 min；最终报告 9,861 / 3,881 / 6,975 字；总 token 5.82M / 2.01M / 6.33M。
- Coding 的 22.9 分钟里模型生成占 21.5 分钟、工具仅 1.3 分钟；时间集中在 7 个重步（s18/20/21/22/24/26/27，各 156–215 秒、单步 21k–30k 输出 token、推理 65k–95k 字符），且多步反复 re-derive 全量证据（s22 开头「Let me consolidate…」）。原因：长推演由模型自身与 provider 的 reasoning effort 决定，persona 的「Reasoning terse」约束不够。
- 深度短板：报告只列 7 条 finding、缺逐文件结论与触发路径/后果结构（Deep PTC 有 19 文件逐文件表 + 6 项待实测清单）。

改动（persona 的 Code review 条款扩为审阅协议，其余不变）：
- 提速：先规划文件清单 → 分大批量并行读 → 边读边记 findings ledger（path:line / 问题 / 证据 / 置信度）→ 不再重复推演已定论的点 → 只做一次综合解析再写报告 → 每步 deliberation 从简。
- 提深：每个被请求的文件都有一行结论；每条 finding 给 path:line、触发路径、后果、具体修法、static-vs-needs-runtime-test；核对已有 review/fix 文档，已修复项不重复上报；保留结论先行、严重度排序、优点与未验证项。
- persona 去缩进正文 3,999 → **4,431 字符**；内部上限 4,000→4,500（+432 字符 ≈110 tokens/请求，预期省下至少一个重推演重步）。focus.test 新增 8 条审阅协议断言，长度断言改 ≤4500；`node --test --test-isolation=none test/` → **43/43**。
- 未改：focus.js、maxOutputTokens（32,768）、reasoningEffort（provider 侧不透明值，不猜改）、其它预设/profile。
- 验证方法：真实 profile 重启后，用同一张截图任务重跑 Coding，对比 turn 墙钟、重步数与输出 token、报告覆盖（逐文件结论条数）、以及误报数。**本轮只有文案/断言验证，真实提速与提深未实测**。

## 2026-12-17 V7.2 真实会话验证（session-e4d44096）

重启后用同一 STM32 固件审查任务重跑 Coding（v7.2 已生效，system prompt 含 findings ledger 协议）：

| 指标 | 旧 Coding (0d3248d8) | V7.2 (e4d44096) | Deep PTC (ddbcfb69) |
|---|---|---|---|
| 实际任务时长 (turn/start→end) | 22.9 min | **8.7 min** | 14.1 min |
| 模型生成 / 工具 | 21.5 / 1.3 min | 7.0 / 1.7 min | 12.9 / 0.7 min |
| 步数 | 27 | 37 | 39 |
| 输出 tokens | 173,011 | **103,536 (−40%)** | 194,300 |
| 总 token (入+缓+出) | 2.01M | 2.50M (+25%) | 5.82M |
| 工具错误 | 0 | 0 | 2/1 |
| 编号 finding | ~7 | **14 (P0/P1/P2)** | 6 优先项+逐文件表 |

- 提速 62%（2.6×），比 Deep PTC 快 38%；7 个重步各从 156–215s 降到 42–71s、单步输出 21k–30k→10k–18k，重步总时长 20.2→6.2 min。
- 深度：14 条 finding（旧版 motor_coast 误报未再现）；抽查核实 #1 PWM 预装载、#2 非锁存 fault 静默拦单轮命令（新发现，main.c:967-979 属实）、#3 HardFault 保持输出、#11 main_v1.c/目录差异、#12 双构建产物、#13 每 tick 12 次 lroundf、#14 iwdg_init 在启动打印后——均成立，未见误报。
- 保留：本轮截图字节 72,776 vs 上轮 58,914（sha256 不同），但 motor_control/Core 与 build/Core 的 main.c/motor.c SHA-256 一致，评审对象实质相同；重步生成速率 ~140→~226 token/s 含 provider 波动，不能全归 prompt；总 token +25% 因步数 27→37、缓存读增多。
- 仍不足：逐文件结论表只部分做到（有文件清点+4 条「已核对无问题」，无 19 文件逐行表）→ v7.3 补硬要求。

## 2026-12-17 v7.3：逐文件结论表硬要求 + 强合批

- persona Code review：「Every requested file gets a one-line verdict」→「**End with a file-to-verdict table covering every requested file**」（硬性输出逐文件结论表）；「read files in large parallel batches」→「**batch reads and checks into few large run_code calls**」（压步数/总 token）。
- 正文 4,431→**4,470 字符（≤4,500）**；focus.test 同步更新这两条断言，其余保留；`node --test --test-isolation=none test/` → **43/43**。
- 未改 focus.js/profile；v7.3 效果未重跑实测，需重启后再跑同一任务对比逐文件表覆盖与步数/总 token。

## 2026-12-17 v7.4 + 独立 code-review skill（准确率修复 + 机制化）

依据审查会话 seq984/993：v7.3 的三条 P0 误报不是没读到源码（正确代码就在上下文、模型中途还推对了），而是长推理后在最终写作阶段凭记忆写反；v7.2→v7.3 的时长差主要是 provider 吞吐波动（约 245 vs 135 tok/s），不是 persona。单靠 prompt 不够（v7.3 已有 verify 句仍失败）。

- **persona v7.4**：删除有害的 `never re-derive settled points`（与终审回读冲突）；Code review 段精简为准确率核心——每条 finding 需 path:line+逐字原文引用+证据、引不出不得列；「无问题」合法、禁为填表编造；编译/链接结论需真实输出；只编号确认项、自推翻项进简短清单；终审前对每条 P0/P1 回读引用行并尝试证伪；full audit 指向 code-review skill。正文 4470→**4430（≤4500）**。
- **独立 skill** `skills/code-review/SKILL.md`：四段工作流（确定性准备→并行分模块只读子 agent→主线合并+跨模块审查→P0/P1 独立 skeptic 证伪复核）+ findings ledger 落文件 + 深度检查清单 + 统一输出 schema + 证据硬规则。经 customSkillDirs（resolve bundle package.json，已实测可解析）接入 Coding 预设，仅 Coding 加载。
- **quote 机械校验** `skills/code-review/verify-quotes.mjs`：核对每条 finding 的 quote 是否逐字存在于 file:line 附近（导出 checkFindings 纯函数 + CLI；有 fail 即 exit 1）。skill 指示用它把关。
- 测试：focus.test persona 断言改 v7.4（含「不再含 never re-derive」负向断言）；新增 review-skill.test.mjs 5 项（skill frontmatter/工作流要素、customSkillDirs 接线、quote 真/假/错行/缺失）。`node --test --test-isolation=none test/` → **48/48**。
- 未改 focus.js 行为/maxTokens/reasoningEffort/其它预设/profile；未重启宿主。
- **未验证**：skill 实际被加载、并行/skeptic/quote 机制对准确率与速度的真实效果，需重启后重跑同一任务（建议同题 3 次、建 ground-truth：已知真 bug + 已知陷阱，看 P0/P1 误报数与召回率，而非报告字数）。

## 2026-12-17 子 agent 委派改硬默认（自动派）

现象：旧 Coding/v7.2/v7.3 甚至 Deep PTC 四个会话 subagent 调用均为 0——「按需派」没生效。核实：subagent/subagent_fork 工具可用（未被 focus.js deny、预设已配 spawn/fork），根因是 persona 委派措辞为许可式/条件式（For X, delegate…），模型默认自己串行。

改动：persona 委派改硬默认——Delegate by DEFAULT, not on request: >=3 files, a broad search, independent modules, or a full audit -> split into parallel subagents (subagent / subagent_fork) first; do not read it all yourself in the main thread。保留 tight brief/追踪到完成/核验产物/interrupt_agent。正文 4430→4483（≤4500）。focus.test 委派断言同步更新+新增硬默认/触发断言；48/48。

权衡与限制：并行子 agent 可能增总 token，换墙钟时间与深度（各子 agent 上下文小、更专注）。委派是模型决策，无机械强制手段，本次为 prompt 硬化；实际是否自动派需重启后真实会话验证（看 subagent 调用数）。未改 focus.js deny/subagent 配置/profile，未重启宿主。

## 2026-12-17 v7.5：提速——条件委派 + 封顶 + 主线不重复深读

依据 session-28418611（v7.4 自动委派首跑）：主线约 76 tok/s、5 子 agent 输出合计 628k、主线等待时重复深读（cache 2.84M→5.40M）、单账号吞吐被 6 路摊薄（聚合约 575，仅单流 2.3 倍）。对 10 文件审查，串行 v7.2（8.7min）反而比并行快。结论：过度委派 + 开放式子 agent 输出 + 主线重复劳动 = 慢且贵。

- persona v7.5 委派：Delegate only when it pays——只在 >=12 文件或 >=6 模块的大且可并行任务才派；最多 2-3 个子 agent、每个输出封顶为 JSON findings（无长文）；较小任务主线自己做不派；不重读子 agent 范围、等待时只 merge/plan 不深读、批读、不反复轮询。正文 4483→4490（≤4500）。
- code-review skill：Stage1 先判规模（<=~10 文件主线做不派；大审查最多 2-3 子 agent、硬输出上限 JSON findings ≤~12 条无长文）；Stage2 主线不重读子 agent 文件/不等待时深读 HAL/反汇编，只合并+跨模块+验证 P0/P1、不轮询；保留 skeptic 证伪与 quote 校验仅对 P0/P1。
- 测试：focus.test 委派断言改 v7.5；review-skill.test 新增 6 条提速守卫断言（小任务不派/最多2-3/JSON封顶/无长文/不重复深读/不轮询）。node --test → 48/48。
- 未改 focus.js 行为/subagent 预设配置/profile；未重启宿主。
- 未验证：提速效果需重启后重跑同一任务对比（墙钟/输出 token/总 token/误报）。预期：10 文件审查回到主线串行（约 v7.2 量级），大任务才少量并行。

## 2026-12-17 v7.6：快且准——默认轻量快审 + 高命中清单，重型深审可选

依据同一 STM32 审查任务的四版实测（fail/false 以我们逐条源码核实的为准）：

| 版本 | 墙钟 | 输出 tok | 总 tok | 真 bug 召回 | 误报 |
|---|---|---|---|---|---|
| 旧 Coding 0d3248d8 | 22.9min | 173k | 2.01M | TX绕过、PWM预装载、mpu6050声明、syscalls | 1（motor_coast） |
| v7.2 e4d44096 | **8.7min** | **103.5k** | 2.50M | PWM预装载、非锁存fault拦单轮、HardFault、mpu6050声明、syscalls | 0 |
| v7.3 25fc659a | 15.1min | 112k | 1.60M | PID抗饱和、运行中dir/encdir/cpr、NaN、syscalls 等 | **3 假 P0/P1**（UART_TX_RETRY_MS 注释、g_calibrated、bus_name） |
| v7.4 28418611 | 21.4min（+5 子agent） | 主线 85k + 子agent 556k+ | >15M（18min 时） | — | — |
| v7.5 cf5cb645 | 60.3min（含 33min provider 挂起：idle timeout 300s + 502；实际 ~27min） | 320k | 6.26M | 仅 P2 预装载 + P3；**漏 TX绕过/HardFault/非锁存fault** | 0 |

结论：v7.2 是当前最快且召回最好的点；v7.5 靠 79 次 pwsh + 全量核验做到零误报，却更慢且召回反而下降。精度靠证据规则保住，召回靠针对高发 bug 类型的检查清单，而不是靠更重的全流程核验。

改动：
- persona v7.6 Code review：明确 **fast default: one agent; no subagents <=~12 files**；**Verify only what you report; skip git history/toolchain**；保留 verbatim quote/无问题合法/禁编造/编译需真实输出/只编号确认项/终审 P0/P1 证伪/文件-结论表。总 4500（上限 4500）。
- code-review skill 重写为 **Default fast workflow (3 passes, no delegation)**：①1-2 步批量准备（读目标文件+快速看 review_fix 文档，不查 git 历史/备份/工具链）② **高命中清单**（Guards & bypasses / ISR vs main loop / Hardware register semantics / Failures & state machines / Numeric / Contracts），含「被守卫的写入 + 别处直接写 = bug」专项 ③ 廉价核验（ledger + verify-quotes 跑一次；只对 P0/P1 回读证伪，默认不派 skeptic）→ 报告。**Optional deep mode** 仅用户明确要 exhaustive 或 ≥~12 文件/≥6 模块才启用（≤2-3 子 agent、JSON 封顶、独立 skeptic）；证据硬规则全保留。
- 测试：focus.test 新增 fast default/verify-only 断言；review-skill.test 新增默认快审/高命中清单/深审可选断言；48/48。
- 未改 focus.js/profile，未重启宿主；不改 subagent 预设。
- 未验证：v7.6 效果需重启后重跑同一截图任务对比（目标：对齐 v7.2 量级 ~10-15min、输出≤~110k、关键真 bug 尽量召回、0 假 P0/P1）。provider 请求挂起（33min）不可控。

## V7.6 真实会话验证（session-a38cd77c，2026-12-17）

- turn 19:56:04→20:04:46 = **8.7 min**（与 v7.2 相同）；35 步；输出 108,074；未缓存输入 160,280；缓存读 3,424,128；总 3,692,482；0 错误 / 0 重试 / 0 子 agent（10 文件走快审默认正确）。
- 报告 6,266 字，含 11 行逐文件结论表；未发现假 P0/P1。
- 抓到的真问题：P1-1 PWM 预装载使换向消隐失效；P2-1 solo_open_duty 不清闭环 target_rpm/step 状态；P2-2 mpu6050.h 4 个未实现声明；syscalls/sysmem 未参与构建且有 NULL 回调陷阱；HardFault/Error_Handler 未先停电机；栈 0x800 偏小；PID 抗饱和可改进；motor_brake 死代码；注释漂移。
- 仍漏：遥测 TX 绕过（telemetry_task 直调 uart_write）与非锁存 fault 拦单轮命令——两点都是「守卫/门控被另一路径绕过」类，促成 v7.7。
- 代价：总 token 3.69M 比 v7.2 的 2.50M 高约 48%（cache 读 3.42M vs 2.30M；输出 108k vs 103.5k）；仍低于 v7.5 的 6.26M。skill 被重复加载 7 次（code-review/stm32-workflow），小浪费。

## 2026-12-17 v7.7：快审末尾加必做 Bypass pass（补守卫绕过类漏报）

- code-review skill：新增 **「### 3. Bypass pass (one step, mandatory)」**（原核验节改编号 4）——列出读到的每个守卫/门控（TX 退避、any-fault→stop-all 门控、fault latch、IMU freshness、pause/resume、lock/timeout）；对每个守卫保护的资源 R **grep 全部 caller/writer**（不止 guarded wrapper：直接低层写、ISR、telemetry/task、init、error callback、其它命令）；检查「全局门控由逐实例 flags 推导时，单实例命令只清自身标志、下一拍又被全局关掉却回显 OK」模式；命中成为带触发路径的候选 finding，无命中则在报告 checked-no-issue 写一行 `guard: <name> -> only guarded writer <path>`。
- persona：review 条款加「end with the guard-bypass pass」；删去 persona 里可省的 priority/strengths/unverified 短语（skill 报告节仍保留），总长 4500→4491。
- 测试：focus.test 新增 guard-bypass 断言；review-skill.test 新增 Bypass pass 步骤/全 writer 核对/单实例命令/guard 记录行断言；48/48。
- 未改 focus.js/profile，未重启宿主；**v7.7 效果未重跑验证**（目标：保持 8-9min、零假 P0/P1，并补回 TX 绕过与非锁存 fault 两条）。

## V7.7 真实会话验证（session-6c74eda1，2026-12-17）

> 注意：本轮条件与之前不同——`deepseek-account / deepseek-flash / reasoningEffort: low`（之前各轮为 `workbuddy / deepseek-v4.1-flash / high`）。因此提升不能单独归因于 v7.7 persona/skill；要验证 v7.7 需回到同一模型同 effort 重跑。

- turn 20:12:10→20:16:13 = **4.0 min**；26 步；输出 47,903；未缓存输入 110,822；缓存读 2,121,728；总 2,280,453；0 重试。
- 错误 6 次：一个 run_code 批量读 `motor_control/Core/Src/syscalls.c`/`sysmem.c` 不存在（该目录没有，实际在 build/Core）+ 2 个 stat aborted + 外层失败；重试后恢复，未影响报告。
- 报告 5,178 字 + 逐文件结论表；声明 9 条引用经 `verify-quotes.mjs` 校验 9/9 通过——工具日志确认脚本运行（`.scratch/review_ledger.json`）且输出 PASS 行，属实。
- 抓到：P1-1 PWM 预装载换向消隐无效；**P2-1 非锁存 fault 拦单轮命令（v7.6 漏，本轮补回）**；**P2-2 telemetry_task 绕过 TX 卡死退避（v7.6 漏，本轮补回）**；建议项 HardFault 未先关 PWM、IWDG 启动晚、死代码、weak `__io_putchar` 陷阱等。
- 漏：`mpu6050.h` 4 个未实现声明、`solo_open_duty` 不清旧 target/step（两条 v7.6 有）；PID 抗饱和被判「无确认问题」。无假 P0/P1。

## 多模型对照记录规范（后续会配多种模型）

不同 provider/模型的墙钟与 token 不可直接横向比较（同一 workbuddy 单流也会在 ~135–260 tok/s 间波动，并出现过 33 分钟请求挂起）。跨模型对照必须记全配置与表现，判定「模型适配如何」时看误报数、已知真 bug 召回、合规性（是否加载 skill、是否执行 Bypass pass/quote 校验），不只看字数或报告长度。

测试规范：
- 每轮记录：日期、session、provider/model、reasoningEffort、maxTokens、墙钟、步数、输出/总 token、工具错误/重试、报告字数、命中真 bug、误报 P0/P1。
- 验证 persona/skill 改动：固定模型+effort+同题重跑；一次只改一个变量。v7.7 与 v7.6 的模型/effort 不同，属混淆变量，不能算 v7.7 的单独收益。
- 换模型调优时先测新模型的指令遵循（是否加载 code-review skill、是否跑 Bypass pass 与 quote 校验）；不合规的模型可能需要更短更直接的 persona/skill 文案。

### 对照表（同一 STM32 审查任务；召回/误报以对源码核实为准）

| 版本 | session | provider / model / effort | 墙钟 | 步数 | 输出 tok | 总 tok | 错误/重试 | 命中真 bug | 误报 P0/P1 |
|---|---|---|---|---|---|---|---|---|---|
| 旧 Coding | 0d3248d8 | workbuddy / deepseek-v4.1-flash / high | 22.9min | 27 | 173,011 | 2.01M | 0/0 | TX绕过、PWM预装载、mpu6050×4、syscalls 等 | 1（motor_coast） |
| v7.2 | e4d44096 | workbuddy / deepseek-v4.1-flash / high | 8.7min | 37 | 103,536 | 2.50M | 0/0 | PWM预装载、非锁存fault、HardFault、mpu6050×4、syscalls 等 | 0 |
| v7.3 | 25fc659a | workbuddy / deepseek-v4.1-flash / high | 15.1min | 27 | 112,088 | 1.60M | 0/0 | PID、运行中dir/encdir/cpr、NaN、syscalls 等 | 3 假 P0/P1 |
| v7.4 | 28418611 | workbuddy / deepseek-v4.1-flash / high | 21.4min（5 子agent） | 58 | 主线 85k + 子agent 556k+ | >15M（18min 快照） | 0/0 | 未逐条评估 | — |
| v7.5 | cf5cb645 | workbuddy / deepseek-v4.1-flash / high | 60.3min（含 33min provider 挂起；实际 ~27min） | 56 | 320,138 | 6.26M | 0/0 | 仅 P2 预装载 + P3；漏 TX绕过、非锁存fault、HardFault | 0 |
| v7.6 | a38cd77c | workbuddy / deepseek-v4.1-flash / high | 8.7min | 35 | 108,074 | 3.69M | 0/0 | PWM预装载、solo_open_duty、mpu6050×4、syscalls、HardFault、栈、PID、死代码；漏 TX绕过、非锁存fault | 0 |
| **v7.7** | 6c74eda1 | **deepseek-account / deepseek-flash / low** | **4.0min** | 26 | **47,903** | 2.28M | 6/0（已恢复） | PWM预装载、**非锁存fault**、**TX绕过**、HardFault、IWDG、死代码、weak钩子；漏 mpu6050×4、solo_open_duty | 0 |

已知真 bug 基准（供后续多模型评测，2026-12-18 修订）：遥测 TX 绕过、PWM 预装载、非锁存 fault 拦单轮、HardFault/Error_Handler 未先停电机、`mpu6050.h` 4 个未实现声明、PID 抗饱和、运行中 dir/encdir/cpr、syscalls/sysmem 未链接、NaN 输入；已知陷阱（不是 bug）：`motor_coast` 已复位 dir_state、`UART_TX_RETRY_MS` 注释正常、`g_calibrated` 已置位、`mpu6050_bus_name` 已实现。**基准修订（2026-12-18，v7.15）**：`solo_open_duty` 不清旧 target/step 已移出必中基准，降级为“需先证明可达性的候选”——v7.14 推理逐条核对所有离开 open-loop 的路径（`sp`/`step`→`solo_speed`→`wheel_clear`、`spall` 逐个 `set_speed`、`vel`→`all_enable`→`wheel_reset`、`en 1`→`wheel_reset`）都会清/重写旧 target，未找到旧目标可生效的路径；不得再因模型不报此项而判漏报。

## 2026-12-17 v7.8（pstack）：triage.mjs 机械检查 + 跨模型 P0/P1 skeptic

pstack 来源（用户指明的网上资料）：<https://github.com/poteto/plugins/tree/main/pstack/skills>
- 当前 persona 的骨架直接来自它：principle-guard-the-context-window、principle-laziness-protocol、principle-prove-it-works、principle-fix-root-causes、principle-sequence-verifiable-units（「Guard the context window / Laziness protocol / Prove it works / Fix root causes / Verifiable units」）。委派阈值按我们实测偏离了它的「大块内容路由给 subagent」——单账号并行会摊薄吞吐。
- 本轮按 `principle-encode-lessons-in-structure`（把重复教训固化为脚本/运行时检查，而非更多文字）新增机械脚本；按 `interrogate`（多模型对抗评审，模型多样性暴露盲点）在可选深审里加入跨模型 skeptic。

### 新增 skills/code-review/triage.mjs（零依赖 Node ESM，C/C++）
`node <skill dir>/triage.mjs <dir-or-file>... [--limit N] [--json]` 输出三节确定性**提示**（非 findings，需核实）：
- A. header 声明但没有任何 .c/.h 定义的函数（契约缺口）；
- B. 被 ≥2 个不同函数写入的 `g_*` 全局变量（共享状态/门控候选，列每个写者与行号）；
- C. 被 ≥2 个不同函数调用的项目内函数（低层 writer/门控候选，列定义处与各调用方行号）。
导出 `analyze()` / `formatReport()` 供测试直接 import（子进程在测试沙箱被 EPERM，不再 spawn）。默认 limit 60，路径按公共根缩短，每项最多列 5 个写者/调用方。

**在真实工程只读试跑**（`motor_control/Core/Src` + `Core/Inc`，18 个文件，默认输出 11,213 字符）：
- A=4：`mpu6050_last_ack/id/addr/bus`（`Inc/mpu6050.h:31-34`）——v7.6 曾漏掉的契约缺口现在机械可见；
- B=29：如 `g_enabled` 7 个写者（all_stop / fault_stop_all / all_enable / set_open_duty / set_speed / control_tick / +1）、`g_imu_ok` 3、`g_uart_tx_stalled` 仅 1 写者未入 B；
- C=49：如 `uart_write` 2 个调用者 `uart_printf(Src/main.c:360)` 与 `telemetry_task(Src/main.c:1323)`——TX 绕过类的线索直接列出；`wheel_coast` 4 个调用者含 `solo_open_duty`。
局限（如实）：正则/花括号级 C 解析而非编译器前端；只跟踪 `g_*` 全局；多调用者只统计 .c 中定义的函数；会包含未参与构建的文件（本次 `Src` 下有 `main_v1.c`，使部分计数含它）；宏/函数指针可能误判。永远先核实再用。

### SKILL.md 接入
- Prep 第一步：先跑 `triage.mjs`，A/B/C 作为候选线索喂给高命中清单与 Bypass pass；非 C 项目或脚本跑不了时手动 grep 等价检查。
- Bypass pass：从 triage 的 B（多写者）与 C（多调用者）出发，确认脚本列出的写者/调用者，并补上脚本看不见的（file-local/static、宏、HAL 回调、未构建文件）。
- 可选深审（用户明确要 exhaustive 或 ≥~12 文件/≥6 模块）：skeptic 子代理若宿主支持 provider/model 参数，使用与作者**不同的模型**（interrogate）；跨模型一致=更高置信，仅对 P0/P1 做、不铺开到所有 finding。
- persona 未改（仍 4,491 ≤ 4,500）；fast default、证据硬规则、quote 校验全保留。

### 测试与状态
- 新增 `test/triage.test.mjs`（5 项：A/B/C 检出、行号、注释/字符串不误报、不误报单写者/同函数多写/已定义与 inline、确定性）；`review-skill.test` 新增 triage/interrogate 断言。
- `node --test --test-isolation=none test/` → **53/53**。
- 未改 focus.js/profile，未重启宿主；未做真实会话重跑（v7.8 为首个带机械前置提示的版本，是否有助速度/召回需重启后同题验证）。

## 2026-12-17 V7.8 实测（session-4778ef9d）+ v7.9：triage 逐条裁定、RMW 同寄存器证据、接受设计不算 bug

### V7.8 实测（workbuddy / deepseek-v4.1-flash / low）
- 9.2 min（20:36:06→20:45:19）；53 步；输出 99,587；未缓存输入 126,985；缓存读 4,538,368；总 4,764,940；4 内层 + 2 外层工具错误（读 motor_control 下不存在的 syscalls/sysmem、rg 不存在路径；已恢复），0 重试。
- `triage.mjs` 于 20:45:00 成功执行（18 文件，A=4 mpu6050_last_*、B=29、C=49，输出含 uart_write 的两个调用者 uart_printf / telemetry_task(Src/main.c:1323)）；A 组 4 条进入报告第 6 条建议。
- **问题 1（假 P1）**：报告主推 P1「软件 I2C 对 GPIOB CRL/CRH 的 RMW 与 TIM6 写 PB0 竞争」。核查源码：`mpu6050.c:62/75` 确实 RMW CRL/CRH，但 TIM6 ISR 里 `motor_set_duty()` 写 PB0 用的是 HAL_GPIO_WritePin → BSRR/BRR（`motor.c:87-95`），不碰 CRL/CRH；运行时改 CRL/CRH 的只有 mpu6050.c，软 I2C 只在主循环调用。BSRR 写不会改 CRL 模式位，写回旧 CRL 值也保留 PB0 位 → 竞态不成立。
- **问题 2（忽略 triage 线索）**：triage C 输出明明有 `uart_write` 的调用者 telemetry_task(Src/main.c:1323)，报告全文无 uart_write/telemetry_task，TX 绕过再次漏报（v7.7 曾抓到）。同时漏 HardFault、solo_open_duty 旧目标、IWDG 启动晚、栈 0x800。PWM 预装载降为建议 #12 且表述含糊；P2 #2 stale_now 回绕边界误判缺成立触发（无符号差值比较在 <2^32 区间内有效）；P2 #3 自述“不是 bug 而是明确接受的设计”；P2 #4（未锁存 fault 拦单轮）部分命中但被写成“若这是预期…”。
- 对比：v7.6 同模型 high 8.7min/35 步/108k 输出/3.69M、v7.7 deepseek-flash low 4.0min/47.9k/2.28M。v7.8 输出与 v7.6 相当但步数/缓存读更高，且新增假 P1、召回下降。

### v7.9 改动（SKILL.md 证据规则 + triage 提示）
- **Triage disposition (mandatory)**：triage.mjs 的每条 A/B/C 候选必须在 scratch ledger 里留一行裁定（finding / checked-no-issue + 理由），不得静默跳过——尤其 C 组里调用者包含 guard 或 wrapper 的低层 writer（如被守卫 wrapper 与 ISR/遥测/task 同时调用的函数）。报告给出 triage 覆盖摘要；接触 guard/gate 的 B/C 命中要么 finding 要么 checked-no-issue；完整明细可留在 ledger/附录，不要求贴 80 行。
- **RMW/寄存器竞态门槛**：列 finding（P0/P1 更甚）前必须点名抢占上下文并给出它写**同一寄存器/同一字段**的源码证据；不同寄存器（BSRR/BRR/ODR 与 CRL/CRH、CCR 与 CCMR）不算竞态；拿不出同寄存器写入证据不得列。
- **Design-accepted behaviour is not a defect**：注释/文档写明有意为之或已接受（如 "give up: operator runs imu/yawcal"）只放『accepted design / suggestions』，不得编号 P1/P2。
- 同步：triage.mjs 末尾提示加入「Give EVERY A/B/C entry a disposition…」「An RMW race needs another context writing the SAME register…」；Final report 要求写 triage coverage summary 与 accepted design 分离。
- 测试：review-skill.test 新增 v7.9 断言（Triage disposition / every A/B/C entry / SAME REGISTER / BSRR/BRR/ODR vs CRL/CRH / Design-accepted behaviour / triage footer）；`node --test` → **53/53**。
- 未改 persona（仍 4,491 ≤ 4,500）/focus.js/profile；未重启；**v7.9 效果待重启后同题重跑验证**（重点看：TX 绕过是否从 triage C 跟进、RMW 假 P1 是否消失）。

## 2026-12-17 V7.9 实测（session-f744c5d7）+ v7.10：便宜裁定、硬预算、反例、收紧 accepted design

### V7.9 实测（workbuddy / deepseek-v4.1-flash / low）
- 17.2 min（21:00:09→21:17:23）；**108 步**；输出 187,962；未缓存输入 191,701；缓存读 15,179,392；**总 15,559,055**（v7.8 的 3.3 倍）；3 内层 + 2 外层工具错误，0 重试；无子 agent。
- 成本来源：triage 于 21:01:51 成功运行，但模型为逐条裁定 29 B + 49 C + 4 A 做了 83 次 read（`main.c` 被读 **35 次**）、61 次 pwsh；13 个重输出步（3k–23k）；上下文从 11k token 涨到 **206k/步**。
- 规则执行：报告 6,541 字含「triage 覆盖摘要」（A 4→P3-4；B 29 逐项；C 重点核）；v7.8 的 I2C CRL 假 P1 消失（RMW 门槛有效）；P2-1 PWM 预装载、P3-1..5（IMU 状态显示不一致、mpu6050_last_* 4 条、死变量）在列；无假 P0/P1。
- 仍未解决：**TX 绕过再次漏报**——报告写「重点核了 uart_write/uart_printf（仅主循环调用）」「uart_printf …不会从 ISR 调用」，只查了 ISR，没查 telemetry_task 绕过 uart_printf 的退避守卫直调 uart_write；**accepted design 被滥用**——把 `MOTOR_FAULT_ALL_STOP=1` 归为实车拍板设计，豁免了「单轮命令回 OK 却不动」；HardFault 以 IWDG 兜底放过；solo_open_duty 旧目标、IWDG 启动晚、栈余量未列。

### v7.10 改动（SKILL.md 证据规则/预算/Bypass pass + triage 尾注）
- **硬预算**：默认目标 ~20-30 步/≤~100k 输出；新增 HARD BUDGET `<=~40 steps and <=~120k output tokens`，达到即停加检查，报告已覆盖与未覆盖项；**禁止为重复推导重读同一文件/区间**（已定论事实放 ledger，只在新问题需要新行时才重读）。
- **便宜裁定**：Triage disposition 改为 mandatory, CHEAP——每条 A/B/C 只从已有笔记写一行（finding / checked-no-issue + 理由），不得逐条重读源码；仅 writer 类 C 项（写硬件/状态/标志，如 *_write/set_*/clear_*/coast/task）且调用者含 guard/wrapper 或不同上下文时才深查。
- **反例**（Bypass pass）：守卫过的低层 writer 不能因『只在主循环被调用』就判安全——必须确认每个调用者都经由守卫 wrapper；例：telemetry_task 直接调 uart_write 会绕过只在 uart_printf 生效的 stall backoff；`'main-loop only' != 'guarded'`。
- **收紧 accepted design**：仅当注释/文档明确说明该具体行为有意为之才算；配置开关或策略选择（如 MOTOR_FAULT_ALL_STOP=1）不能豁免可观察缺陷（命令回 OK 却不动），仍列为 finding（通常 P2）；拿不准就带置信度列出。
- triage.mjs 尾注同步（disposition 便宜、writer 类才深查）。测试：review-skill.test 更新/新增 7 条断言；`node --test` → **53/53**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.10 效果待重启后同题重跑**（重点看：步数/输出是否回到 ≤~40 步/≤~120k、TX 绕过是否命中、是否还滥用 accepted design）。

## 2026-12-17 V7.10 实测（session-add3a4e7）+ v7.11：triage 路径/兜底、预装载硬规则、预算不跳过必做项

### V7.10 实测（workbuddy / deepseek-v4.1-flash / low）
- 4.0 min（21:23:30→21:27:29）；37 步（≤~40 预算内）；输出 35,731（≤~120k）；未缓存输入 107,416；缓存读 2,452,480；总 2,595,627。read 38 次（main.c×7）、pwsh 14、skill 4 次加载；工具错误 1 内层 + 1 外层（下条）。
- **triage 未运行**：唯一相关调用是 `glob **/triage.mjs`，path=`D:\deepseek\resources\app.asar\dsh` → 失败（app.asar 不是目录）；之后未做任何 triage 或手工等价检查，报告无 triage 覆盖摘要。
- 报告 8,867 字。**把 PWM 预装载判为安全**：写「motor_set_duty 换向前先 CCR=0…CCR 写入在下个更新事件生效，换向顺序正确」，并把最坏情况说成「只有一拍 0 占空比、方向安全不会反接」——实际同一 PWM 周期内两次 CCR 写使 0 被覆盖、从不输出，旧 compare 持续到下一个 UEV，方向脚先翻转会让旧占空比加在新方向上（反向脉冲）。另把 `main.c` 写成 2,178 行（实际 2,378）；漏 `mpu6050.h` 4 个未实现声明、TX 绕过、非锁存 fault 拦单轮、HardFault 等。列出的 P2 多为低危/文档级（step ms 对齐且标题与正文矛盾、velto errno 自述功能安全、文档 PE7 过时）。无假 P0/P1。
- 结论：硬预算 + 便宜裁定治好了 v7.9 的成本爆炸（总 token 15.56M→2.60M），但出现把「省钱」滑成「少查」、triage 找不到就静默跳过、硬件时序判反的问题。

### v7.11 改动（SKILL.md）
- **triage 路径写死 + 兜底**：明确本 profile 命令 `node coding-token/skills/code-review/triage.mjs <src dirs...>`（工作区相对）；若不存在，在 workspace 内 glob `**/code-review/triage.mjs` 定位（不要在 app.asar 里找）；仍无法运行必须在报告里说明，并手工做 A/B/C 三项 grep 等价检查——不得静默跳过 triage。
- **预装载硬件时序硬规则**（Hardware register semantics）：OCxPE=1 时，同一 PWM 周期内先写 CCR=0 再写新 compare，缓冲的 0 被覆盖、从不输出；旧 compare 持续有效到下一个更新事件（UEV）；方向脚在 UEV 前翻转则旧占空比加在新方向上（反向脉冲）。因此 'CCR=0 -> flip IN1/IN2 -> new compare' 不是安全换向序列，不得列为 checked-safe，应按 finding 上报（通常 P2，注明需示波器测宽度）并写清这个时序。
- **预算不跳过必做项**：HARD BUDGET 只限制额外的探索性检查；达到预算时先砍可选验证，绝不能跳过 triage、高命中清单、triage 裁定、Bypass pass、quote 校验等必做项。
- 测试：review-skill.test 新增 7 条断言（triage 路径/兜底/手工 grep、Preload timing rule、old compare…UEV、must NOT be listed as checked-safe、budget NEVER skips mandatory items）；`node --test` → **53/53**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.11 效果待重启后同题重跑**（重点看：triage 是否真的运行/失败是否明说、预装载是否不再被判安全、37 步/低 token 是否保持）。

## 2026-12-17 V7.11 实测（session-5ce2e286）+ v7.12：triage 裁定落盘、逐 guard 结论、quote 校验实跑、机械 source-class sweeps

### V7.11 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 7.05 min（21:46:37→21:53:40）；34 步（≤40）；输出 80,874（≤120k）；未缓存输入 133,807；缓存读 2,654,976；总 2,869,657；工具错误 0、重试 0；read 37（main.c×12）、pwsh 19、glob 6、skill 3 次加载（code-review、stm32-workflow、code-review）。
- 成本拆解：增量不是重复读文件——前 20 步（含 triage 与全部源文件读取）到 21:47:53 仅约 76 s；之后 step 21/29/30 三步长推理输出 17,538 + 35,076 + 16,492 = 69,106（占全部输出 85.4%），耗时约 4.9 / 7.05 min，内容是 HAL UART/PWM 预装载核对。对比 v7.10：3.98 min / 37 步 / 35,731 输出 / 2,595,627 总 token，同样 3 个长推理步 25,822（72%）。预算形式达标但耗时/输出约翻倍。
- triage 真的跑成：21:47:37 `node coding-token/skills/code-review/triage.mjs build/Core/Src build/Core/Inc`，19 文件，A=4 / B=29 / C=48；A 组 4 个 `mpu6050_last_*` 进入报告 S1。**但报告全文 0 次 triage**：无覆盖摘要、无 B/C 逐条裁定、未写 ledger；C 组已列 `uart_write` 的两个调用者 `uart_printf` 与 `telemetry_task`，却被忽略。`verify-quotes` 只被 `Get-ChildItem` 查找，未执行。
- 预装载：诊断说对了（OCxPE 下同周期写新 compare 覆盖缓冲的 0、旧 compare 到 UEV、旧占空比加新方向），但放在「复核后无问题」节、motor.c 表写「符合意图」，只称「需示波器确认的边界，未归入 P0/P1」，未按 skill 立 P2。
- 仍漏：TX 绕过（报告中 `uart_write`/`stalled`/`backoff`/`退避` 0 次，仅 S1 泛泛提共用阻塞 TX 通道）；非锁存 fault 拦单轮 / 单轮命令回 OK 不动（报告反称「故障锁存与 stop/en 清除路径均与注释一致」）；HardFault（文件表写 `stm32f1xx_it.c` 无问题，实际 `while(1){}` 未停 PWM）；`solo_open_duty` 旧 target/step。accepted design 未再被引用，但原因是根本没提该缺陷，不算修复。
- 报告质量：无假 P0/P1；但编号 P2 里 P2-2、P2-4、P2-5 自认安全/仅补注释，P2-3 重号且第一条 I2C 自认无问题（残留「上条复核后删除」草稿句），仅 P2-3 第二条 `g_fault_all_stopped` 只写不读属实；新提 P2-1「RX 环形缓冲 ISR 覆盖 tail 槽」经源码核对不成立（ISR 满判定 `next != g_rx_tail` 时丢字节、不覆盖 tail；head/tail 各单写者，ring[tail]/ts[tail] 成对）。报告 5,536 字，未再写错 main.c 行数。

### v7.12 改动（SKILL.md + triage.mjs + verify-quotes.mjs）
- **triage 落盘**：新增 `.review-scratch/ledger.json` 硬要求（shape：`{findings, triage, guards}`）；`triage` 数组共 1 + A + B + C 行，逐条 `group|name|disposition|reason`（`checked-no-issue` 或 `finding:<id>`），首行带 A/B/C 总数，必须写成文件（不能只在脑中或末步补）。triage 失败写 `TRIAGE ERROR` 并手工 grep 填充；`findings` 数组供 verify-quotes 使用，`guards` 收 guard 表行。
- **报告硬字段**：结论 → 编号 findings（只有确认缺陷；自证无问题不得保留编号或草稿句）→ triage coverage summary（A/B/C n/n + ledger 路径 + 涉及 guard/gate 的 B/C 条目）→ Guard-bypass table（每个 guard/gate 一行：`guard: <name> -> only guarded writer <path>` 或 `guard: <name> -> checked <writers/callers> -> finding <id>`，缺失即 pass 未完成）→ `verify-quotes: N/N pass` → accepted design/建议 → 文件-结论表。
- **quote 校验实跑**：明确命令 `node coding-token/skills/code-review/verify-quotes.mjs .review-scratch/ledger.json`，必须真正执行并贴实际输出与 `verify-quotes: N/N pass`；只定位脚本不算；FAIL 须修/删后重跑；脚本确实跑不了须明说并逐字符人工核对。
- **四类机械 source-class sweeps**（一次批量 grep/Select-String，预算不可跳过；符号名只是形状示例、不是项目白名单）：① 被守卫的低层 writer 的全部 raw 调用者（wrapper 走退避/锁，task/ISR/telemetry 直调 raw writer 即绕过）；② 致命 handler（HardFault/MemManage/BusFault/UsageFault/Error_Handler）须先停执行器，`while(1){}` + 看门狗不算豁免；③ 单通道/open-loop/solo 切换须清另一模式消费的全部状态（target/step/PID 积分）；④ 由逐实例 flag 派生的全局门控 vs 单实例命令（回 OK 却不动仍列 P2；配置开关不豁免）。
- **triage.mjs 机械辅助**：C 组行尾加 `| roles: ...`，把每个调用者标为 `wrapper-cand(N callers)`（自身被 ≥2 个函数调用）或 `direct(N callers)`；新增 **D. Guard-bypass clues** 节，列出「writer-like callee 同时有 wrapper-cand 与非 wrapper 调用者」的线索。真实工程试跑 D=10，其中包含 `uart_write [Src/main.c:325] - wrapper-cand: uart_printf(Src/main.c:360) | other callers: telemetry_task(Src/main.c:1323)`——与 v7.11 漏掉的 TX 绕过对应。启发式仅线索，需核实。
- **verify-quotes.mjs BOM 容错**：端到端实测发现 Windows PowerShell 5.1 `Set-Content -Encoding utf8` 写出的 ledger 带 UTF-8 BOM，`JSON.parse` 会报错退出 2；新增 `parseLedger()` 剥离 BOM 后再解析（其余行为不变）。
- 测试：`review-skill.test` 新增 22 条 v7.12 断言（ledger 路径/覆盖行数/coverage summary/guard 表/verify-quotes 实跑+命令+结果/FAIL 处理/四类 sweep/非白名单/报告硬 schema/自证无编号/草稿清理/triage D 线索与 footer）+ 1 个 BOM/附加字段解析测试；`triage.test` 新增 1 个夹具测试（caller 角色 + D 线索 + 格式化）。`node --test --test-isolation=none test/` → **55/55**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.12 效果待真实重跑验证**（重点看：ledger 是否真的写出且行数=1+A+B+C、报告是否带 coverage summary 与 guard 表、verify-quotes 是否实跑、TX 绕过/非锁存 fault/HardFault/solo_open_duty 是否命中、耗时/输出是否回到 4 min / 36k 级或至少不高于 v7.11）。

## 2026-12-17 V7.12 实测（session-10e9fec8）+ v7.13：编号 finding 反证、A 组证据、稳定 id、--ledger 骨架

### V7.12 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 7.08 min（22:08:42→22:15:47，425 s）；41 步（略超 ≤~40）；输出 78,599；未缓存输入 122,083；缓存读 3,083,008；总 3,283,690；工具 isError 0、重试 0；工具 skill 2 / pwsh 23 / glob 1 / read 33 / write 2。对比 v7.11：墙钟 +2 s、步数 +7、输出 −2.8%、总 token +14.4%；相对 v7.10 仍约 1.8× 墙钟、2.2× 输出。输出大头仍是推理：step 26–29 四步共 49,849（63.4%）；前 25 步（读文件+triage）约 114 s；ledger 生成经历 PowerShell `>` 写 UTF-16、read 2000 行截断等重试后改用 node 脚本，多花约 7 步。
- **合规落地**：triage 以 `--json` 成功跑出 19 文件 A=4 / B=29 / C=48；磁盘 `.review-scratch/ledger.json` 真实存在（9,132 字节、无 BOM），`triage` 82 行 = 表头 `A=4 B=29 C=48` + 4 + 29 + 48，78 条 checked-no-issue + 3 条 finding 引用，`guards` 11 行，`findings` 6 条；`verify-quotes` 真执行：`summary: 6 pass, 0 fail, 6 total` exit 0，报告写 `verify-quotes: 6/6 pass`。
- **召回**：命中 TX 绕过（P2 第 1 条，并指出失败遥测不断重写 `g_uart_tx_stalled_ms` 使 500 ms 重探永不成立）、PWM 预装载（P2 第 2 条，旧占空比在新方向持续到 UEV/最多 50 µs，需示波器）、HardFault/MemManage/BusFault/UsageFault 裸循环（P2 第 3 条）、Error_Handler 不停电机且 IWDG 未启动（P2 第 4 条）、`MOTOR_FAULT_ALL_STOP=1` 下单轮 `duty/dutyall` 回 OK 却被下一拍全停（P2 第 5 条，并注 `sp/spall` 同理；accepted design 只用于文档明确的全零停止确认）。无假 P0/P1；`main.c` 2378 行等事实准确。
- **剩余问题**：① 新误报 P2 第 6 条（`uart_printf` 截断丢末字符）：`vsnprintf(buf,256)` 最多存 255 字符 + NUL，代码把 n 截到 255 后发送 `buf[0..254]` 正好是全部已存字符，并不丢第 255 个；长消息静默截断属实但 off-by-one 结论错，5/6 有效，verify-quotes 只验引文不验 claim。② A 组 `mpu6050_last_*` 4 条被 `checked-no-issue` 驳回，理由「diagnostic getter; host/SWD only」无源码依据（.c 无定义、全工程无调用）；v7.11 曾作 S1 列出。③ `solo_open_duty` 旧 target/step 仍漏；PID 抗饱和、运行中 dir/encdir/cpr、NaN、syscalls/sysmem 未链接等旧基准仍未标出。④ 报告正文只有「11 条 guard 过表、命中 1 条」摘要，未逐行贴 Guard-bypass 表（11 行只在 ledger）；triage/guards 引用 TX 绕过为 `finding:P2-2` 而报告写「即 P2-1」，finding id 未与报告对齐；`set_speed` 被标 checked-no-issue 但报告称 sp/spall 同理会中招。⑤ `.review-scratch/`（ledger、disp.json、build-ledger.mjs）与根目录 `.review-scratch-triage.json` 为本次遗留；`build/Core` git 干净，源文件未改。

### v7.13 改动（SKILL.md + triage.mjs）
- **编号 finding 必须反证**：§4 由「只回读 P0/P1」改为「**EVERY numbered finding** 回读一次并尝试 DISPROVE（定义/调用点/注释/API 契约）；P0/P1 强制，P2 同样过一遍廉价反证」。新增边界类断言硬要求：**Off-by-one / truncation / boundary claims need a concrete witness**——给出确切输入、跟踪存储值 vs 发出/生效值两条分支；写明 `vsnprintf(buf,N,...)` + 截到 N-1 再写 N-1 字节不会丢末字符的反例；给不出丢数据/错分支的输入不得立项。
- **verify-quotes 边界写明**：只证明引文在引用行附近逐字存在，**不证明 claim 为真**；PASS 不代表缺陷成立。
- **Triage A 规则**：header 声明但无定义的符号，`checked-no-issue` 仅在给出 grep 事实时成立（如「扫描的 Src/Inc 中无定义、无调用」），且应放 suggestions/契约清理；**禁止为无定义符号臆测用途**（如 diagnostic getter / host/SWD only）；无定义本身就是契约缺口。
- **稳定 finding id**：ledger 的每条 finding 带 `id`（P2-1…），triage disposition / guard 行 / 最终报告必须引用同一 id；明确「不得在 ledger 与报告之间重编号」。
- **Guard 表进正文**：必须在报告正文 `### Guard-bypass table` 标题下逐行打印来自 ledger `guards` 的原文；只写「N 条 guard 已查/全过」或只留在 ledger 不算完成。
- **triage.mjs `--ledger <out.json>`**：新增 `buildLedgerSkeleton(res)` / `writeLedgerSkeleton(res, outPath)`；CLI 直接写 UTF-8 无 BOM 的 ledger 骨架（`findings: []`、`guards: []`、`triage` = 1 表头 + 每条 A/B/C 一行 `group|name||`，自动建父目录），SKILL 写明这是最快建 ledger 方式，并警告 PowerShell `>` 写 JSON 会得到 UTF-16，应使用 `--ledger` / `Set-Content -Encoding utf8` / write 工具。真实工程实测：82 行（表头 A=4 B=29 C=48 + 81 条），2,036 字节、无 BOM、disposition 全空待填。
- 测试：review-skill.test 新增 19 条 v7.13 断言（--ledger 用法/UTF-16 提示/稳定 id/off-by-one witness/DISPROVE every finding/verify-quotes 只验引文/A 组 grep 事实/Guard 表进正文）；triage.test 新增 1 个 `--ledger` 骨架测试（行数=1+A+B+C、占位格式、UTF-8 无 BOM、自动建目录）；`node --test --test-isolation=none test/` → **56/56**。
- 未改 persona（4,491）/focus.js/profile，未重启；**v7.13 效果待真实重跑验证**（重点看：误报 P2 是否消失、A 组 mpu6050×4 是否恢复为契约建议、报告是否贴出 Guard 表、finding id 是否与 ledger 一致、是否用 `--ledger` 减少步骤）。

## 2026-12-18 V7.13 实测（session-0bddd07f）+ v7.14 + DSH 0.3.0-rc.4 调研

### V7.13 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 7.30 min（438 s，22:25:34→22:32:52）；43 步；输出 78,839；input 123,457；cacheRead 3,662,208；总 3,864,504；工具 isError 0；skill 3 / pwsh 26 / glob 1 / read 28；10 个 >3k 输出步共 69,724 输出（88.4%）。对比 v7.12：墙钟 +13 s、步数 +2、输出持平、总 token +17.7%（多步带来的 cacheRead）；较 v7.11 总 token +34.7%。
- 合规落地：triage 以 `--ledger` 生成 82 行骨架并成功运行（19 文件 A=4/B=29/C=48）；磁盘 ledger 11,052 字节、无 BOM，79 条 checked-no-issue + 2 条 finding 引用，findings 4 条带 id P2-1..P2-4，guards 12 行；verify-quotes 初稿 6/6 实跑、终稿 4/4 pass exit 0；报告正文打印 12 行 Guard-bypass table；finding id 在 ledger/triage/guards/报告一致。
- 正确性：命中 TX 绕过（P2-1）、HardFault/MemManage/BusFault/UsageFault 裸循环（P2-2）、PWM 预装载（P2-3，写明缓冲 0 被新 compare 覆盖从不输出、旧 compare 在新方向持续到 UEV ≤50 µs）、非锁存 fault 下单轮命令回 OK 却被下一拍全停（P2-4 核心成立）。`Error_Handler` 降为建议 #3（调用点全在 `motor_init` 开 PWM 之前，`USE_FULL_ASSERT` 关闭，可达性论证成立）；`mpu6050_last_*` 恢复为建议 #1（A 组带 grep 事实）；v7.12 的 `uart_printf` 截断误报已消失并被明确判安全；初稿的遥测 `snprintf` 溢出也被反证删除（6→4 条后重跑 verify），反证机制真实生效。无假 P0/P1。
- 仍存瑕疵：① P2-4 把 `dutyall/spall` 也列入触发（实际二者循环对四轮调 `set_open_duty`/`set_speed`，会清掉全部非闩锁 fault，不触发该 bug；仅单轮 `duty/sp/step` 成立）；② `solo_open_duty` 旧 target/step 仍漏；③ `set_speed` 在 triage 中仍标 checked-no-issue 而报告正文点名 `sp`，前后不一致；④ PID 抗饱和/NaN/运行中 dir/encdir/cpr 等旧基准仍未提；⑤ 上一轮遗留的 `.review-scratch-triage.json`、旧 `build-ledger.mjs`/`disp.json` 仍在 workspace，被本轮读取干扰。

### v7.14 改动（SKILL.md + triage.mjs + focus.js + tests + README 一处功能说明）
- **触发列表证据规则**（SKILL Evidence rules）：finding 的触发列表只能列实际追到坏状态的命令/调用者，不得按同类命名补兄弟命令；要逐个看 handler —— 循环处理所有实例（清掉全部逐实例 flag）的 helper 不共享单实例 bug。报告点名为触发点的函数不得在 triage/ledger 同一缺陷上同时标 `checked-no-issue`；给形状示例（all-channel command 不触发 single-channel gate），无项目白名单。
- **triage 新增 E. Mode-switch cleanup clues**：状态复位类 callee（tokens: coast/stop/clear/reset/disable/zero/off）被名字像单通道/模式切换 helper（tokens: solo/single/manual/mode/channel/open/openloop/override/direct）的调用者调用时给出线索；真实工程跑出 2 条：`wheel_coast <- solo_open_duty`、`wheel_clear <- solo_speed`，正好覆盖上轮漏报的 `solo_open_duty` 线索。SKILL 的 Mode-switch stale state sweep 要求把每条 E 当作 worklist 项，检查 helper 是否清掉其他模式消费的 target/step/积分器状态。
- **成本纪律**（SKILL Budget discipline）：第 1 步只加载 `code-review` 技能（不要把别的技能/大列表/大读取合批进首个调用，超大输出会被持久化/截断而丢文本）；prep（triage + ledger 骨架 + 2-3 批大并行读）目标 ≤~10 步；先收敛候选并跑 DISPROVE，再一次性分配最终 finding id，最终 ledger 只写一次、verify-quotes 只跑一次（仅当 ledger 真变了才重跑）；忽略并覆盖上一轮遗留的 `.review-scratch/ledger.json`/`.review-scratch-triage.json`，不得把旧 scratch/ledger 当提示读。
- **DSH 0.3.0-rc.4 适配**：`focus.js` 的 `DENY_TOOLS` 增加 rc.4 新可选工具 `plugin_market`、`session_send_message`（默认关闭，但开启实验包后会漏进 Coding 的 SDK）；`test/focus.test.mjs` 断言同步扩到这两个名字。
- 测试：`review-skill.test` 新增 15 条 v7.14 断言（单技能首步/prep ≤~10 步/旧 scratch 忽略/DISPROVE 后再定 id/触发列表规则/all-instance 反例/不得与 checked-no-issue 矛盾/E 线索与 footer）；`triage.test` 新增 1 个 E 线索夹具测试；`node --test --test-isolation=none test/` → **57/57**。
- README 同步 triage 的 E 说明；未改 persona（4,491）/profile/其它预设，未重启；**v7.14 效果待真实重跑验证**（重点看：误报是否保持为 0、P2-4 是否只列 duty/sp/step、E 线索是否让 `solo_open_duty` 命中、步数/耗时/总 token 是否下降、Guard 表与 id 是否继续一致）。

### DSH 0.3.0-rc.4 调研（当前安装版本）
- 版本：`D:/deepseek/resources/app.asar/dsh/node_modules/@deepseek-ai/dsh/package.json` = `0.3.0-rc.4`。官方 release 说明（github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4）只列 1 项用户可见改动：执行 Bash 时可省略 `description`（PR #10729 backport）；社区资料显示 npm dist-tags 仍 latest=rc.3 / next=rc.4。与 coding-token 无破坏性变更，`engines.dsh ^0.3.0-rc.2` 仍覆盖。
- 已采纳：rc.4 新增可选工具 `session_send_message`（docs/user/session-control.zh.md，Web profile 的 session-control overlay）与 `plugin_market`（docs/user/guide/plugin-market.zh.md，打开实验性「自定义插件索引」+ Creator 模式时出现）；默认关闭，但开启后会进入 Coding 的继承工具面，已加入 `DENY_TOOLS` 并加测试。
- 可借鉴候选（未实施，留待需要时）：① 官方 `@deepseek-ai/dsh-token-meter`（docs/README）：`ctx.tokenMeter` 提供 `tokenUsage` / `contextPressure` / `contextBreakdown` 投影，字段 `uncachedInputTokens`/`outputTokens`/`cacheReadTokens`/`cacheWriteTokens`；按尝试计费（最终 assistant-message 替换同次流式样本，`llm/retry-started` 开启新计费尝试）。我们的 `codingTokens` 已覆盖 input/output/cacheRead/cacheWrite/reasoning，但可对齐该口径并增加上下文压力/占用展示。② rc.4 的插件索引格式（guide/plugin-market.zh.md）支持 LocalizedText title/description、SVG/PNG/JPEG/WebP 图标（≤32KiB 或 https URL）、git source 用 40 位 commit SHA + engines.dsh；参考生成器只收录 `private` 非 true 且声明 `dsh.bundle` 的 Git 仓库——我们的包现已满足（非 private、dsh.bundle、icon.svg），若要自建索引或进实验性「发现」可生成 index.json。③ `dsh-skill-filesystem` 支持 SKILL frontmatter 可选 `whenToUse`/`metadata`/`disable-model-invocation`/`user-invocable`，目前 code-review 只用 name/description，可按需补 `whenToUse`。④ `dsh-compaction-tool-result-pruner` 文档字段仍为 thresholdChars/headChars/tailChars，我们的 4096/2048/512 配置兼容，无需改。⑤ GitHub review webhook（guide/github-review.zh.md）的只读 PR 评审边界（禁改文件/分支/PR/GitHub 状态）可借鉴到未来自动审查；本次不接入 webhook。
- 调研依据：安装包内 docs/user 与各官方包 README、官方 release 页、npm registry；未改 DSH profile/其它预设/persona。

## 2026-12-18 V7.14 实测（session-be599eb6）+ v7.15

### V7.14 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 6.74 min（404.3 s）；44 步；输出 71,079；input 109,490；cacheRead 3,222,784；总 3,403,353；isError 0；reads 63 次；7 个 >3k 输出步共 55,880（78.6%）。对比 v7.13：墙钟 −7.7%、输出 −9.8%、总 token −11.9%，但步数 43→44（仍超 ≤40）、reads 28→63。
- 合规最终态：ledger 15,859 字节、无 BOM；findings 3（P1-1、P2-1、P2-2）；triage 82 行 = 表头 + A4/B29/C48，79 条 checked + 2 条 finding；guards 6 行；findings/triage/guards/报告 id 一致、无悬空引用；verify-quotes 初稿 5/5（#478）→ 终稿 3/3（#498）实跑 exit 0；报告正文有 6 行 Guard 表、coverage summary；可见正文 5,289 字。
- 纪律失败：第 1 步仍 `Promise.all([skill, glob])`（CALL#16）；`main.c` 被拆成多段 200 行顺序读（#173–#246），prep 延续到约第 21 步，远超 ≤10；先写 5 条 findings 并 verify，再删 2 条重编号再 verify，违反“先 DISPROVE 再定稿”。旧 scratch 已清空，本轮未读旧台账。
- 正确性：命中 TX 绕过 P2-2、PWM 预装载 P2-1、HardFault/Error_Handler P1-1（真 bug，但从前两轮 P2 升到 P1，偏重）；mpu6050×4 恢复为契约建议；`uart_printf` 截断未再误报；初稿 I2C/SysTick 注释漂移经复核自我反证删除（好）。**回退**：非锁存 fault 下单轮 `duty/sp/step` 回 OK 却被门控全停——推理 #270 已完整发现、#492 再次确认，却以 all-stop 策略注释视为 accepted design 豁免，最终报告/ledger 无此 finding，guard 表反把 fault gate 标 checked-no-issue（v7.12/v7.13 曾命中）。`solo_open_duty` 旧 target/step：推理 #270/#284 逐条追所有离开 open-loop 的路径（`sp`/`step`→`solo_speed`→`wheel_clear`、`spall` 逐个 `set_speed`、`vel`→`all_enable`、`en 1`→`wheel_reset`），认为不可达而未立项 → 据此修订基准。PID 抗饱和/NaN/运行中 dir/encdir/cpr 仍未提。无新造误报。

### v7.15 改动（SKILL.md + triage.mjs footer + tests + docs）
- **修 accepted-design 豁免**：Global gate sweep / Bypass pass / Evidence rules 三处写明——描述门控/重试策略的注释（'hold the stop for as long as ANY wheel is faulted'、'do not wash away another wheel's fault'）只解释门控为何保持，**不构成**对“命令回 OK 后静默不执行”的认可；只要单实例 handler 设置 enable/target 且回 OK、下一拍被门控撤销，一律列 finding（通常 P2），即使存在这类策略注释。Accepted-design 只有在注释/帮助文本/文档明确写出回显/接受语义（如 'OK is returned even though the motion may be skipped while another wheel is faulted'）时才成立；禁止把策略注释拉伸成豁免。triage footer 同步提醒。
- **成本纪律硬格式**：首步为单个 skill load，**不做任何别的事**（禁止 Promise.all 夹 glob/pwsh/grep/read）；整文件按 ≤400 行切 2–3 块放同一 Promise.all 并行读，单次 inspect 文本 ≤~15k 字符；若结果被持久化/截断，把同一批改 ≤250 行在**一次调用**里重试，**禁止退化成每步一段的 200 行顺序读**；目标：triage + ledger 骨架 + 全部源码读完在 ≤~10 步；候选只留在 notes/scratch，DISPROVE 完成前不写 `ledger.findings`，禁止草稿 verify→删/重编号→再 verify。
- **严重度口径**：P0 = 正常输入/常规操作可达的数据丢失或确定性崩溃/不安全驱动；P1 = 正常使用会碰到的明确可达重大安全/功能失效；P2 = 次级/错误/边路径上的真实缺陷、健壮性/加固缺口、低危可观察不一致。仅 CPU fault 路径触发且由独立看门狗（IWDG）兜底的 HardFault/MemManage/BusFault/UsageFault/Error_Handler 默认 **P2**，除非审阅证明正常输入可达或复位前确定性安全失效；严重度跨轮保持稳定，除非可达性有新证据。
- **Mode-switch stale state**：若逐条追完所有离开路径证明其他模式总会先清/重写旧状态，则不立项，并在 checked-no-issue 写清所追路径（与 `solo_open_duty` 基准修订一致）。
- **基准修订**：docs/CHANGELOG.md、VERIFICATION.md 的“已知真 bug 基准”移除 `solo_open_duty` 不清旧 target/step，降级为“需先证明可达性的候选”，不得再因不报此项判漏报。
- 测试：review-skill.test 新增 20 条 v7.15 断言；`node --test --test-isolation=none test/` → **57/57**。
- 未改 persona（4,491）/focus.js/README/profile，未重启；**v7.15 效果待真实重跑验证**（重点看：非锁存 fault 单轮回 OK 不动是否恢复命中、I2C 误报是否仍能被反证、首步是否只加载技能、源码是否 2–3 批并行读完、prep 是否 ≤~10 步、ledger 是否一次定稿、verify 是否只跑一次、HardFault 是否回到 P2、总步数是否 ≤40）。

## 2026-12-18 V7.15 实测（session-81d8e8c9）+ v7.16：回退 v7.13 规则 + 大审查分治/独立反证 + 机械 ledger 校验

### V7.15 实测（workbuddy / deepseek-v4.1-flash / low，maxTokens 32768）
- 6.80 min（408.0 s）；37 步（首次 ≤40）；输出 81,867；input 101,971；cacheRead 2,340,608；总 2,524,446（较 v7.14 −25.8%，较 v7.13 −34.7%）；isError 0；skill 6 / glob 7 / pwsh 17 / read 38；8 个 >3k 输出步共 75,316（92.0%）。仍高于 v7.10 的 3.98 min / 35.7k 输出。
- 成本硬格式未执行：首步仍 `Promise.all([skill code-review, skill stm32-workflow, glob])` 输出 53,648 被截断，又分 3 次重读 code-review + 1 次 stm32；`main.c` 5 次 480 行顺序读（20–23k/次），prep 约 22 步；read 38。候选未提前入 ledger，终稿一次写入（#348）、verify 只跑一次（#365，4/4 pass exit0）。
- ledger 合规漏洞：磁盘 ledger 5,937 字节，triage 83 行 = 表头 `A=4 B=29 C=49` + 82 条，但 82 条全是 `A|name||` 空 disposition/空 reason；#348 写入脚本用 `parts.length===3` 判骨架行（实际 4 段），映射的 82 条理由一条未写回；报告却写 `A=4/4 B=29/29 C=49/49 dispositioned`、「全部处置理由已写入 ledger」—— 不实。guards 11 行与正文一致但含错误豁免。
- 正确性（4 条 P2 仅 1 条真）：P2-1「锁存后全零只应答不动作、其他轮继续旧命令」不成立（`fault_stop_all()` main.c:455-466 停全车清零，control_tick 每 fault tick 调用；零速确认是显式设计 main.c:1654-1659）；P2-2 HardFault/MemManage/BusFault/UsageFault/Error_Handler 未先停执行器成立（P2 合适）；P2-3「solo_open_duty 残留 target/step」不成立（离开 open-loop 的路径 `wheel_clear`/`wheel_reset`/`solo_speed`/`all_enable`/`spall` 均清或重写，v7.14 已判不可达）；P2-4「超速 PI 饱和积分反向制动」不成立（pid.c:59-61 同向饱和禁积分，负 duty 是双向环正常制动）。漏报：TX 绕过被 guard 表写成 "intentional separate channel"（实际同一 huart1 uart_write→HAL_UART_Transmit）；PWM 预装载仅在建议 #2 未编号；非锁存 fault 下单轮 duty/sp/step 回 OK 不动再次缺席；I2C/SysTick/uart_printf 误报未再出现（好）；真交叉编译 `arm-none-eabi-gcc -Wall -Wextra` 报告通过（未独立重跑）。
- 结论：规则越叠越多后模型在反证/接受设计/触发列表间摇摆（v7.13 最稳：4 条全有效；v7.14 漏 1 真；v7.15 3 条假 P2 + 丢 2 真 + 空处置虚报）。决定回退 v7.14/v7.15 叠加规则到 v7.13 基线，转向「分治 + 独立反证 + 机械校验」。

### v7.16 改动（SKILL.md 回退到 v7.13 基线 + 大审查 divide-and-verify + check-ledger.mjs）
- **回退**：SKILL.md 恢复为 v7.13 内容（commit 2438936 快照）后只做 v7.16 增量；移除了 v7.14 的触发列表长段/成本纪律长段、v7.15 的 accepted-design 强措辞/成本硬格式/严重度大段/基准硬修订；保留 v7.12/v7.13 稳定规则（固定路径、ledger 落盘、coverage summary、Guard 表进正文、稳定 id、verify-quotes 边界、反证与 off-by-one witness、A 组规则、四类 sweep）。保留 `focus.js` rc.4 工具 deny 与 `triage.mjs` E. Mode-switch cleanup clues（新增 E 行说明；footer 回到 v7.13 风格）。
- **按规模路由**：≤~8 文件单模块走 fast path（单 Agent）；≥~12 文件或 ≥6 独立模块强制 divide-and-verify（即使未显式要求 deep）；9–11 文件视是否单模块决定。
- **divide-and-verify 四阶段**：Stage 0 主线程只做 triage+ledger 骨架、按模块/风险切 2–3 个窄域、写清文件/行范围，不深读不预判；Stage 1 用一步并行 spawn AT MOST 2-3 只读 hunter subagent，每域一个窄清单，HARD output cap：仅一个 JSON 数组、无散文、≤5–6 条候选（file/line/quote/claim/trigger/consequence/severity/confidence），只读自己的范围、返回 [] 不凑数；Stage 2 每条候选交给新上下文的独立只读 verifier/skeptic（非提出它的 hunter），拿到候选+相关文件/行范围，任务是逐行追踪触发路径与所有 stop/clean/guard/anti-windup 被调函数，返回 `{verdict:'CONFIRMED'|'REFUTED', reason, corrected_quote, corrected_line}`；每个 verifier 最多 2 条相关候选、≤~6 次工具调用、不得跳过任何编号 finding 的验证；Stage 3 主线程只把 CONFIRMED 写成编号 finding（REFUTED 进 checked-no-issue，UNVERIFIED 进 suggestions 不编号；无存活则如实说），合并去重、分配稳定 id、写 ledger、跑机械门禁，自身推理保持短；跨模块候选也须过 verifier。
- **check-ledger.mjs（新增，零依赖）**：`node ./skills/code-review/check-ledger.mjs <ledger.json>` 校验 findings/triage/guards 结构：triage = `A=<n> B=<n> C=<n>` 表头 + 恰好 A+B+C 条 `group|name|disposition|reason`（4 段、name/disposition/reason 非空、disposition 为 checked-no-issue 或已存在 `finding:<id>` 且计数一致）；findings id 唯一且匹配 `P<数字>-<数字>`、file/line/quote/claim/severity 齐全合法；triage 与 guards 中引用的 finding id 必须存在；通过输出 `ledger: OK (findings N, triage M, guards K)` exit 0，否则列出错误 exit 1。SKILL 要求在 verify-quotes 之前先跑它；对 v7.15 实盘 ledger 实测输出 `ledger: FAIL (164 errors)` exit 1（82 条空 disposition + 82 条空 reason），能拦住该轮「空处置却报全覆盖」。README 功能说明已同步（不写内部日志）。
- 测试：review-skill.test 恢复 v7.13 全部断言 + 新增 32 条 v7.16 分治/反证/路由/check-ledger 断言，并断言 v7.14/v7.15 长规则确已回退；新增 check-ledger.test 5 个用例（有效通过/空处置与空理由/计数与悬空引用/重复 id 与缺字段/畸形行与 BOM）；`node --test --test-isolation=none test/` → **62/62**。
- 未改 persona/profile/其它预设，未重启；**v7.16 效果待真实重跑验证**（重点看：大审查是否真的分治并行、每条候选是否独立反证、是否只报 CONFIRMED、TX 绕过/预装载/非锁存单轮回 OK 是否恢复命中、check-ledger 是否拦住空处置、主+子 agent 的总 token 与墙钟）。

### v7.16 修复（skill frontmatter 回归，session-637eb902 重跑无效）
- **根因**：v7.16 提交 dc3ca7b 的 `skills/code-review/SKILL.md` 在未加引号的 YAML description 纯量里写了 `divide-and-verify: 2-3 narrow ...`，`: ` 被 YAML 当作映射键，js-yaml 报 `bad indentation of a mapping entry (3:376)`；技能加载器拒绝整份 SKILL.md，`code-review` 从会话技能目录消失。
- **重跑现场**：session-637eb902 的 available_skills 仅 13 个、无 `code-review`；模型 A#328 推理自述 “There's no code-review skill in available skills list… We loaded stm32-workflow”。全程工具只有 skill:1（stm32-workflow）/ glob 8 / pwsh 13 / read 28 / grep 13，无 subagent、无 triage.mjs、无 check-ledger.mjs、无 verify-quotes.mjs；`.review-scratch/ledger.json` 仍是上一轮旧文件（12-18 12:31，5,937 字节）。divide-and-verify 完全未被检验。
- **重跑表现（无技能，仅通用审计）**：27 步 / 11.95 min（716.8 s）/ 输出 98,247 / input 136,109 / cacheRead 2,729,472 / 总 2,963,828；7 个大推理步共 87,297（88.9%）；main.c 400 行分块读 7 次；可见报告 7,215 字，按「高/中」列建议、无 P0/P1/P2、无 ledger/coverage/Guard 表/verify。命中：PWM 预装载（高，机理描述正确）、reset 命令未先 all_stop、Error_Handler/HardFault 未停电机且 IWDG 启动晚、`mpu6050_last_*` 4 声明无定义、enc_total 有符号溢出 UB、g_fault_all_stopped 只写不读、`_write` 依赖未定义 `__io_putchar`；新发现 pause/resume 后首拍 RPM 尖峰（`control_loop_resume` 不重同步 `enc_last`，已核成立）、SWD telemetry 先 `seq++` 后写字段的撕裂风险（代码顺序属实）、PID anti-windup 未计 `max_duty_slew` 限幅等。漏：TX 绕过（uart_write 0 次）、非锁存 fault 下单轮 duty/sp/step 回 OK 却被 fault_stop_all 全停、solo_open_duty、四类 sweep/Guard 表/引文校验。抽查未见明显编造的高/中项。
- **修复**：description 改为合法 YAML 纯量 `use divide-and-verify - 2-3 narrow ...`，语义不变；js-yaml 实测 `YAML OK name=code-review descLen=562 keys=name,description`。`test/review-skill.test.mjs` 新增零依赖 `parseSkillFrontmatter()`（只接受 `key: value` 平面标量；拒绝未加引号标量中的 `: ` 或 ` #`、重复 key、未闭合引号）与 1 个回归测试（旧版 `divide-and-verify: 2-3` 写法必须抛错；带引号的 `"x: y"` 允许）；`node --test --test-isolation=none test/` → **63/63**。
- 未改 persona/profile/其它预设/README，未重启；**v7.16 真实效果仍需重跑验证**：重跑前先确认新会话 available_skills 中出现 `code-review`（否则仍是技能未加载，不是工作流效果）；之后重点看 hunter/verifier 是否真实发生、CONFIRMED-only、check-ledger/verify-quotes 实跑、TX 绕过/预装载/非锁存单轮回 OK 命中与主+子 agent 总 token/墙钟。
