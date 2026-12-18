# dsh-coding-token

DeepSeek Harness 的编码 Agent 预设与 Token 用量观测插件（bundle，包名 `dsh-coding-token`）。一个插件同时提供：

- **Coding 预设**：专注编码、少走弯路的 Agent 角色与上下文配置；
- **Token 用量观测**：会话投影、会话面板区块与 `/tokens` 命令。

适配的 DeepSeek Harness 版本见 `package.json` 的 `engines.dsh`（`^0.3.0-rc.2`）。

## 功能特性

### Coding 预设（`coding`）

- **专注编码的工具面**：在 Coding 预设内隐藏与编码无关的宿主级工具（如 STM32 固件工具、CUA、时间线、会话历史等），保留 `run_code` 批量调用、文件读写与搜索、`pwsh`（Windows）/ `bash`（其他平台）、子 agent、待办、提问、技能与网络工具。
- **工作纪律 persona**：先定位再精读、最小 diff、改后验证、独立操作合批；按需委派子 agent；结论先行；用红绿验证与三行交代防止“以通过换正确”。
- **上下文与输出预算**：tool-result-pruner 阈值收紧为 `4096 / 2048 / 512` 字符（仅在 compaction 触发时生效）；通过 `agent/request` 钩子为 Coding 请求设置输出上限（默认 `32,768` tokens，包含推理输出）。
- **运行时进度提醒**：连续若干工具步没有可见回复时，注入一条简短提醒，避免长时间静默。
- **内置 `code-review` 技能**：小/中审查（≤~8 文件）走单 Agent 快速流程；大审查（≥~12 文件或 ≥6 个独立模块）走 divide-and-verify：2–3 个只读分区猎人子代理各自在窄上下文产出 JSON 候选，每条候选交给独立新上下文的 verifier 尽力反证，主线程只汇总 CONFIRMED 的 finding。带机械预检（`triage.mjs`）、台账结构门禁（`check-ledger.mjs`）与引文校验（`verify-quotes.mjs`）。

以上改动仅在 `coding` 预设范围内生效，不影响同一 profile 中的其他预设。

### Token 用量观测（`codingTokens`）

- **会话投影 `codingTokens`**：从 `assistant/message` 的 `usage` 累加未缓存输入、输出、缓存读/写、推理 token；工具统计区分模型可见调用（`toolCalls` / `toolErrors`）与 `run_code` 内层 PTC 子调用（`ptcCalls` / `ptcErrors`）；记录 compaction 裁剪次数。
- **派生指标与提示**：prompt tokens、total tokens、cache hit rate，以及低命中率、工具失败、单次响应工具调用过多、结果被裁剪等优化提示。
- **会话面板区块**：显示当前会话的 Token 用量，跟随宿主主题；无数据时自动隐藏。
- **`/tokens` 命令**：不调用模型，直接返回文本摘要。

投影是纯同步、确定性、JSON 安全的，可从持久化检查点加重放后缀重建；观测功能注册在宿主层，对同一 profile 的所有会话生效。

## 环境要求

- DeepSeek Harness `^0.3.0-rc.2`
- Node.js（运行内置技能脚本与单元测试；这些脚本零第三方依赖）

## 安装

安装已发布的 npm 包：

```sh
dsh plugin --profile <profile> add dsh-coding-token
```

也可以从本目录或打包后的 `.tgz` 安装（例如在仓库根目录执行 `npm pack` 后）：

```sh
dsh plugin --profile <profile> add <本目录路径或 .tgz 路径>
```

安装后新开一个会话，在 Agent 预设选择器中选择 **Coding** 即可使用；Token 用量观测会自动启用。

## 使用

### 选择 Coding 预设

新会话默认使用 profile 的预设；选择 **Coding** 后，Agent 将以精简工具面和编码工作纪律运行。预设会按平台自动选用 `pwsh` 或 `bash` 工具。

### Token 用量

- 打开会话的侧边面板，查看 **Token 用量** 区块；
- 在会话中输入 `/tokens` 获取纯文本摘要。

### 内置 `code-review` 技能

技能位于 `skills/code-review/`，在该预设内可被 Agent 自动加载。仓库同时提供三个可独立运行的零依赖脚本（在仓库根目录执行）：

```sh
# C/C++ 机械预检：输出 A–E 候选清单与 guard-bypass / 模式切换线索，可写出 UTF-8 台账骨架
node ./skills/code-review/triage.mjs <src-dir> [<include-dir> ...] [--json] [--ledger <out.json>]

# 校验审查台账结构：triage 处置非空、finding id/引用一致、guards 引用有效
node ./skills/code-review/check-ledger.mjs <ledger.json>

# 校验审查台账中每条 finding 的引文是否在指定行附近逐字存在
node ./skills/code-review/verify-quotes.mjs <ledger.json>
```

- `triage.mjs` 输出**待核实的线索，不是结论**：
  - A：头文件中声明但没有任何定义的函数（契约缺口候选）；
  - B：被两个及以上函数写入的 `g_*` 全局变量（共享状态/门控候选）；
  - C：被两个及以上函数调用的项目函数（低层 writer/门控候选），并标注每个调用者是包装候选还是直接调用；
  - D：writer-like 函数同时存在包装候选调用者与其他调用者（guard 绕过线索）；
  - E：状态复位函数（coast/stop/clear/reset/disable/zero/off）被名字像单通道/模式切换 helper（solo/single/manual/mode/channel/open/override）的调用者调用（模式切换清理线索：检查它是否清掉其他模式消费的状态）。
  - `--ledger <out.json>` 可直接写出 UTF-8（无 BOM）的审查台账骨架：`{findings: [], triage: [...], guards: []}`，其中 `triage` 含 1 行 A/B/C 总数表头 + 每条候选一行 `group|name||` 占位。
- `check-ledger.mjs` 校验台账结构：`triage` 必须是 1 行 `A=.. B=.. C=..` 表头 + 每条 A/B/C 一条 `group|name|disposition|reason`（处置须为 `checked-no-issue` 或已存在的 `finding:<id>`，理由非空），findings 的 `id` 唯一且 `file/line/quote/claim/severity` 齐全，triage 与 guards 引用的 finding 必须存在，行数/计数一致；通过时输出 `ledger: OK (findings N, triage M, guards K)` 并 exit 0，否则列出错误并 exit 1。
- `verify-quotes.mjs` 读取 `ledger.json` 的 `findings` 数组（`{id, file, line, quote, claim, severity}`），检查每条 `quote` 是否在 `line` 附近逐字出现；**它只验证引文存在，不验证技术结论是否成立**。
- 大审查流程中，`SKILL.md` 要求把文件按模块/风险切成 2–3 个窄域交给只读 hunter 子代理，用严格 JSON 返回候选；每条候选由新上下文的独立 verifier 追完整触发路径并尝试证伪，只有 `CONFIRMED` 才进入编号 finding 与台账 `findings`。

## 配置

Coding 预设中的 `coding-focus` 插件支持以下配置（在 `cordis.patch.yml` 的 `preset-coding` → `coding-focus` 行设置）：

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `maxOutputTokens` | 正整数 | `32768` | 对 Coding 预设每个模型请求的 `maxTokens` 封顶；请求自带更小的上限时保留较小值。 |
| `progressEverySteps` | 正整数 | `5` | 连续多少个只有工具调用、没有可见文本的步骤后触发一次进度提醒。 |
| `progressReminder` | 布尔 | `true` | 设为 `false` 关闭运行时进度提醒（不注册监听与上下文）。 |

## 项目结构

| 路径 | 说明 |
|---|---|
| `cordis.patch.yml` | Bundle patch：Coding 预设与根插件接线 |
| `index.js` | Host 端：注册 `codingTokens` 投影与 `/tokens` 命令 |
| `stats.js` | 纯函数：事件折叠、派生指标、文本摘要 |
| `client.js` | Web 客户端：会话面板「Token 用量」区块 |
| `focus.js` | Coding 预设专属层：工具/提示裁剪、输出上限、进度提醒 |
| `locale/` | 插件管理器展示文案（中文/英文） |
| `skills/code-review/` | 内置代码审查技能：`SKILL.md`、`triage.mjs`、`check-ledger.mjs`、`verify-quotes.mjs` |
| `docs/` | 开发与验证记录、维护说明 |
| `test/` | `node:test` 单元测试 |
| `icon.svg` | 插件图标 |

## 开发与测试

```sh
node --test --test-isolation=none test/
```

测试覆盖统计折叠、投影与命令、客户端渲染、focus 配置、审查技能约束以及 `triage` / `check-ledger` / `verify-quotes` 脚本。`skills/code-review/*.mjs` 不依赖任何第三方包，可直接用 `node` 运行。

## 已知局限

- Token 统计只覆盖当前会话已记录的 `assistant/message`；子 agent 消耗的 token 不计入父会话投影。
- 缓存命中率依赖模型适配器上报 `cacheReadTokens`；未上报时显示 `n/a`。
- 不会为统计单独发起模型请求，也不估算货币成本。
- `triage.mjs` 是正则与花括号级的启发式扫描，不是编译器前端：只跟踪 `g_*` 前缀全局变量、只统计 `.c` 中定义的函数、可能包含未参与构建的文件，宏与函数指针可能造成误判；所有输出都需要结合源码核实。
- 大审查的 divide-and-verify 流程依赖宿主提供只读 `subagent` 能力；若当前环境不可用，则回退到单 Agent 快速流程，并在报告中说明未做独立反证/并行分区。
- 进度提醒与输出上限是运行时约束/prompt 约定，不能替代代码审查与实际测试。

## 文档

- [开发与验证记录（CHANGELOG）](docs/CHANGELOG.md)
- [验证记录](docs/VERIFICATION.md)
- [维护说明](docs/MAINTENANCE.md)
