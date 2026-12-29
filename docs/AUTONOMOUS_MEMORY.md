# 全自动记忆设计（Nobody-Memory v0.8）

目标：让 Agent 对一个工程自动积累记忆；用户不需要逐条确认，只需在错误时纠正或删除。设计借鉴“用进废退、间隔重复、再巩固”，但全部规则是可解释的工程启发式。

## 1. 规则与边界

- **证据只来自真实用户消息**：自动提取与睡眠整理都只处理用户话题片段（episodes）；助手输出、模型自己上轮回答、注入提示本身不计为证据，避免自我强化。
- **自动提取先入暂定层**：默认 `autoConfirm:true`；明确提示词（“记住/以后都/约定/必须/禁止/偏好…”）的自动摘取不再作为待确认候选，而是直接创建 `tier:"tentative"` 条目。
- **显式候选仍可逐条确认**：Agent 主动 `propose` 的候选保持 `pending`，或用户设置 `autoConfirm:false` 回到严格的候选确认流。
- **人仍然拥有最终控制**：编辑、纠正、反馈、删除、设置 TTL 都立即生效；`forget`/`reject` 后同一规范化文本不会自动再被记起，除非用户显式 `remember`。

## 2. 记忆等级与强化

每个 active 条目保存：`tier`（暂定/稳定/核心）、`evidenceCount`、`independentSessions[]`、`firstSeenAt`、`lastReinforcedAt`、`origin`（auto/manual/approved/correction/sleep-local/sleep-ai/import/legacy）、`correctionsCount`、`supersedes`、`supersededBy`。

默认晋升阈值（`PROMOTION`，store.js 导出；可测试、可后续配置化）：

| 晋升 | 最少证据数 | 最少独立会话 | 首末证据跨度 |
|---|---:|---:|---:|
| 暂定 → 稳定 | 3 | 2 | ≥ 3 天 |
| 稳定 → 核心 | 8 | 4 | ≥ 14 天 |

同一会话内重复观察会增加 `evidenceCount`，但不会增加独立会话数，也撑不起时间跨度，所以单个会话刷屏不会“刷成永久”。优先注入/排序的层级乘数：暂定 0.65、稳定 1.0、核心 1.35（置顶不受衰减/层级排序影响，直接优先）。

显式 `remember` / `approve` 直接创建为稳定（用户当时已明确确认）；显式重复 `remember` 也会累积证据并可能最终升为核心。`correct` / 面板编辑产生的新内容直接为稳定。

## 3. 纠正、删除、拒绝

- **纠正**（工具 `workspace_memory action=correct` 或面板编辑正文/类型）：
  - `correct`: 旧条目状态改为 `superseded`，记 `supersededBy`；新建/合并为纠正后条目，`origin:"correction"`、`supersedes:旧 id`、初始证据 ≥3、直接稳定。旧文本若与纠正后文本不同，加入墓碑；训练/整理不会再自动学回旧说法。
  - 面板 `update_entry`: 只改正文或 kind 视为纠正（同 id 更新、旧文本墓碑、新条目重置证据跨度并稳定）；只改置顶/标签/范围不触发纠正。
  - 纠正后的新内容可以继续接受自动证据并晋升；已 `superseded` 的旧条目不能再 edit/feedback/correct，只能 delete。
- **删除**（`forget` / 面板删除 / `reject`）：移除条目或拒绝候选，并写入 `tombstones`（仅保存规范化文本的 SHA-256、原因、时间，不保存原文）。自动提取（实时/睡眠/模型整理）在创建前检查墓碑；命中即跳过。用户显式 `remember` 同文会清掉墓碑并覆盖。
- **反馈**：`wrong` → disputed、`outdated` → outdated，不再自动注入；`restore` 恢复 active 并清 TTL；`useful` 提升权重与 uses。`superseded` 不能恢复。
- 墓碑上限 1000 条，超出淘汰最旧；条目上限仍为 500。

## 4. 睡眠整理（第二步）

- **触发**：`turn/end` 后由插件在 `consolidateDelayMs`（默认 1500ms）后异步执行；同工作区串行、运行中再次触发会排队一次；插件卸载时清理定时器；`workspace_memory action=consolidate` 可手动立即执行。
- **批次**：每轮取尚未 `consolidatedAt` 的最多 `consolidateBatchSize`（默认 20）条用户片段，按时间从旧到新处理；未处理完会在延迟后继续下一批（最多每 1s 一批）。
- **本地规则挖掘**：实时阶段没被 `autoExtractedAt` 标记处理过的片段（如历史/迁移片段）会用同一高精度候选规则补做一次，调用 `rememberAuto`；已实时处理过的片段不重复做本地提取。无论是否提取，处理后标记 `consolidatedAt`，下一轮不重复。
- **可选模型提炼**（默认 `consolidateAi:false`，避免隐藏的模型调用/费用）：
  - 设置 `consolidateAi:true`；`consolidateProvider` / `consolidateModel` 为空时读取当前默认模型选择（`agentDefaultModel`）。
  - 使用 DSH 原生 `llm` 服务（`prepareCall` + `stream`），不引入第三方 LLM SDK；模型只返回 `[{text,kind,episodeIds}]`，最多 8 条；每条必须引用输入批次里的至少一个 episode id，否则 store 丢弃（本地证据校验），模型摘要/无引用幻觉不会入库。输入片段标记为不可信数据。
  - 模型失败、超时（`consolidateTimeoutMs` 默认 20s）或返回非 `stop` 结束都不影响本地提取，只在摘要与日志中报告 `aiError`。
  - 新提取的条目标记为暂定（`origin:"sleep-ai"`），不会一跃成为永久；仍按证据/独立会话/跨度晋升。
- **整理后的维护**：刷新全部 active 条目的等级；若 `tentativePruneDays>0`（默认 45 天），低于稳定证据阈值、且距上次强化超过该天数的暂定条目会被删除（不做墓碑，允许将来自动重新学习）；稳定/核心/人工条目不会被自动清理。结果记录在 `data.consolidation`（最近运行、批次、摘要、累计次数）与 `stats.consolidations/autoRemembered/corrections/promotions/autoPruned`。

## 5. 配置（v0.8 新增）

| 字段 | 默认 | 说明 |
|---|---|---|
| `autoConfirm` | `true` | 自动提取直接创建暂定记忆；`false` 回到 pending 候选确认流 |
| `autoConsolidate` | `true` | 回合结束后自动执行睡眠整理（仅在 `autoConfirm:true` 时生效） |
| `consolidateDelayMs` | `1500` | 回合结束到整理的延迟（50–60000ms） |
| `consolidateBatchSize` | `20` | 每轮整理的最多片段数（1–50） |
| `tentativePruneDays` | `45` | 低证据暂定条目多少天后淘汰；0 关闭（≤3650） |
| `consolidateAi` | `false` | 是否启用可选的模型提炼 |
| `consolidateProvider` / `consolidateModel` | `''` | 模型路由；空则用当前默认模型选择 |
| `consolidateTimeoutMs` | `20000` | 模型提炼超时（1000–120000ms） |

## 6. 接口与面板

- 工具新增 `action=correct`（id + 纠正后的 text，可选 kind）与 `action=consolidate`；`remember` 保持显式写入并强化证据；`forget` 反馈删除墓碑。
- v0.8.1 自动优先面板：副标题说明全自动记忆；候选区改名“Agent 提议（等待确认）”且空时整块隐藏；分区顺序为候选（仅存在时）→ 已记条目 → 自动主题 → 术语。自动主题主视图只读展示（标签、id、会话数、自动聚类·无需确认、主题词）；重命名/合并/重建/拆分/移动折叠在“手动整理主题（可选）”的 `<details>` 内，不展开不会出现输入或下拉框——主题聚类与命名本来就是自动的，无需用户确认。
- 条目卡片显示等级徽章（暂定/稳定/核心）、证据条数、独立会话数、来源、人工纠正次数、已被纠正/已过期徽章；编辑表单提示“修改正文或类型会记为人工纠正”；已纠正旧条目只读（可删除）。
- `GET state` 返回条目这些字段及 `workspace.tombstones`/`workspace.consolidation`。

## 7. 定期 AI 自检（v0.9.0）

睡眠整理从新片段提取记忆；定期自检对**已有记忆**做质量审计，二者独立。自检默认关闭（`reviewAi:false`），开启后用 `reviewInterval:weekly|monthly` 选择每周（7 天）或每月（30 天）。首次开启在下个周期到期，也可手动立即运行。

- 到期状态按工作区持久化到 `reviews/<wsp-key>.json`（`nextDueAt`、`lastAttemptAt`/`lastSuccessAt`、错误、最近 12 份报告）；在打开工作区与 `turn/end` 检查，不依赖常驻长定时器。错过周期在下一次活跃时补跑。
- 模型输入最多 120 条活跃记忆的紧凑快照、确定性冲突对、主题和统计；默认不发送原始 episodes。`reviewProvider`/`reviewModel` 为空时依次回退 `consolidateProvider`/`consolidateModel` 和默认模型选择。
- 模型只返回 JSON：`summary`、`findings`（引用真实条目 id）与 `proposals`（`merge`/`correct`/`forget`/`mark_outdated`/`move_topic`）。未知引用被丢弃；建议先进入 `pending`，用户通过 `review_apply` 或面板采纳后才走正常 store 操作，`review_dismiss` 只标记忽略。
- 报告与建议**不注入系统提示、不计入证据、不自动修改记忆**；模型失败只记录 `lastError` 并在至少 6 小时后重试。空工作区只生成空报告、不调用模型。

## 8. 已知限制

- 自动提取的质量取决于高精度规则或可选模型；本地规则仍可能误提/漏提，低证据暂定条目可被用户纠正或自动过期。
- 晋升阈值是启发式，不是统计保证；没有“真实成功率”在线学习。
- 墓碑按规范化文本的精确哈希阻止复发，不能识别语义改写；旧的近似表达仍可能重新出现，需要靠 `conflicts` 或用户再次纠正。
- 可选模型路径目前以模拟 llm 做自动化测试；未在本机用真实模型调用验证（默认关闭以避免意外费用）。
- 面板视觉/交互仍未完成浏览器目视验证。
