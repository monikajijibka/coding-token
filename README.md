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
