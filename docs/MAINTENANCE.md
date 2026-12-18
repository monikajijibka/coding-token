# coding-token 维护评估（2026-12-17）

来源：会话 session-4a8cd7ce-cfea-4385-9fb0-cd430977a3cb（「防范AI代理隐藏Bug留隐患」）的只读审查。本评估把其发现逐条对照当前源码核实后写成；配套任务为「修复统计暗伤 + 红绿回归测试」。

## 一、已确认并修复（本轮，红→绿）

每处先写能复现的回归测试、确认在旧代码上失败，再修复、确认转绿。全套 38/38。

1. **工具调用重复计数（中）— stats.js**
   问题：tool/call（run_code 外层）与 tool/ptc-dispatch（内层）都 toolCalls+1，一次 run_code 含 N 个内层计为 N+1；fan-out 提示（toolCalls/usageCalls>12）反而惩罚 persona 鼓励的合批。
   修复：toolCalls 只计模型可见调用（tool/call）；内层改计新字段 ptcCalls。合批不再误报。
   语义变更：toolCalls=模型可见调用数；ptcCalls=run_code 内层子调用数。stateVersion 保持 3（ptcCalls 为可选字段，旧检查点兼容，viewOf 缺省 0）。
2. **cacheReadTokens:null 误判（低中）— stats.js**
   问题：cacheReported 用 !==undefined，null 被当成已上报→命中率显示 0% 而非 n/a。
   修复：改 typeof==='number'。null→n/a；显式 0 仍算已上报（0%）。
3. **pendingCalls 累积（低）— stats.js**
   问题：调用被中断/永远无结果时条目不清，检查点膨胀。
   修复：turn/end 清空 pendingCalls。
4. **client 注册失败静默（低）— client.js**
   问题：catch 只 console.warn，面板消失且无可见错误，与 No silent success 相悖。
   修复：改 console.error + 声明式降级注释（捕什么/为何不能上抛/失败后行为）；测试断言必须 error 级记录。这是「声明过的降级」，不是吞错。

## 二、结构性风险（仅建议，本轮未实现）

1. **v7 护栏没有强制力（最重要）**。persona 的 No silent success / 红→绿 / 三行交代只是文字提醒，不会自动检查 agent 是否照做，也没有门禁阻止改测试/放宽断言。需诚实承认：构建会话此前「12 条断言真实覆盖」「红绿堵死省力路」的说法过头了——那些断言只是对 YAML 文本做正则，证明「话写进去了」，不证明行为。要真正防暗伤仍需：受保护测试/CI、实现者不能改验收、独立 reviewer、危险 diff 审计。
2. **测试全是假环境**。focus/stats 测试用 fakeCtx/手写事件；宿主升级改了事件字段或回调参数（context.agent、tool/ptc-dispatch 形态）时测试仍会全绿、插件却可能悄悄失效。建议加一条从真实会话日志回放事件的回归测试，或最小集成探针。
3. **硬编码屏蔽清单会随宿主升级静默失效**。focus.js 的 DENY_TOOLS(65)/HIDE_SECTIONS(7) 写死；宿主新增工具/改名不报错，只是 prompt 悄悄变大、省 token 效果变差。建议升级后跑一次 SDK 体积/工具列表对比。
4. **配置与 persona 漂移**。maxOutputTokens/progressEverySteps 可配，但 persona 写死「32,768」「5 silent tool steps」；改配置不改 persona，模型看到的就是错数字。建议文档注明耦合，或让 persona 数字随配置模板化。
5. **cacheHitRate 的 Math.min(1,…) 是防御性死代码**。num() 已把负数归零，cacheRead≤prompt 恒成立，比率到不了 >100%；不是活 bug。可选：改为暴露异常而非静默截断（与「不藏异常」一致）。
6. **历史数据丢失事故**。VERIFICATION.md 记载清理 .virtual-dsh 时 fs.rmSync 顺 node_modules junction 删了源码、靠对话历史重放恢复。教训：源码入库/备份；清理勿递归进含 junction 的目录；恢复后强制重跑全套测试（恢复的代码未必等于当时验证过的版本）。

## 三、未验证 / 限制

- 本轮修复只有单元测试证据（38/38），未在真实会话验证统计口径变化的实际显示效果。
- v7 护栏对真实 Coding 会话的行为约束效果仍未实测。
- 真实 profile 需重启 DSH 后本轮改动才生效。

## 四、验证口径

- node --test --test-isolation=none test/ → 38/38（原 34 + 新增 4 回归）。
- 红→绿：4 个回归测试修复前全失败（exit=1）、修复后全通过（exit=0）。
- 投影保持纯同步/确定性/JSON 安全/检查点+后缀重放（既有 determinism 用例通过）。

## 2026-12-17 结构性加固（依据会话 4a8cd7ce 整改综述）

报告已忠实落盘：docs/AI-CODING-RISKS-REPORT.md（从该会话日志 seq=627 提取原文）。

### 报告 coding-token 清单核对
- 清单 1-4（重复计数 / null 缓存 / pendingCalls / client 静默）：已在 T78 修复（红绿回归）。
- 清单 5（配置漂移 + 硬编码清单）：本轮新增「配置/persona 数字漂移守卫测试」——persona 的 32,768 与 5 须等于 focus.js 默认值。注意：该守卫只保默认值一致；按会话覆盖 config 而不改 persona 仍会漂移，根治需模板化。硬编码 DENY_TOOLS/HIDE_SECTIONS 的升级失效仍属建议（升级后跑 SDK 体积/工具列表对比）。
- 清单 6（测试真实性）：本轮新增「真实会话事件 fixture 回放测试」（test/fixtures/real-events.json + test/real-replay.test.mjs），用宿主真实事件形态回放，断言无重复计数/确定性/JSON 安全/派生指标合理/pendingCalls 不泄漏。较假环境更能抓字段位置漂移；但静态 fixture 要抓「未来宿主升级」仍需升级后重采或加在线集成探针。
- 清单 7（junction 删源事故）：流程教训，本轮未代码化（建议源码入库/备份、清理前解析链接、恢复后重跑全套）。

### 本轮新增测试（全套 42/42）
- config-drift guard（focus.test.mjs）：已负向验证——persona 写 16,384 而默认 32,768 时守卫 FAIL。
- real-session replay ×3（real-replay.test.mjs）：真实 304 事件回放，toolCalls=53=tool/call 数、ptcCalls=131=内层数，无重复计数。

### 仍列为后续可选（未实现）
更广 P0：受保护测试/CI（实现者不能改验收）、diff 风险扫描门禁、独立 reviewer、安全扫描（SAST/SCA/secret）、沙箱最小权限；以及 cacheHitRate Math.min 异常暴露（当前为不可达的防御性死代码）。这些多超出本 bundle，需单独设计。

## 2026-12-17 第三轮（T80，照会话 4a8cd7ce 复核任务书）

- 拆 toolErrors/ptcErrors：toolErrors 只计外层 tool/result 失败，内层 ptc-dispatch 失败计 ptcErrors。回放 toolErrors=4、ptcErrors=21（原混计 25）。viewOf/assertState/formatSummary/client 面板同步；面板/摘要分开显示外层与子调用失败。tools 分工具列表仍合并内外层活动（run_code 记外层、内层工具各自记），按名可区分。
- config-drift 守卫三方比对：persona vs focus.js 默认 vs yml coding-focus.config 实际值，三者不一致即 FAIL（负向验证 yml=16384 会拦）。限制仍在：按会话覆盖 config 而不改 persona 无法静态守卫，需模板化根治。
- client 注册失败：明确为 console-only 降级——用户面板仍静默消失，错误仅 DevTools 控制台可见（console.error）；测试验证实际行为（尝试注册、失败、不抛错、error 级记录）。未做 UI 可见报错（注册失败时 slot 无法可靠挂载，属后续可选）。
- 文档同步：README 统计口径、VERIFICATION 补 T78/T79/T80、本文件。
- 测试 43/43；未重做 T78/T79 四项、未动 cacheHitRate Math.min、未塞正则防作弊进 focus.js。
- 仍未实现（后续可选）：更广 P0（受保护测试/CI、diff 门禁、独立 reviewer、安全扫描、沙箱）、client UI 可见报错、按会话 config 漂移模板化、硬编码清单升级校验、junction 清理规范代码化。

## 2026-12-17 v7.2 审阅协议
- 三会话对比数据表明 Coding 的 93% 耗时为模型生成、集中在 7 个反复 re-derive 的重步；本版扩 Code review 条款为审阅协议（规划+批读+ledger+单次综合；逐文件结论+finding 结构化），persona 上限调至 4500。详见 README/VERIFICATION 的 v7.2 节。
- 待验证：重启后重跑同一截图任务对比墙钟、重步输出 token、报告覆盖与误报。

## 2026-12-17 v7.4 + code-review skill
- v7.3 三条 P0 误报根因＝长推理后终审凭记忆写反（非读不到/非截断）；时长差主要是 provider 吞吐波动。v7.4 删 never re-derive、persona 改准确率核心并指向独立 code-review skill（并行分模块+跨模块+skeptic 证伪+quote 机械校验+ledger）。48/48。详见 README/VERIFICATION v7.4 节。
- 待验证：重启后重跑同一任务，建议同题 3 次 + ground-truth（已知真 bug+已知陷阱），以 P0/P1 误报数与召回率评估，而非报告字数。

## 2026-12-17 委派硬默认
- 四会话 subagent 调用均 0；工具可用，根因是许可式措辞。persona 改 Delegate by DEFAULT+明确触发（>=3文件/广搜/独立模块/full audit 先拆并行子agent）。4483≤4500，48/48。权衡：并行或增总 token 换墙钟/深度；实际自动派需真实会话验证。

## 2026-12-17 v7.5 提速
- v7.4 首跑过度委派：5 子agent 输出 628k + 主线重复深读 + 单账号吞吐摊薄，比串行慢。v7.5 改条件委派（>=12文件/>=6模块才派）、最多2-3、JSON封顶、小任务主线做、不重读/不轮询；skill 同步。4490≤4500，48/48。提速需重跑验证。

## 2026-12-17 v7.6 快且准
- 四版实测：v7.2 最快(8.7min/103k)且召回最好；v7.5 零误报但 ~27min(另33min provider挂起)/320k 且漏 TX绕过、HardFault、非锁存fault；v7.4 过度委派 >15M tok。v7.6 回归默认单agent快审(<=~12文件不派)+高命中检查清单(Guards&bypasses/ISR/寄存器/失败状态机/数值/契约)+廉价quote校验；重型深审可选。4500字，48/48。效果待重启重跑验证。

## 2026-12-17 V7.6 实测 + v7.7
- V7.6 session-a38cd77c：8.7min/108k out/0 误报/11 行文件表；抓到 preload、solo_open_duty、mpu6050×4、syscalls、HardFault、栈、PID、死代码；漏 TX绕过与非锁存fault 拦单轮。v7.2 同速(8.7min)但总token更低(2.50M vs 3.69M)。
- v7.7：skill 加必做 Bypass pass（每个 guard 的全部 caller/writer；全局门控+单实例命令模式；单行 guard 记录）；persona 指向，4491≤4500；48/48。效果待重跑。

## 2026-12-17 V7.7 实测（换模型）+ 多模型对照规范
- session-6c74eda1：deepseek-account/deepseek-flash/low；4.0min/26步/输出47.9k/总2.28M；补回 TX绕过、非锁存fault，抓 PWM预装载；漏 mpu6050×4、solo_open_duty；无假 P0/P1；verify-quotes 9/9；6 次工具错误已恢复。模型/effort 与 v7.2-v7.6 不同，不能单独归因 v7.7。
- 多模型对照表/测试规范/真 bug 基准与已知陷阱已写入 README 与 VERIFICATION。之后调多模型须记录 provider/model/effort 等全配置，固定模型才可比 persona 改动，一次只改一个变量。

## 2026-12-17 v7.8（pstack）
- 用户指明的网上资料是 pstack skills（不是 AI-CODING-RISKS-REPORT）。persona 骨架来自 pstack 的五条原则；本轮按 encode-lessons-in-structure 新增 skills/code-review/triage.mjs（A 声明未实现 / B 多写者 g_* / C 多调用者函数），按 interrogate 在可选深审 skeptic 中用不同 provider/model。
- 真实工程只读试跑：A=4（mpu6050_last_* 4 条）、B=29（g_enabled 7 写者）、C=49（uart_write 2 调用者：uart_printf、telemetry_task）；脚本是提示非结论。SKILL 已接入；测试 53/53；未重跑真实会话。

## 2026-12-17 V7.8 实测 + v7.9
- V7.8 session-4778ef9d（v4.1-flash/low）：9.2min/53步/99.6k out/4.76M，triage 运行成功且 A 组 mpu6050×4 入报告；但主推 P1 I2C CRL RMW 与 TIM6 写 PB0 竞态为误报（TIM6 只写 BSRR/BRR，不碰 CRL），triage C 给出的 uart_write→telemetry_task 被忽略（TX 绕过漏报），HardFault/solo_open_duty 等也漏。
- v7.9：SKILL 加 Triage disposition（每条 A/B/C 必须裁定）、RMW 同寄存器证据门槛、Design-accepted 不算缺陷；triage footer 同步；53/53；效果待重跑。

## 2026-12-17 V7.9 实测 + v7.10
- V7.9 session-f744c5d7（v4.1-flash/low）：17.2min/108步/输出188k/缓存读15.18M/总15.56M；83 read（main.c×35）、61 pwsh、上下文到 206k。结论：不再出假 P1、triage 摘要齐全、抓到预装载+mpu6050×4+P3；TX 绕过仍漏（只查 ISR 没查守卫绕过）；MOTOR_FAULT_ALL_STOP 被 accepted design 豁免。
- v7.10：SKILL 加 HARD BUDGET（≤~40步/≤~120k 输出）、不得重复重读、裁定便宜/仅深查 writer 类 C 项、Bypass 反例（main-loop only != guarded；telemetry_task→uart_write）、accepted design 需明确注释且配置开关不豁免可观察缺陷；triage 尾注同步；53/53；效果待重跑。

## 2026-12-17 V7.10 实测 + v7.11
- V7.10 session-add3a4e7（v4.1-flash/low）：4.0min/37步/输出35.7k/总2.60M（预算达标）；但 triage 没跑成（glob app.asar 失败后静默跳过、无覆盖摘要）；PWM 预装载被判安全（错误：同周期两次 CCR 写 0 被覆盖、旧 compare 到 UEV、旧占空比反加）；main.c 行数写成 2178；漏 mpu6050×4/TX绕过/非锁存fault。
- v7.11：SKILL 写死 triage 工作区路径+glob 兜底+失败须明说并手工 grep；加预装载硬时序规则；HARD BUDGET 不跳过必做项；53/53；效果待重跑。

## 2026-12-17 V7.11 实测 + v7.12
- V7.11 session-5ce2e286（v4.1-flash/low）：7.05min/34步/输出80.9k/总2.87M；triage 成功（19 文件 A4/B29/C48）但报告 0 次提 triage、无逐条裁定/ledger、verify-quotes 未跑；预装载诊断对但置于「复核后无问题」未立 P2；漏 TX 绕过/非锁存 fault 拦单轮/HardFault/solo_open_duty；无假 P0/P1；新 P2-1 不成立；输出增量集中在 3 个长推理步（69.1k，约 4.9min）。
- v7.12：SKILL 加 `.review-scratch/ledger.json` 落盘（triage 1+A+B+C 行）、报告硬字段（编号 findings / triage coverage summary / Guard-bypass table / verify-quotes 实跑结果）、四类机械 source-class sweeps；triage.mjs C 组加 roles 标注 + D Guard-bypass clues（真实工程 D=10，含 uart_write: uart_printf vs telemetry_task）；verify-quotes.mjs 加 UTF-8 BOM 容错（PowerShell 5.1 写 ledger 实测踩到）；测试 55/55；效果待重跑。

## 2026-12-17 V7.12 实测 + v7.13
- V7.12 session-10e9fec8（v4.1-flash/low）：7.08min/41步/输出78.6k/总3.28M；合规落地（ledger 82 行=表头+4+29+48、guards 11、verify-quotes 6/6 实跑 exit0），命中 TX 绕过/预装载/HardFault/Error_Handler/duty 回 OK 不动；无假 P0/P1；1 个新误报（uart_printf 截断）、A 组 mpu6050×4 被无依据理由驳回、solo_open_duty 仍漏；报告正文未贴 Guard 表、finding id 与 ledger 错位；成本与 v7.11 持平（较 v7.10 仍 1.8× 墙钟/2.2× 输出），ledger 生成因 PowerShell UTF-16 多花约 7 步。
- v7.13：SKILL 要求每条编号 finding 反证（含 off-by-one/截断/边界 witness 与 vsnprintf 反例）、写明 verify-quotes 只验引文不验 claim、Triage A 需 grep 事实不得臆测用途、ledger findings 稳定 id 且报告/guards 引用一致、Guard 表必须逐行贴进报告正文；triage.mjs 增 `--ledger <out.json>` 直接写 UTF-8 无 BOM 骨架（buildLedgerSkeleton/writeLedgerSkeleton）；测试 56/56；效果待重跑。

## 2026-12-18 V7.13 实测 + v7.14 + DSH rc.4
- V7.13 session-0bddd07f（v4.1-flash/low）：7.30min/43步/输出78.8k/总3.86M；合规全落地（ledger 82 行、findings P2-1..P2-4、guards 12、verify 终稿 4/4 实跑 exit0、报告正文贴 12 行 Guard 表）；命中 TX 绕过/预装载/PWM/单轮回 OK 不动；uart_printf 截断误报消失，初稿遥测 snprintf 误报经反证删除；无假 P0/P1；瑕疵：P2-4 把 dutyall/spall 误列触发、solo_open_duty 仍漏、set_speed 仍标 checked-no-issue、成本较 v7.12 略升（总 token +17.7%）。
- v7.14：SKILL 加触发列表证据规则（只列追到坏状态的入口；all-instance 循环不共享单实例 bug；报告触发点不得与 ledger checked-no-issue 矛盾）、成本纪律（首步只加载 code-review 技能、prep ≤~10 步、忽略旧 scratch、先 DISPROVE 再定最终 id、verify 只跑一次）、triage 新增 E. Mode-switch cleanup clues（真实工程跑出 wheel_coast<-solo_open_duty、wheel_clear<-solo_speed）、focus.js DENY_TOOLS 增加 rc.4 新可选工具 plugin_market/session_send_message；测试 57/57；效果待重跑。
- DSH rc.4 调研：版本 0.3.0-rc.4，官方 release 仅 Bash description 可选（PR #10729）；可借鉴：token-meter 的 tokenUsage/contextPressure 投影与按尝试计费口径、plugin-market 正式索引格式（git commit SHA、icon≤32KiB、非 private+dsh.bundle 已被我们满足）、skill frontmatter whenToUse、tool-result-pruner 配置兼容、GitHub review 只读边界；已采纳仅为隐藏两个新可选工具。

## 2026-12-18 V7.14 实测 + v7.15
- V7.14 session-be599eb6（v4.1-flash/low）：6.74min/44步/输出71.1k/总3.40M；成本小幅下降（墙钟−7.7%/总token−11.9%）但首步 skill+glob 合批、main.c 200行顺序读、reads 63、先写5条再删2条重编号再verify，纪律失败；最终 ledger 3 findings/guards 6/verify 3/3 合规；命中 TX 绕过/预装载/HardFault；非锁存 fault 单轮回 OK 不动在推理中发现却按 accepted design 豁免（回退），solo_open_duty 推理证明不可达未立项；无新造误报。
- v7.15：SKILL 修 accepted-design 豁免（policy comment 不豁免 OK-without-action）、成本硬格式（首步仅 skill、≤400行分块同一Promise.all、inspect ≤~15k、禁顺序200行、候选不进 ledger 直到 DISPROVE 完成）、严重度口径（IWDG 兜底 CPU fault 默认 P2）、E 不可达不立项；基准文档移除 solo_open_duty 必中项；review-skill +20 断言；57/57；效果待重跑。

## 2026-12-18 V7.15 实测 + v7.16
- V7.15 session-81d8e8c9（v4.1-flash/low）：6.80min/37步/输出81.9k/总2.52M（首次 ≤40 步，总 token 较 v7.14 −25.8%）；但首步仍合批加载 2 技能+glob 截断、main.c 5×480 行顺序读、prep22步；ledger 82 条 triage 处置全空（脚本 split 判断 3 段 vs 实际 4 段）却报 A/B/C 全覆盖；4 条 P2 仅 HardFault/Error_Handler 一条真，P2-1 全零应答、P2-3 solo_open_duty 残留、P2-4 PID 反制动均不成立/不可达；TX 绕过被写成 intentional separate channel、预装载降为建议、非锁存单轮回 OK 不动再次漏。
- v7.16：SKILL 回退到 v7.13 稳定规则集（保留 rc.4 deny 与 triage E 线索），新增大审查 divide-and-verify（≤~8 文件 fast path；≥~12 文件或 ≥6 模块：主线程调度 → 2–3 只读 hunter 并行 JSON 候选 → 每条候选由新上下文独立 verifier 尽力 DISPROVE → 主线程只汇总 CONFIRMED）；新增零依赖 check-ledger.mjs（triage 行数/4 段非空/disposition 合法/finding 引用有效/id 唯一/字段齐全/guards 引用有效；对 v7.15 实盘 ledger 实测 FAIL 164 errors exit1）；README 功能说明同步；测试 62/62；提交推送 main；效果待重跑。

## 2026-12-18 v7.16 修复：skill frontmatter 合法化 + 回归测试
- 回归：dc3ca7b 的 SKILL.md description 含未加引号 `divide-and-verify: `，js-yaml 报 bad indentation of a mapping entry (3:376)，code-review 技能从技能目录消失；session-637eb902（27 步/11.95min/总 2.96M）无技能可用，未走 divide-and-verify/triage/ledger/校验，仅通用审计（命中预装载、reset/fault 未停车、mpu6050_last 4 声明等；漏 TX 绕过、非锁存单轮回 OK）。
- 修复：description 改为 `divide-and-verify - ...` 合法纯量（js-yaml OK name=code-review）；review-skill.test 新增零依赖 parseSkillFrontmatter + 负例回归（拒绝未引号 `: `、` #`、重复 key、未闭合引号）；测试 63/63；待新会话确认技能列表含 code-review 后重跑。
