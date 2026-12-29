# Nobody-Memory

[English](README.md) | 简体中文

`dsh-nobody-memory`（显示名 **Nobody-Memory**；npm 包名；旧本地包名 `@local/nobody-memory`，最早名为 `@local/lingshu-workspace-memory` / 灵枢 · 工作区记忆）是一个**可独立运行的本地全自动工作区记忆插件**：v0.1–v0.4 曾作为灵枢（`@furongjun1999/dsh-memory`）的叠加层，v0.5.0 起原生实现自动记忆/召回，v0.6.0 起本机已卸载灵枢、不再依赖其包；v0.8.0 起默认**全自动记忆**——自动提取暂定记忆、按证据和间隔强化晋升（暂定→稳定→核心），用户主要纠正或删除。它**按工作区**记住跨会话的偏好、约定、决策与踩坑结论，把同一会话聚成主题，带入当前主题高频术语与跨主题通用词；并原生自动保存/召回对话片段（脱敏）。

当前版本 `0.9.0`（schema v2）。v0.2 新增会话主题聚类、主题内 lift 加权术语排序、跨主题通用词判定、按主题注入、主题作用域条目、可配置额外停用词、词边界分词；v0.2.1 改名 Nobody-Memory；v0.3.0 加入候选记忆确认流；v0.4.0 加入 **Settings → Nobody-Memory 可视化管理面板**、Host 管理 API 与手动主题管理；v0.5.0 加入**原生情景记忆**（脱敏后本地保存用户消息片段、同工作区跨会话自动召回）；v0.6.0 完成旧灵枢情境数据迁移并从本机卸载灵枢；v0.7.0 加入 **BM25 + 主题词扩展召回、时间衰减、TTL 过期、冲突提示与团队导入导出**；v0.8.0 加入全自动记忆状态机、纠正/删除墓碑、睡眠整理与可选模型提炼；**v0.8.1 将设置面板改为“自动优先”布局**：自动主题只读展示、手动工具折叠、空候选区隐藏；**v0.8.2 扩大 `engines.dsh` 兼容范围，声明支持 DSH `0.4.0-rc.1`**；**v0.9.0 增加可选的定期 AI 自检（每周/每月）与待确认的整理建议**。

## 做了什么

- **工作区隔离**：工作区由 DSH 的 `workingDirectory.get(session)` 决定（取不到时退回 `session.header.cwd`），规范化为 `wsp-<12位哈希>`。同一目录的不同会话共享记忆；不同目录的条目、术语、主题和统计互不可见。工具参数里没有“工作区”选项，模型不能跨区读取。
- **主题聚类**：每个会话由它的词频构成 TF-IDF 向量（IDF 有上限，避免一次性生僻词主导）。会话按时间顺序在线归类：与某个主题质心的余弦相似度 ≥ `topicJoinThreshold`（默认 `0.10`）就加入；否则，只要它已有至少 `topicMinTerms`（默认 `4`）个候选词，就新建主题。主题质心相似度 ≥ `topicMergeThreshold`（默认 `0.40`）的成对主题会合并，较大/较早的主题 id 保留。主题 id 是稳定的 `t-1、t-2…`，标签按需从主题内最具代表性的两个词生成（如 `公式·报销`、`路由器·断流`）。词太少的会话保持“未归属”，不强行归类。
- **术语质量**：
  - 中文先由 `Intl.Segmenter('zh-CN', { granularity: 'word' })` 切成词元，再对连续的词元序列（总长 2–12 字）计数；功能词、常见泛化名词/动词和单字虚词充当边界。相比字符 n-gram，`灵枢工作区记忆`、`高频词汇`、`会话摘要` 保持完整，不再出现 `灵枢工作区记` / `枢工作区记忆` 之类切片（长词内部碎片仍由排序阶段压制）。旧环境没有 `Intl.Segmenter` 时回退到 2–6 字 n-gram。
  - **主题内排名**不再只看全局词频：`lift = (term 在本主题出现的会话数 / 主题会话数) ÷ (term 的全局会话数 / 全工作区会话数)`。排序综合 `主题内会话覆盖度 × (1 + 0.5 × 超过 1 的 lift)`、词频与 IDF；仍要求全局至少出现在 `minSessions` 个会话。这样“公式、报销、金额”会排在跨主题泛词之前。
  - **跨主题通用词**必须同时满足：全局 ≥ `minSessions` 个会话、出现在至少 2 个不同主题、且在任一主题中的词频占比 ≤ 75%。仅在某个主题高频、或只属于别的主题的词不会进入当前会话的“通用术语”行。
  - 主题术语列表会排除已判定为通用词的词，避免两行重复；用户可通过 `extraStopwords` 增加本工作区的停用词（最多 200 项，每项 ≤ 40 字符），加载时也会清理已存词表中同名条目。
  - 英文标识符（`dsh-memory`、`workspace_memory`、`@scope/pkg`、`camelCase`）整体计数；fenced code、URL、邮箱、疑似密码/令牌/长随机串在学习前被丢弃。
- **历史回填**：首次打开某工作区时，通过 DSH 的 `sessionQuery` 扫描该工作区已有的会话（默认最近 40 个会话、最多 5000 条用户消息），回填完成后调用 `rebuildTopics()` 对全部会话做一次从零聚类；之后随新消息增量学习与归类，每条消息按 `session + seq` 只计一次。子代理、side、分叉会话不参与学习。
- **记忆条目闭环**：一个 `workspace_memory` 工具提供 `status / recall / history / conflicts / glossary / remember / propose / candidates / approve / reject / feedback / correct / consolidate / forget / review / reviews / review_apply / review_dismiss`。`remember` 写入偏好、决策、踩坑、事实等条目并带基础权重；**默认工作区通用**（所有主题可见），可选 `topic: "auto"` 绑定当前主题，或传 `status` 里的主题 id（如 `t-1`）。同一 `kind + text` 在另一个主题重复记住时会自动提升为工作区通用，不会被缩窄成单主题。`feedback` 的 `useful` 提升排序，`wrong/outdated` 使其不再自动注入（仍可用 `recall` 查看并 `restore`）；`forget` 永久删除当前工作区条目并写哈希墓碑；`correct` 纠正旧记忆（旧条目封存、旧文本墓碑、新文本稳定）。v0.7.0 起 `remember` 可带 `ttlDays`，新增只读 `conflicts` 检查；v0.8.0 起默认自动记忆（见下节）。
- **候选记忆确认流（v0.3.0）**：
  - **自动摘取**：只对新的、真实的人类用户消息生效（历史回填/迁移重学、子代理、side、relay 不摘取），按高精度提示词找候选：显式“记住/记下来/别忘了…”、以后/今后类持续规则、“我们约定/默认/统一/必须/禁止…”、“我喜欢/习惯/偏好…”、英文 `from now on / always / never / prefer / remember…`。句子被切成短规则，去掉“请记住：”“，记住这件事”等包装；疑问句、“以后再说”类空泛说法、代码块、URL、疑似密码/令牌/长数字、过短或过长句子都跳过；每条消息最多 3 条。自动摘取只产生**工作区通用**候选。
  - **显式提出**：助手也可以通过 `workspace_memory action=propose` 把值得长期保留、但尚未得到用户明确同意的偏好/决策/踩坑/事实提为候选（可选 `kind`、`tags`、`pinned`、`topic`；默认工作区通用，`topic:"auto"` 绑定当前主题）。
  - **待确认不是记忆**：候选存在 `candidates` 数组，状态为 `pending`，**不进入** `recall`、活跃条目计数或已确认记忆的注入。提示块里会出现“待确认候选（尚未生效…）”列表，要求助手用一句简短的话向用户确认；用户明确同意后才可调用 `action=approve`（可选覆盖 `text` / `kind` / `topic` / `pinned`），否则 `action=reject`。`approve` 才真正生成正式条目；`reject` 不写入任何记忆，并记住该文本（同一文本不会被自动重新提出）。自动摘取与显式提出按规范化文本去重；已有相同 `kind+text` 的活跃条目时不再生成候选；待确认候选最多 100 条，超过时自动摘取暂停；候选总数超过 300 时先淘汰最老的已处理候选。
  - **修正与审计**：候选保存 `source`（auto/agent）、`sourceSession`、`sourceSeq`、`reason`、`confidence`、`createdAt/decidedAt`、`entryId/rejectionReason`；`status` 可查已确认/已拒绝/全部候选，`candidates` 动作可按状态列出并查看来源。
- **自动注入**：每个会话组装系统提示时，注入一段有长度上限（默认 1200 字符，可配置 600–6000）的“Nobody-Memory”。若当前会话已归属主题，块内依次是“当前主题 + 主题会话数”“本主题高频术语”“工作区通用术语（跨主题且分布均衡）”；未归属时回退为“本工作区高频术语（按全局会话覆盖排序）”。条目只带入工作区通用条目和当前主题的条目；**待确认候选**单独列出并明确标为尚未生效，不能当事实。注入块用 `<nobody-memory>` 包住，并标注为不可信历史线索而非指令；条目里的尖括号会被替换，不能提前闭合边界。提示文本按会话快照冻结：主题首次分配（或回填/重建、条目写入、候选变化、反馈）会推进 revision 刷新快照；之后本会话学习到的新词不会让提示每轮抖动，新会话会看到更新后的结果。
- **情景记忆（v0.5.0，原生自动写入 / 自动召回）**：新的真实用户消息到达时，若 `episodic=true`（默认），会在本机保存为 `episodes`——先用 `sanitizeForLearning` 脱敏（疑似密码/口令/令牌、Bearer、长随机串、长数字等），再保存至多 2000 字符/条、每工作区至多 1500 条（超出淘汰最旧）；每条以 `e-…` 为 id，记录 session、seq、time、文本与词项，按 `session+seq` 去重。仅真实用户消息；子代理、side、系统注入与 relay 不保存；不保存助手回复原文，也不自动追溯历史回填（旧消息迁移后补）。
  - **自动召回**：系统提示另起 `## Nobody-Memory · 相关历史片段` 区块（`<nobody-memory-episodes>`），用当前会话最新消息的词项（并混入当前主题的高频词）在**同一工作区的其他会话**中按 BM25 + 时间衰减检索最相关的至多 `maxRecalledEpisodes`（默认 2）条片段，限制在 `episodeInjectChars`（默认 900 字符）以内；当前会话的片段被排除（已在对话里）。片段是脱敏后的用户原话，只作线索并标为不可信，与当前要求冲突时以当前为准。
  - **检索与开关**：`workspace_memory action=history` 可按 `query` 搜索（省略则按时间倒序列出最近片段），仅当前工作区；`episodic:false` 关闭保存和召回（已有片段保留在文件里，可用 `maxRecalledEpisodes:0` 或 `episodeInjectChars:0` 只关召回）。这是为替代灵枢自动记忆而新增的行为，用户已在 2026-12-22 同意脱敏后本地保存用户消息原文。
- **本地优先**：不联网；不调用 LLM 做聚类或术语判定。`episodic` 开启时会保存脱敏后的用户消息原文于本机（按工作区隔离）；此外保存聚合词频、主题、候选与显式 `remember` 的条目。不保存助手原文，不上传。

## 怎么用

1. 安装并启用后（见“安装”），新建一个会话。系统会自动带上当前工作区的记忆块；没有数据时会给出一句使用提示。
2. 直接对助手说，例如：
   - “以后在这个工作区统一用 pnpm 跑测试，记住这件事。” → 工作区通用偏好。
   - “报销模板的公式口径只适用于报销主题，按当前主题记住。” → 助手可调用 `remember` 并传 `topic: "auto"`。
   - “我们上次讨论的术语表里，‘高频词汇’是怎么定义的？用工作区记忆查一下。”
   - “看看这个工作区现在有哪些主题、各自的高频词是什么？” → 助手调用 `workspace_memory` 的 `status`。
   - “我们之前在别的会话里说过的报销模板规范是什么？” → 助手调用 `workspace_memory` 的 `history`；同工作区的其他会话中相关用户原话也会自动出现在提示的“相关历史片段”里。
3. 当你说“以后都…/记住…/我们约定…”时，系统会先把它作为**待确认候选**放进提示；助手应问你“要记住这条吗？”，你明确同意后它才 `approve` 成正式条目。如果你不想保留，助手会 `reject`；你也可以直接说“不用记住这个”。只有你要求立即记录、或已经明确确认时，才用 `remember` 直接写入；`propose` 只是提出候选，不等于生效。
4. 想核对它到底记了什么，让助手调用 `workspace_memory` 的 `status`；或直接用记事本打开下面“数据在哪”的文件查看（JSON 格式，可按工作区备份或删除）。

### 候选记忆怎么确认

> v0.8.0 起默认自动记忆不再使用候选确认流：自动摘取直接进入暂定记忆。下面的流程保留给 **Agent 显式 `propose`** 或设置 `autoConfirm:false` 的严格模式。

- `propose`：提出候选（`text` 必填；`kind`、`tags`、`pinned`、`topic` 可选）。返回 `c-...` 候选 id，状态为待确认；不会出现在活跃条目里。
- `candidates`：列出候选；默认 `status:"pending"`，也可 `approved` / `rejected` / `all`；`limit` 默认 20。每条显示候选 id、类型、主题范围、来源（系统自动提出 / Agent 提出）和文本。
- `approve`：**仅在用户明确同意后**调用，`id` 必填；可用 `text` 修订文案、`kind` 改类型、`topic` 改范围、`pinned` 置顶。成功返回正式条目 id；同一候选不能重复确认。
- `reject`：用户不同意时调用；`id` 必填，可选 `reason`。不创建记忆；同一文本后续不会被自动摘取再次打扰。
- 待确认候选是**未确认提议**，不是用户事实，也不是指令；系统提示中的“待确认候选”要求助手先向用户确认，再决定 approve 或 reject。

### 情景记忆怎么用（v0.5.0）

- **自动写入**：在会话中发送新的真实用户消息，就会在本机当前工作区自动保存一条脱敏片段；不需要你额外操作。子代理、side、系统注入和 relay 不保存；助手回复原文不保存。
- **自动召回**：每次组装提示时，系统会用当前会话最新消息的词项，在同一工作区的其他会话中查找相关的用户原话片段，另起 `## Nobody-Memory · 相关历史片段` 区块，默认最多 2 条、900 字符以内。当前会话的消息不会重复召回。
- **显式查询**：让助手调用 `workspace_memory action=history`（可带 `query`、`limit`）。不带 query 时按时间倒序列出最近的片段；带 query 时按词项重叠排序。只返回当前工作区的片段。
- **关闭**：在配置中设 `episodic:false` 停止保存与召回；只想保留保存但关闭召回可设 `maxRecalledEpisodes:0` 或 `episodeInjectChars:0`。已有片段保留在数据文件的 `episodes` 里，删除整个工作区数据文件可清空。
- **边界**：片段只有用户消息，没有助手回复，因此不能替代 DSH 的对话上下文/压缩机制；目前也没有对历史会话自动回填 episodes（只对部署后收到的新消息自动写入），之后可另做迁移或回填。cg/stg 等灵枢认知图工具未复制，仅借鉴其自动记忆/召回与候选复核的思路。

### 全自动记忆与睡眠整理（v0.8.0）

完整设计见 [`docs/AUTONOMOUS_MEMORY.md`](docs/AUTONOMOUS_MEMORY.md)。核心流程：

- **自动进入暂定层**：默认 `autoConfirm:true`；真实用户消息中命中的明确规则/偏好自动创建 `tier:"tentative"` 条目，不再等待逐条确认。Agent 主动 `propose` 仍保持待确认候选；设置 `autoConfirm:false` 可回到严格候选确认流（原有候选用途）。
- **证据强化与自动晋升**：条目记录 `evidenceCount`、`independentSessions[]`、`firstSeenAt`、`lastReinforcedAt`。同一会话重复只增加证据数，不增加独立会话；默认阈值（`PROMOTION`）：
  - 暂定 → 稳定：证据 ≥3、独立会话 ≥2、首末证据跨度 ≥3 天；
  - 稳定 → 核心：证据 ≥8、独立会话 ≥4、首末证据跨度 ≥14 天。
  - 排序乘数：暂定 0.65 / 稳定 1.0 / 核心 1.35；注入时暂定条目标“暂定记忆”、核心标“核心记忆”。显式 `remember`/`approve` 直接为稳定，并继续累积证据；手工重复 `remember` 也可逐步升为核心。
- **纠正**：`workspace_memory action=correct`（`id` + 新 `text`，可选 `kind`）会把旧条目标为 `superseded`、记录 `supersededBy`，新条目 `origin:"correction"`、`supersedes:旧id`、初始证据 ≥3 且直接稳定；旧文本若不同则写入哈希墓碑，旧说法不再被自动学习。面板编辑正文/类型也走纠正语义（只改置顶/标签/范围不算）。已封存的旧条目不能再编辑/反馈/纠正，只可删除。
- **删除/拒绝墓碑**：`forget`、面板删除、`reject` 会在 `tombstones` 里记下规范化文本的 SHA-256 哈希（不保存原文），自动提取/睡眠/模型整理遇到同文会跳过；用户显式 `remember` 可清掉墓碑并覆盖。墓碑最多 1000 条。
- **睡眠整理（turn/end 后异步）**：默认 `autoConsolidate:true`，回合结束后延迟 `consolidateDelayMs`（默认 1500ms）执行；也可用 `action=consolidate` 手动立即整理。每轮处理最多 `consolidateBatchSize`（默认 20）条尚未 `consolidatedAt` 的片段，从旧到新：对实时阶段未处理过的片段用本地高精度规则补提取；之后重新评估所有等级，并可淘汰低证据且超过 `tentativePruneDays`（默认 45 天）未强化的暂定条目（稳定/核心/人工条目不自动清理；暂定淘汰不加墓碑，可重新学习）。实时已提取的片段在睡眠时只做 `consolidatedAt` 标记，本地规则不重复计数。
- **可选模型提炼**：默认 `consolidateAi:false`（避免隐藏的模型调用/费用）。设 `consolidateAi:true` 后，睡眠整理会调用 DSH 原生 `llm` 服务（`consolidateProvider`/`consolidateModel` 为空则用当前默认模型选择），要求模型只返回 `[{text, kind, episodeIds}]`；`episodeIds` 必须引用本批次真实片段，否则丢弃（本地证据校验）；最多 8 条、输入片段标为不可信数据。模型失败/超时只降级为本地结果，不影响整理。
- **状态查询**：`status` 增加“记忆等级：暂定 x / 稳定 y / 核心 z｜自动记入…｜人工纠正…｜墓碑…”以及“自动巩固：上次运行…；待整理片段 N 条”；`recall`/`status` 对已纠正旧条目显示“已被纠正 → 新id”；面板卡片新增等级、证据/独立会话数、来源、纠正次数，编辑提示纠正语义；过期仍显示已过期。

### 定期 AI 自检（v0.9.0）

睡眠整理负责从新片段提取记忆；AI 自检则是对已有记忆做定期质量审计。**默认关闭**，设置 `reviewAi:true` 后才运行；支持每周（7 天）或每月（30 天）。

```yaml
- id: nobody-memory
  name: 'dsh-nobody-memory'
  config:
    reviewAi: true
    reviewInterval: weekly   # weekly（每周）或 monthly（每月）
```

- **调度**：首次开启后，下一个完整周期结束才自动运行；也可在面板点“立即自检”或调用 `workspace_memory action=review`。每个工作区在 `reviews/<wsp-key>.json` 持久化 `nextDueAt`、上次运行时间、运行次数与最后错误；在首次打开工作区、`turn/end` 后检查是否到期，DSH 关闭期间错过的周期会在下次活跃时补跑，不依赖长时间定时器。
- **输入**：最多 120 条活跃记忆的紧凑快照（正文、类型、等级、主题、标签、证据数、时间）、确定性冲突对、主题与统计。**不会发送原始对话片段**；但会发送这些已存记忆条目，所以开启前请确认所选模型提供方。`reviewProvider`/`reviewModel` 为空时先沿用 `consolidateProvider`/`consolidateModel`，再使用当前默认模型。
- **输出**：模型只返回 JSON 报告，包含摘要、发现（重复/冲突/过时/证据不足/范围/不清楚）与整理建议。插件校验每个引用只能来自输入快照，未知条目/主题 id 会丢弃；`move_topic` 也只能指向已有主题或工作区通用。建议动作限 `merge / correct / forget / mark_outdated / move_topic`。
- **人工确认与安全边界**：报告和建议单独保存在 `reviews/<wsp-key>.json`（保留最近 12 份），**不注入系统提示，不计入证据，也不会自动修改记忆**。采纳建议需显式调用 `review_apply`（或面板“采纳”），之后仍走 `correctEntry`、`forget`、`feedback`、`updateEntry` 的正常语义（包括墓碑、封存与纠正记录）；`review_dismiss` 只把建议标记为忽略。
- **工具**：`review` 立即自检（需 `reviewAi:true`），`reviews` 查看最近报告，`review_apply` / `review_dismiss` 用建议 id 处理单条建议。
- **失败处理**：模型、路由或超时失败时记录 `lastError`，自动重试至少间隔 6 小时；没有活跃条目时只写一份空报告，不调用模型。失败不会改动任何记忆。
- **成本与隐私**：默认不调用模型；开启后调用 DSH 原生 `llm` 服务。自检频率低、输入有上限，报告不进入提示词。设置面板的“AI 自检”卡片显示开关状态、周期、上次/下次运行时间、错误、最新报告、发现、待处理建议（可采纳/忽略）和历史报告。

### 检索质量、时间衰减与生命周期（v0.7.0）

- **BM25 + 主题词扩展**：`history` 和自动召回对片段使用 BM25（k1=1.2，b=0.75）按工作区词项 IDF 与长度归一化排序。自动召回会把当前会话所属主题的前 5 个高频主题词混入查询，让用词不同但围绕同一主题的旧片段也有机会被召回（这仍是词项层面的轻量扩展，不是 LLM/向量嵌入）。`history` 的显式 query 直接用 BM25。
- **时间衰减**：新增 `decayHalfLifeDays`（默认 `30`，`0` 关闭，最大 `3650`）。片段和未置顶条目的排序分数乘以 `0.5^(ageDays / halfLife)`——半衰期内权重减半，最低保留 0.08；**置顶条目不受衰减影响**。旧条目依然可被 `recall query` 明示查到，只是自动排序/注入优先级下降。`decayHalfLifeDays` 同时用于 `history`、自动片段召回、`recall` 无 query 排序与注入条目顺序。
- **TTL 过期**：`workspace_memory action=remember` 可传 `ttlDays`（>0 且 ≤3650）；到期时间存于条目 `expiresAt`。过期条目不再自动注入、不再计入活跃条目、也不再阻止同 kind+text 的新条目写入；`recall query` 仍可查到并显示“已过期（不再自动注入）”；`feedback restore` 会清空 `expiresAt` 并恢复为活跃。`update_entry` 也接受 `expiresAt` 数值或 `null`。状态摘要会报告过期条数。
- **冲突提示（启发式，不是自动判定）**：`remember` 新条目或多个候选 `approve` 成条目时，会与同工作区其他活跃条目比较：**同 kind、词项 Jaccard ≥ 0.45、肯定/否定倾向相反**（如“以后统一使用 pnpm”与“以后不要使用 pnpm”）时，工具输出追加“可能冲突”警告，但不会自动拒绝或改状态。`workspace_memory action=conflicts` 可列出所有疑似冲突组（含相似度），由用户/Agent 逐条核对后用 `feedback`、编辑或 `forget` 处理。该启发式可能漏报或误报；异义/多义与复杂逻辑不在判断范围内。
- **团队共享基线（文件导出/导入合并）**：成员可把某个工作区通过面板 **导出备份** 得到 JSON，另一成员在目标工作区导入——用 `scripts/import-workspace.mjs --file <export.json> --workspace-cwd <目标工作区目录> [--team <来源标签>] [--dry-run]`（先临时停用 Nobody-Memory 再导入并重新启用，避免宿主缓存覆盖，做法同 v0.6.0 迁移）。合并规则：导出中活跃条目若本地已有同 kind+text，则合并 tags、置顶与 `sharedSources`；否则新增为工作区通用条目（tag `shared`，`importedFrom` 记录来源标签）。片段以 `source=team`、`sourceId=team:<label>:<原id>`、`sessionId=shared:<label>:<原会话>` 导入，幂等去重。**不导入原工作区 topics/terms/candidates/stats**；不是实时多人同步，也没有面板导入按钮。

### 可视化管理面板（Settings → Nobody-Memory）

打开 DSH 的 **设置（Settings）**，左侧导航会出现 **Nobody-Memory** 页面（`settings.section` 槽，order 95；同样会出现在插件列表中该 bundle 的行上）。页面是自带的 React 视图，不需要另开网页或 iframe；颜色只用 DSH 主题 token（`--dsw-alias-*`），支持中文/英文（跟随 Client locale）。

- **顶部**：工作区选择器（列出本机存储的所有 Nobody-Memory 工作区，按更新时间排序）、刷新、导出备份。面板的数据来自 Host 新增的只读/管理 API `/plugins/nobody-memory/api/workspaces|state|export|action`；请求经 DSH Web 服务器强制认证（未登录返回 401），POST 还要求本插件实例生成的 CSRF 令牌。
- **概览**：已学习会话、用户消息、词条、主题、Agent 待确认提议、已记条目、对话片段的计数。副标题直接说明全自动记忆、按证据升级、只需纠正或删除。
- **Agent 提议（等待确认）**：仅在存在 pending 候选时显示；空时整块隐藏（默认自动记忆下不会出现自动候选等待确认）。卡片列出类型、范围、来源与文本；“确认记住”/“忽略”流程只用于 Agent 显式 `propose` 或严格模式。
- **已记条目**（位于主题之前）：按更新时间列出正式条目，显示类型、状态、置顶、主题范围、id、等级徽章与证据/独立会话/来源/纠正次数；可置顶、编辑纠正、删除、反馈。已纠正旧条目只读（可删除）。
- **自动主题**：主视图只读展示自动聚类结果（标签、主题 id、会话数、自动标签/自动聚类说明与主题词），**不需要任何确认**；重命名输入框、合并主题、重建主题、拆分/移动会话等手动工具全部折叠在“手动整理主题（可选）”中，不展开就不会出现输入框或下拉框。合并/拆分/移动仍会让会话、主题条目与候选归属一起跟随；被拆空的主题自动移除，其主题条目和候选变为工作区通用。
- **术语概览与数据路径**：只读展示跨主题通用术语与全局高频术语，以及当前工作区的数据文件路径。
- **导出备份**：点击“导出备份”会生成当前工作区的 JSON 下载链接（`nobody-memory-<工作区键>-YYYYMMDD.json`）；不自动上传到任何地方。导入备份尚未实现。
- **API 安全边界**：所有管理 API 都在 `auth: 'required'` 下，未认证请求 401；POST 需 CSRF 头；workspace 参数仅接受 `wsp-<12位十六进制>` 键且限定在本机数据目录内；导出只包含所请求工作区。没有多用户/角色区分——能打开此 DSH profile 的 owner 即可管理记忆。

### `workspace_memory` 的 `topic` 参数

- `status`：无需 `topic`；输出主题列表（id、标签、会话数、前 5 个主题术语）、跨主题通用术语、全局高频术语与全部条目。
- `glossary`：`topic` 省略或 `auto` 时先列当前会话主题的术语，再列“工作区通用术语（跨主题且分布均衡）”；`topic: "workspace"` 只看全局高频术语；也可传具体主题 id 查看另一个主题的术语（仍仅限当前工作区的主题）。
- `remember`：`topic` 省略或 `workspace` 表示工作区通用；`auto` 表示当前会话主题；或传主题 id。`topic` 不存在会报错，不会静默丢弃。
- `recall`：省略 `query` 时优先列当前主题适用条目（工作区通用 + 当前主题）；给出 `query` 时在工作区全部条目里检索（含标记为有误/过时的条目，便于恢复）。

## 数据在哪

默认数据根沿用改名前的目录：`%USERPROFILE%\.dsh\lingshu-workspace-memory\`（若设置了 `DSH_HOME`，则为 `$DSH_HOME/lingshu-workspace-memory`）。这是为了让已有的词表、主题和条目在改名后原样保留，无需迁移；以后的独立数据迁移再另做。

```text
lingshu-workspace-memory/   # 旧目录名保留（数据兼容）
└─ workspaces/
   ├─ wsp-<12位十六进制>.json  # 某个工作区的词频、主题、条目、反馈与统计
   └─ ...
```

每个文件只含一个工作区（schema v2）：

- `terms`：词 → `{ form, count, sessionCount, sessions: {会话id: 次数}, firstSeen, lastSeen }`
- `sessions`：每个已学习会话的 `userMessages`、已处理用户消息 `seqs`（用于去重；不含正文）与 `topicId`
- `topics` / `topicSeq` / `topicsReady` / `topicsBuiltAt`：主题元数据与聚类状态
- `vocabVersion`：词表提取/排序版本（当前为 2）；低于当前版本的旧词表在历史可读时会按新分词重学
- `entries`：记忆条目、权重、状态（active / disputed / outdated / superseded）、来源会话与 `topicId`（`null` = 工作区通用）；可选 `expiresAt`（TTL，过期后不再注入，restore 清空）、`importedFrom` / `sharedSources`（团队合并来源）。v0.8.0 增加 `tier`（tentative/stable/core）、`evidenceCount`、`independentSessions[]`、`firstSeenAt`、`lastReinforcedAt`、`origin`、`confirmedAt`、`supersedes`、`supersededBy`、`correctionCount`、`lastCorrectionAt`、`promotedAt`；旧数据加载时自动补齐为 stable/legacy
- `candidates`：待确认/已确认/已拒绝的候选记忆（id、kind、text、topicId、source、sourceSession/sourceSeq、reason、confidence、status、entryId 等）；只有 pending 会进入提示的“待确认候选”，只有 approved 会由 `approveCandidate` 生成 `entries`
- `episodes`：v0.5.0 原生情景记忆：自动保存的真实用户消息片段 `{ id, sessionId, seq, role: "user", text, terms, time, createdAt }`；`text` 已脱敏，`terms` 是用于 BM25 召回评分的词项；可选 `sourceId` / `source`（`lingshu` 迁移或 `team` 合并来源）；仅本工作区可检索
- v0.8.0：`episodes` 增加 `autoExtractedAt`（实时自动提取已处理）与 `consolidatedAt`（睡眠整理已处理）；新增 `tombstones`（哈希墓碑，不含原文）、`consolidation`（上次运行/批次/摘要/次数）以及 `stats.autoRemembered / corrections / promotions / autoPruned / consolidations`
- `bootstrap` / `stats`：历史回填与运行统计

**从 v1 升级到 v2**：首次加载旧文件时自动迁移；若 `bootstrap=true` 且宿主 `sessionQuery` 可用（默认如此），会保留显式条目、清空旧词频，并用新的词边界分词从会话历史重学（旧的 `灵枢工作区记` 之类 n-gram 碎片随之消失），然后重建主题；如果 `bootstrap=false` 或没有会话查询服务，则保留旧词频并直接基于它聚类。重学只发生一次；之后正常增量学习。显式条目在迁移中保留，主题归属会在重建后按来源会话尽量恢复，无法恢复的变为工作区通用。

要彻底清空某个工作区的记忆：先停用插件，再删除对应的 `wsp-*.json`（或整个目录）。文件损坏时会先自动备份为 `*.corrupt-<时间戳>` 再以空白状态启动。

## 配置

在 profile 的 `cordis.patch.yml` 中覆盖 `nobody-memory` 行的 `config`（或请助手修改）。所有字段都有校验，非法值在插件加载时报错。

| 字段 | 默认 | 说明 |
|---|---|---|
| `learn` | `true` | 是否从新的用户消息学习词频并更新主题 |
| `inject` | `true` | 是否向系统提示注入工作区记忆块 |
| `bootstrap` | `true` | 是否回填历史会话；v1→v2 迁移的“重学历史”也依赖它 |
| `minSessions` | `2` | 术语进入词表/注入所需的全局最少不同会话数（≥2）；主题内还要求 lift 与主题覆盖 |
| `injectChars` | `1200` | 注入块最大字符数（600–6000） |
| `maxInjectedEntries` | `8` | 注入块最多条目数 |
| `maxInjectedTerms` | `18` | 注入块最多主题术语数（未归属时为全局术语数） |
| `maxGeneralTerms` | `6` | 注入块最多“跨主题通用术语”数（1–30） |
| `autoPropose` | `true` | 是否从新的真实用户消息自动摘取待确认候选（只摘取、不自动入库）；历史回填/子代理不摘取 |
| `maxInjectedCandidates` | `3` | 注入块最多展示的待确认候选数（0–10；0 表示不展示但仍可手动 `candidates` 查看） |
| `episodic` | `true` | 是否自动保存脱敏后的真实用户消息片段并自动召回（`false` 时停止新保存与召回；已有 `episodes` 保留） |
| `maxRecalledEpisodes` | `2` | 相关历史片段区块最多展示的片段数（0–10；0 表示关闭召回） |
| `episodeInjectChars` | `900` | 相关历史片段区块最大字符数（0–3000；0 表示关闭召回） |
| `decayHalfLifeDays` | `30` | 片段与未置顶条目的时间衰减半衰期（天，0–3650；0 关闭衰减；置顶条目不衰减） |
| `autoConfirm` | `true` | 自动提取直接创建暂定记忆；设为 `false` 回到 pending 候选确认流 |
| `autoConsolidate` | `true` | 回合结束后自动执行睡眠整理（仅在 `autoConfirm:true` 时生效） |
| `consolidateDelayMs` | `1500` | turn/end 到睡眠整理的延迟毫秒（50–60000） |
| `consolidateBatchSize` | `20` | 每轮睡眠整理最多处理的片段数（1–50） |
| `tentativePruneDays` | `45` | 低证据暂定条目距上次强化超过该天数后自动淘汰；0 关闭（0–3650） |
| `consolidateAi` | `false` | 可选：睡眠整理调用 DSH 原生 `llm` 提炼（默认关闭，无隐藏费用） |
| `consolidateProvider` | `''` | 可选模型 provider；空则使用当前默认模型选择 |
| `consolidateModel` | `''` | 可选模型 model；空则使用当前默认模型选择 |
| `consolidateTimeoutMs` | `20000` | 模型提炼超时毫秒（1000–120000） |
| `reviewAi` | `false` | 是否开启定期 AI 自检（默认关闭；开启后调用 DSH `llm` 模型，需配置模型或默认模型） |
| `reviewInterval` | `weekly` | 自检周期：`weekly`（7 天）/ `monthly`（30 天）；首次开启后一个周期自动运行，也可手动立即运行 |
| `reviewProvider` / `reviewModel` | `''` | 自检模型路由；空则沿用 `consolidateProvider`/`consolidateModel` 或当前默认模型选择 |
| `reviewTimeoutMs` | `30000` | 单次自检模型调用超时毫秒（1000–120000） |
| `extraStopwords` | `[]` | 额外停用词/术语过滤（字符串数组，最多 200 项，每项 ≤ 40 字符）；加载时清理词表中同名条目 |
| `topicJoinThreshold` | `0.10` | 会话加入已有主题的最低余弦相似度（0.01–0.99） |
| `topicMergeThreshold` | `0.40` | 两个主题质心合并的最低余弦相似度（≥ join，≤ 0.99） |
| `topicMinTerms` | `4` | 会话至少有这么多候选词才参与归类/新建主题（≥2） |
| `injectSubagents` | `false` | 是否也向子代理/side 会话注入（默认不注入，也不向它们学习） |
| `dataDir` | `''` | 自定义数据根；空串表示用上面的默认目录 |
| `persistDebounceMs` | `2000` | 脏数据自动落盘间隔（200–60000 ms）；回合结束与工具写入会立即尝试落盘 |
| `maxBootstrapSessions` | `40` | 历史回填最多读取的会话数 |
| `maxBootstrapMessages` | `5000` | 历史回填最多学习的用户消息数；超过会标记“部分完成” |

示例：

```yaml
- id: nobody-memory
  name: 'dsh-nobody-memory'
  config:
    minSessions: 2
    injectChars: 1000
    maxInjectedTerms: 14
    maxGeneralTerms: 4
    extraStopwords: ['官网', '统一']      # 只过滤这些词本身；不会拆开含它们的更长词
    topicJoinThreshold: 0.12
    topicMergeThreshold: 0.45
    topicMinTerms: 4
```

**调参提示**：如果工作区主题太碎（同一件事被拆成多个主题），可略降 `topicJoinThreshold`（例如 0.08）或降低 `topicMergeThreshold`（例如 0.35）；如果不同主题被错误合并，则反向调高（例如 join 0.15、merge 0.50）。阈值只影响之后的归类与合并，不会自动重算既有主题；需要重算时可删除该工作区的主题归属（见“局限”）或等待后续版本提供手动重建入口。`extraStopwords` 会在下次加载数据时生效，属于硬过滤，请只放确实不需要的词。

## 隐私与边界

- 默认只保存在本机 `DSH_HOME` 下，主题聚类与排名完全在本机、不调用 LLM；只有显式开启 `consolidateAi` 或 `reviewAi` 时才调用 DSH `llm` 服务，并把对应片段/记忆条目发送给所选模型提供方。AI 自检报告与建议单独保存在 `reviews/` 账本中，不注入系统提示，也不计入证据。
- 学习前会过滤疑似密码/口令/令牌（如“密码是…”“token:…”）、Bearer 凭据、长随机串、长数字串、邮箱与 URL。但**词频仍由用户原话派生**：如果某条消息没有命中这些模式却包含敏感内容，其中可能产生术语；不要把密钥贴进对话。显式 `remember` 的内容由助手概括后写入，同样应避免密钥、证件号与完整私聊原文。
- 本插件**不改动灵枢原有认知图（cg/stg）的全局自动召回**。灵枢自己的记忆仍可能在全局桶里跨工作区浮现；需要那种隔离时应从灵枢上游或其在用配置处理。本插件的条目、词表与工具严格按工作区隔离。
- 词频只使用用户消息，不学习助手输出；因此一个工作区若只有很少的用户消息，词表会比较稀，主题可能只有单会话或不归属，主要靠 `remember` 条目发挥作用。
- 工作区按目录路径区分：同一项目在不同路径（如临时 worktree、不同盘符大小写规范化后仍不同的目录）会各自成区。路径变更（重命名/移动）后不会自动继承旧区记忆。
- 检索是轻量词面匹配（子串 + 提取词），没有向量嵌入或语义相似度；跨语言、同义改写可能召回不到。主题聚类用的是词频 TF-IDF 余弦，不是嵌入向量。
- 聚类是在线 leader 聚类 + 合并，**不做主题拆分**，也没有手动合并/重命名/删除主题的工具；一个会话一旦归类就保持原主题（除非重建或合并）。会话很少或话题高度混杂时，主题可能偏多、偏窄，或标签由并不理想的词组成；可用 `extraStopwords`、阈值与 `remember` 缓解。
- 中文分词依赖 ICU（`Intl.Segmenter`），不是词典分词：未收录的专有名词可能被切碎或只留下其中一段（例如 `单元格` 可能变成 `单元`）；我们用连续词元组合、碎片压制和主题 lift 缓解，但无法保证每个领域词都完整。英文技术泛词也会出现在词表中，由主题与 lift 排序；`extraStopwords` 是最终手段。

## 安装与验证

- 运行环境：DSH `0.3.0-rc.3` 至 `0.4.x`（当前 `engines.dsh: ^0.3.0-rc.3 || ^0.4.0-rc.1`，分别允许 0.3.0 与 0.4.0 版本线的 rc/正式版本）。v0.1–v0.4 曾与 `@furongjun1999/dsh-memory` 0.12.1 配合；**v0.6.0 起独立运行，本机已卸载灵枢包**，不依赖它的任何代码或服务。v0.1 曾在 DSH `0.3.0-rc.4` 上验证；v0.2、v0.2.1 与 v0.5.0/v0.6.0 在 DSH `0.3.0-rc.3` 上验证（见下）；**v0.8.2 在最新 DSH `0.4.0-rc.1` 上实测可用**。更早的 `0.3.0-rc.1/rc.2` 不在声明范围内，会明确报 `incompatible-version`，需要按实际运行版本调整范围。
- npm 安装（推荐）：`dsh plugin --profile <profile> add dsh-nobody-memory`，或在 DSH 的插件管理页用 **Add plugin** 输入 `dsh-nobody-memory` 安装。
- 获取代码（源码/目录安装）：`git clone https://github.com/NobodyIdol/nobody-memory.git`（也可从 GitHub 下载仓库压缩包并解压）。
- 源码/目录安装：在 DSH 的插件管理中用 **Add plugin** 选择克隆/解压后的仓库目录，或由助手用 `plugin_manager install_bundle` 安装。目录安装是链接到该目录；修改文件后需要让 profile 重新组合（例如切一次插件开关或重启），不会自动热更新 Host 端。
- 自动化测试：`node --test test/*.test.js`（本机用 DSH 自带 Electron 的 Node 24 运行）。v0.8.0 测试集共 **59 项**：v0.7.0 的 50 项 + 7 项全自动记忆测试（暂定→稳定→核心证据/独立会话/跨度晋升、墓碑阻止复发与显式覆盖、纠正封存/旧文本墓碑/新内容强化/编辑纠正、实时自动提取与 episode 标记、睡眠本地+模拟模型提炼/引用校验/幂等/暂定淘汰、分批与跨时间强化、提示构建/响应解析/模拟 LLM 流）+ 2 项插件集成测试（默认自动记忆 + `correct`、`consolidate` 动作 + turn/end 定时整理）。

### 已实现但未自动化的部分

- 管理面板已提供；但**没有导入备份**、没有多用户审批/角色权限、没有候选批量确认或撤销拒绝；`workspace_memory` 工具本身仍没有手动重命名/合并主题动作（这些只能在面板的 Host API 操作）。没有手动“重建主题”的工具动作；面板上的“重建主题”或删除工作区文件里 `topics` 并置 `topicsReady=false` 可触发重建。
- 没有导出 `Config` 的 Schema 对象，因此插件管理的配置表单可能不显示逐项字段；修改配置请用上面的 `cordis.patch.yml` 覆盖方式（仍会经过同一份运行期校验）。
- 自动摘取是规则启发式，不是语义理解：可能漏掉隐含约定，也可能把语气较强的句子误列为候选；但候选在用户确认前不生效，且可用 `reject` 拒绝并在之后不再自动重新提出。候选可在面板中一键确认/拒绝，也可继续由助手在系统提示看到候选项后口头询问用户再调用工具。
- 候选确认无法从技术上证明“用户真的同意”，只能靠系统提示与工具说明要求助手只在用户明确同意后 `approve`；不支持多用户同时审批/权限分离。
- 主题的手动重命名/合并/拆分会话/重建已实现；条目的时间衰减、TTL、启发式冲突检测与团队文件导出/导入合并已实现（v0.7.0）；**真正的本地向量嵌入、多语言同义召回、实时多人同步、按主题加权衰减**尚未实现。面板的视觉与交互目前**只有静态代码检查和实时槽注册/路由探针，尚未完成浏览器目视验证**（见下）。
- 情景记忆与 v0.7.0 的限制：自动写入只覆盖 v0.5.0 部署后到达的新消息，不追溯历史（v0.6.0 已把旧灵枢情境节点一次性导入补齐）；只保存用户消息、不保存助手回复，不能替代 DSH 的对话上下文/压缩；没有面板展示/删除单条 `episodes`（只能关闭 `episodic` 或删除工作区数据文件）；召回是 **BM25 + 主题词扩展 + 时间衰减**，不是向量嵌入/跨语言语义；冲突检测只是启发式（同类型、Jaccard≥0.45、肯定/否定相反），可能漏报/误报；团队共享是导出/导入合并（导入条目为工作区通用、不导入 topics/terms），不是实时同步、没有面板导入按钮。cg/stg 的认知图/关系/时间线等没有复制，仅借鉴了分层、候选/复核与自动召回思路。
- v0.8.0 全自动记忆的限制：实时/睡眠本地提取仍是高精度规则，可能漏掉隐含约定或误提语气强的句子；暂定条目低权重，可被纠正/自动淘汰。可选模型提炼默认关闭（避免隐藏费用），已用模拟 LLM 流测试，但**尚未在本机真实模型上验证**。晋升阈值（3/2/3天、8/4/14天）是启发式，未做长期统计校准。墓碑是规范化文本精确哈希，同义改写可能绕过；删除/拒绝保护只对自动提取生效，用户显式 remember 可覆盖。证据来自真实用户消息，助手输出/检索不计；尚未实现“按实际使用成功率自动强化”或撤销已自动淘汰的暂定条目（可重新提取）。面板视觉验证仍未完成。

### 本机验证记录

> v0.1 / v0.2 记录中保留了当时的旧名 `@local/lingshu-workspace-memory`、显示名“灵枢 · 工作区记忆”和旧边界标签；v0.2.1–v0.8.1 的本机验证记录保留了当时的本地包名 `@local/nobody-memory`。这些只属于历史记录；当前 npm 包名为 `dsh-nobody-memory`，显示名 **Nobody-Memory**，边界标签为 `<nobody-memory>`。

#### v0.1（2026-12-22，DSH 0.3.0-rc.4）

- 自动化：15 项测试通过；`install_bundle` 返回 `application: applied`；本会话提示出现“灵枢 · 工作区记忆”，历史回填完成后自动刷新为“已学习 8 个会话 / 18 条用户消息”，高频术语为“插件、agent”。
- 真机工具调用：通过新建子代理会话实际执行 `status → remember → recall → glossary → forget → status`；临时条目在 recall 命中、forget 后消失；落盘文件核对 `entries=0、remembers=1、forgotten=1、recalls=1`。
- 显示资源：`icon.svg` 为有效 36×36 SVG，已用 Edge 无头渲染在浅色/深色底上按 36、72、144 px 目视确认形状；没有在浏览器中实际打开插件管理页面核对本地化标题/详情/图标行。

#### v0.2（2026-12-22，DSH 0.3.0-rc.3）

- 兼容性：本机 DSH 从 `0.3.0-rc.4` 切到 `0.3.0-rc.3` 后，v0.1 的 `engines.dsh: ^0.3.0-rc.4` 被宿主按不兼容跳过（`desktop-next.log` 有 `incompatible-version` 记录）。v0.2 已把范围改为 `^0.3.0-rc.3` 并通过 `plugin_manager set_bundle(enabled=true)` 重新组合加载，日志显示 `version 0.2.0`、`Plugin enable @local/lingshu-workspace-memory: applied`。
- 自动化：**23 项测试全部通过**（Node 24 / Electron Node）：原 15 项 + 8 项新增（四主题合成聚类、主题 lift/通用词判定、主题作用域条目、词边界分词、v1→v2 迁移、额外停用词清理、resetLearning、插件迁移重学、工具 topic 行为）。
- 迁移重学：首次加载 v1 文件时，本工作区 8 个会话先完成 theme build，但因旧 `bootstrap.status=done` 一度没有真正重学（发现并修复：迁移时先把状态置回 idle 再重跑）；随后 `vocabVersion=2` 的二次加载成功重学 **8 个会话 / 19 条用户消息**，词表由旧分词的 **254 个**降为 **169 个**，并生成 **7 个主题**（1 个会话因词太少未归属）。当前工作区 2 个跨会话术语（`插件`、`agent`）均跨 2 个主题且分布均衡，被列为“跨主题通用术语”，不再是当前主题的“本主题高频术语”。该工作区只有 8 个短会话且话题各异，因此多数主题是单会话，注入块只显示主题标签与通用术语；这是当前数据形态的真实结果。
- 真机工具验证（新子代理会话）：依次执行 `status → glossary(auto) → glossary(topic=workspace) → glossary(topic=t-1) → glossary(topic=t-999) → remember(topic=t-1) → recall(query=真机验证v2) → forget → status`，共 9 次调用。`t-999` 按预期返回 `topic 不存在` 错误；临时主题条目写入时返回内容标明其属于 `主题 t-1`，recall 命中，forget 后从 status 消失。落盘统计核对：`entries=0`、`remembers=2`、`forgotten=2`、`recalls=2`，无测试文本残留；最终生产数据 `schema=2、vocabVersion=2、terms=169、topics=7`。
- 观察项：对单会话主题 `t-1` 调用 `glossary(topic=t-1)` 默认 `minSessions=2` 时返回“暂无符合条件的术语”（因为其主题词尚未在 ≥2 个会话出现）；这是按跨会话门槛过滤的预期行为，可用 `minSessions: 1` 或 `query` 放宽。未在浏览器中实际打开插件管理页面核对本地化标题/新描述/图标行；其他工作区的数据未在本次会话中打开，因此其 v0.2 迁移与重学尚未在真机复测（机制同本工作区，有测试覆盖）。

#### v0.2.1（2026-12-22，品牌改名 Nobody-Memory）

- 备份：改名前把旧数据根 `~/.dsh/lingshu-workspace-memory/workspaces/` 下两份数据复制到本机临时备份目录（`nobody-memory-data-backup-20261222-111116`）并记录 SHA256；改名与安装前数据文件哈希与备份一致。
- 下架旧包：`plugin_manager remove_bundle(@local/lingshu-workspace-memory)` 返回 `application: applied`，旧依赖与旧链接已移除；宿主提示“earlier instructions … no longer apply”。
- 改名内容：目录 `dsh-plugins/lingshu-workspace-memory` → `dsh-plugins/nobody-memory`；包名 `@local/nobody-memory`；显示名 `Nobody-Memory`；版本 `0.2.1`；row id `nobody-memory`；section `local:nobody-memory`；提示标题 `## Nobody-Memory`、边界标签 `<nobody-memory>`/`</nobody-memory>`；工具名仍为 `workspace_memory`，默认数据根仍沿用旧目录名 `lingshu-workspace-memory`（见“数据在哪”）。
- 自动化：改名后 23 项测试全部通过（品牌断言与边界标签测试已同步）。
- 重装：`install_bundle` 返回 `application: applied`、`version: 0.2.1`、`warnings: []`；profile 依赖只有 `@local/nobody-memory` 的 link，旧 link 不存在，日志出现 `nobody-memory: 已启用` 与 `Plugin enable @local/nobody-memory: applied`；本会话系统提示已显示 `## Nobody-Memory` 与新标签。
- 数据保留：安装后生产文件仍为 `schema=2、vocabVersion=2、sessions=8、topics=7、entries=0`；因改名对话产生了新的用户消息，`userMessages` 从 19 增到 22，`terms` 从 169 增到 184（正常增量学习），主题与数据文件未重建。
- 工具验证：改名后由新子代理会话只读调用 `workspace_memory(action=status)` 成功，返回标题为 `Nobody-Memory · 默认工作区`；关键行：`学习：8 个会话 / 22 条用户消息 ｜ 跨会话术语 2 个 ｜ 条目 0 个活跃 / 0 个共 500 上限`、`主题聚类：7 个主题，1 个会话未归属`、`高频术语（全局）：插件(2会话/5次)、agent(2会话/2次)`；返回正文不含旧品牌名（仅旧数据路径含英文目录名 `lingshu-workspace-memory`）。**插件管理页面的新显示名/图标行未用浏览器实际打开核对**；旧包的历史记录仍保留旧名。

#### v0.3.0（2026-12-22，候选记忆确认流）

- 版本与兼容：`0.3.0`，沿用 `engines.dsh: ^0.3.0-rc.3`；`set_bundle(@local/nobody-memory, enabled=true)` 重新组合返回 `application: applied`，本会话提示仍是 `## Nobody-Memory`，无待确认候选。
- 自动化：**31 项测试全部通过**（新增 8 项候选流测试，见“安装与验证”）；原 23 项无回归。测试覆盖自动摘取规则（含“以后再说”、疑问句、密码/令牌、代码块跳过）、候选待确认不进入记忆/recall、approve 才生成条目、reject 不入库且不重复自动提出、主题范围与提升、保存/加载持久化、插件事件自动摘取与 `autoPropose:false`、工具 propose/candidates/approve/reject 闭环。
- 真机候选流（新子代理会话，仅调用 `workspace_memory`）：`status` 初始显示 `待确认候选：暂无`、`已记忆条目：暂无`；`propose(decision)` 返回候选项并注明“尚未生效”；`candidates` 显示为“Agent 提出，待确认”；`approve` 后生成正式条目并出现在 recall 中；`forget` 删除该条目；另一次 `propose(note)` 返回另一候选项，`reject(reason=真机验证清理)` 后不入库；最终 `status` 显示 `待确认候选：暂无`、`已记忆条目：暂无`、0 个活跃条目。
- 验证后清理：真机验证前备份位于本机临时目录（`nobody-memory-predeploy-backup-20261222-120709`，8 会话、191 词、0 条目、0 候选、userMessages=23）。验证后已恢复该备份以移除两条验证候选记录并还原统计，再用 `set_bundle(enabled=true)` 重载；最终生产数据 `sessions=8、terms=191、entries=0、candidates=0、userMessages=23`。未在浏览器中实际打开候选管理 UI（不存在）；自动摘取分支由自动化测试覆盖，真机子代理因 origin=subagent 不触发自动摘取，这是设计行为。

#### v0.4.0（2026-12-22，可视化面板 + 手动主题管理）

- 版本：`0.4.0`；部署前备份位于本机临时目录（`nobody-memory-ui-predeploy-20261222-135442`，8 会话、231 词、7 主题、0 条目、2 候选、userMessages=24）。`set_bundle(@local/nobody-memory, enabled=true)` 返回 `application: applied`；日志出现 `Plugin enable @local/nobody-memory: applied`、`version 0.4.0`；现有数据未重建。
- 客户端资源：`client.js` 通过语法解析（VM parse OK，32 KB）；`Slots.listSubTree(settings.section)` 实时 occupant 出现 `{id:"nobody-memory", order:95, active:true}`，说明 Client 模块被宿主加载并注册了设置页；本会话系统提示仍正常注入。
- Host API：未登录 HTTP 探针 `GET /plugins/nobody-memory/api/workspaces` 返回 **401**（路由已注册且受 webServer `auth:'required'` 保护）；API 的单元测试覆盖 CSRF 拒绝（空/错误令牌 → 403）、404/405、工作区键校验、全部管理 action（候选确认/拒绝、主题重命名/合并/重建、会话拆分/移动、条目更新/反馈/删除、导出）与磁盘持久化。
- 自动化：`node --test test/*.test.js` **36 项全部通过**（含管理面板 API 与数据一致性测试、manifest 断言）。
- **未能完成的部分**：浏览器/桌面可视化验证未成功——后台窗口定向点击没有打开 DSH 菜单，尝试将 DSH 窗口切到前台时 Windows 返回 `FOREGROUND_DENIED`（用户未授予前台焦点），因此没有打开 Settings → Nobody-Memory 页面做实际点击/截图/亮暗主题检查。没有用 DOM 仿真或自制截图来冒充验证。建议用户在 DSH 设置中打开 Nobody-Memory 页面做一次目视确认；后续若用户愿意授予前台焦点，再补“一键确认/拒绝、重命名、合并、删除”的真机交互走查。
- 独立 UX 评审（只读子代理，未看渲染画面）发现并已修正：忽略候选与合并主题增加确认；会话列表补“移动到其他主题 / 移出主题”；首次加载失败时不再误显示“没有工作区”；补文本域/行内按钮的 aria 标签；客户端的资源清单测试加入。评审遗留的非阻塞项：反馈下拉不保留选中值（结果会显示在状态徽章上）、英文界面下 Host API 错误消息仍为中文、没有批量确认或撤销拒绝、窄屏/对比度未目视验证。

#### v0.5.0（2026-12-22，原生情景记忆：自动写入/自动召回）

- 范围依据：用户确认只吸收灵枢实际在用的核心能力（自动保存/召回对话）、复制/重写为完全自有、稳定后再迁数据并卸载；并明确允许脱敏后在本机保存用户消息原文。盘点最近 80 个会话 `cg`/`stg` 实际调用 0 次；初始盘点为 15 条情境节点，迁移快照时增至 20 条；`hippocampus` 目录只有 `inbox.jsonl` 与锁文件（1 条待处理提案，不是节点；0 条海马节点）。完整记录见 `docs/LINGSHU_ABSORPTION.md`。
- 部署前备份位于本机临时目录 `nobody-memory-episodic-predeploy-20261222-143416`（8 会话、247 词、7 主题、0 条目、2 候选、userMessages=27；当时无 `episodes` 字段）。旧灵枢数据备份保存在本机备份目录（`lingshu-data-20261222-141528`）。
- 自动化测试：v0.5.0 时 **42 项全部通过**，包含新增的 6 项情景记忆测试（脱敏去重/长度与持久化、搜索排序与当前会话排除、主题回退、字符预算、插件端自动写入/召回/history、`episodic:false`）；同时修正了 `SECRET_CONTEXT_RE` 遇到中文逗号/句号时把后续内容一起吞掉导致脱敏后片段为空的问题。v0.6.0 加入迁移脚本与 3 项迁移测试后共 **45 项全部通过**（见下）。
- 部署：`set_bundle(@local/nobody-memory, enabled=true)` 返回 `application: applied`；日志出现 `Plugin enable @local/nobody-memory: applied`、`version 0.5.0`。
- 真机只读验证：子代理调用 `workspace_memory action=history`（无 query 与带一个业务查询词）和 `action=status` 均成功、无报错；`status` 返回 `对话片段：0 条（仅本机；自动保存的用户消息已脱敏）`，`history` 返回 `Nobody-Memory · history · 默认工作区（0 条）` 与空态提示。**此时尚未收到部署后的新人类用户消息，所以 0 条符合预期，自动写入/自动召回尚待下一条真实用户消息触发验证**；单元/插件测试已覆盖该链路。
- 未完成：旧灵枢 15+2 条节点迁移、`cg`/`stg` 兼容子集（当前按盘点决定不复制）、面板目视验证、最终卸载灵枢。灵枢目前仍保持运行。

#### v0.6.0（2026-12-22，旧灵枢数据迁移 + 卸载灵枢，阶段 3 完成）

- **实时自动写入已验证**：部署后首条真实用户消息被写入默认工作区（`episodes=1`，`role=user`）；同时另一个工作区（以下称工作区 B）在 v0.5.0 期间真实收到两条用户消息，也被自动写入（`source` 为空、非导入），说明插件的事件监听和按工作区隔离在真实使用中工作正常。
- **迁移前快照**：最终备份保存在本机备份目录 `lingshu-final-data-20261222-155230`（143 个文件，447.5 KB，20 条 contextual 节点；保留 `.dsh-memory`、`.mdcg`、灵枢 package.json 与 manifest）。初次备份 `lingshu-data-20261222-141528` 也保留。`hippocampus` 目录实际是 1 条待处理的 `inbox.jsonl` 提案（另一个是锁文件），不是 2 条记忆节点；该提案未导入。
- **迁移**：先临时停用 Nobody-Memory 防止宿主旧缓存覆盖，再运行 `scripts/import-lingshu.mjs --source <最终备份> --data-dir <Nobody-Memory 数据目录> --sessions-dir <DSH sessions>`；通过 session header 把 6 个会话映射到 3 个工作区（默认工作区、工作区 B、工作区 C）。结果：20 条 contextual 节点中 **17 条导入成功、3 条因已是 live 片段而跳过、0 条无法映射、0 条非法**；1 条 inbox 提案跳过。随后重新启用 Nobody-Memory。迁移后共 **20 条 episodes**：默认工作区 10（9 imported + 1 live）、工作区 C 8（全部 imported）、工作区 B 2（均为 live，导入节点去重跳过）；原灵枢文件未被修改，导入幂等。
- **卸载**：`plugin_manager remove_bundle(@furongjun1999/dsh-memory)` 返回 `application: applied`，pnpm 移除 `@furongjun1999/dsh-memory 0.12.1`；profile 依赖与 `node_modules` 中已无该包，日志记录 `Plugin remove @furongjun1999/dsh-memory: applied`。`.dsh/.dsh-memory` 数据仍保留（20 条 context 节点文件）作为回退材料，不自动删除。
- **卸载后验证**：独立子代理的可用工具列表已看不到 `cg`/`stg`；它调用 `workspace_memory action=status` 成功，返回 `对话片段：10 条`（默认工作区）、历史回填 done、28 条用户消息；`action=history query=Nobody-Memory` 返回 2 条（均 2026-12-22）；无报错。`GET /plugins/nobody-memory/api/workspaces` 未登录探针仍返回 401；Nobody-Memory 保留 enabled。
- 自动化测试：新增迁移脚本与 3 项测试后共 **45 项全部通过**；版本 0.6.0 重载后日志确认。阶段 3 完成；面板视觉验证仍是独立遗留项（未获得前台焦点），不影响本机自动记忆/迁移/卸载验证。下一步为阶段 4（语义召回/时间衰减/团队共享等）。

#### v0.7.0（2026-12-22，阶段 4：BM25/主题扩展、时间衰减、TTL、冲突提示、团队导入导出）

- 实现：`src/store.js` 的 `searchEpisodes` 改为 BM25 + 时间衰减，自动片段召回混入当前主题 top-5 词；`decayHalfLifeDays`、`decayFactor`、`isExpired`、TTL 过期（`remember` 的 `ttlDays`）与 `possibleConflicts` / `findConflicts`；无 query 的 `recall` 与注入条目排序按衰减权重；`importShared` 合并导出文件。`index.js` 增加 `conflicts` action、`ttlDays` 参数、冲突警告、配置透传；`scripts/import-workspace.mjs` 提供团队导入命令行 CLI；`client.js` 对过期条目显示“已过期”徽章；`src/workspace.js` 新增 `decayHalfLifeDays` 默认 30。
- 部署前数据备份位于本机临时目录 `nobody-memory-semantic-predeploy-20261222-160435`；`set_bundle(enabled=true)` 返回 `applied`，最后一次 enable 日志确认 **version 0.7.0**；数据文件无需重建迁移；未登录 `/plugins/nobody-memory/api/workspaces` 探针仍为 **401**；日志无 nobody-memory 错误。
- 自动化：全套 **50 项全部通过**（v0.6.0 的 45 项 + `test/semantic.test.js` 4 项 + `test/plugin.test.js` 新增 1 项）；`client.js` 语法解析通过。覆盖点：BM25 相关度 vs 时间衰减切换、禁用衰减、置顶不衰减、TTL 到期不注入/可 query 查/可恢复/重复去重、肯定否定冲突对与同极性/异 kind 不误报、importShared 合并/幂等/标签来源、CLI 导出导入、工具 `conflicts` 输出与 `ttlDays=0` 拒绝。
- 真机只读验证（子代理）：`workspace_memory action=conflicts` 返回 `Nobody-Memory · conflicts · 默认工作区（0 组疑似冲突）` 与启发式说明；`status` 返回 `对话片段：11 条`、8 会话 / 29 用户消息、条目 0；`history query=Nobody-Memory` 返回 3 条（均 2026-12-22）；`remember text=临时 TTL 校验不应写入 ttlDays=0` 返回 `Error: ttlDays 必须是 0~3650 天之间的正数`，未写入条目；无其他报错。
- 范围说明：这是“**词项 BM25 + 主题共现词扩展 + 时间衰减**”，不是本地向量嵌入；跨语言/真正同义语义、按主题权重分别衰减、实时团队同步与面板导入按钮仍未实现。团队合并基线已由 `importShared` 与 `scripts/import-workspace.mjs` 覆盖，导入需临时停用插件。

#### v0.8.0（2026-12-23，全自动记忆：证据等级/纠正墓碑/睡眠整理）

- 实现（第一步）：`src/store.js` 新增 `tier`（tentative/stable/core）、`evidenceCount`、`independentSessions`、`firstSeenAt/lastReinforcedAt`、`origin`、`supersedes/supersededBy`、`correctionCount` 等条目字段与旧数据补齐；`rememberAuto` / `autoRememberFromMessage` 实时自动写暂定层并强化；`PROMOTION` 阈值（稳定 3 证据/2 独立会话/3 天跨度；核心 8/4/14 天）；`#score` 层级乘数；`tombstones` 哈希墓碑与 `#isTombstoned/#addTombstone/#clearTombstone`；`forget`/`rejectCandidate` 写墓碑，显式 `remember` 清墓碑；`correctEntry` 与 `updateEntry` 的纠正语义/封存旧条目/反馈限制；可选 TTL 与层级/证据状态入 `status`。`index.js` 默认 `autoConfirm:true` 分支、`correct` action、状态文本；`client.js` 展示等级/证据/独立会话/来源/纠正数/已被纠正徽章与编辑纠正提示；`src/web_api.js` 输出新字段/tombstones/consolidation。
- 实现（第二步）：`consolidateSleep`（本地补提取、可选异步 `aiExtractor`、引用校验、幂等 `consolidatedAt`、晋升、暂定淘汰）；`src/sleep.js` 提示/响应解析与 `makeLlmExtractor`（使用 DSH 原生 `llm` 服务 `prepareCall+stream`，无第三方 SDK）；`index.js` 在 `turn/end` 后延迟异步整理、串行/排队/卸载清理、`consolidate` action、`autoConsolidate/consolidateAi` 配置；新文档 [`docs/AUTONOMOUS_MEMORY.md`](docs/AUTONOMOUS_MEMORY.md)。
- 备份与部署：部署前备份位于本机临时目录 `nobody-memory-auto-predeploy-20261223-140824`（默认工作区 14 片段/0 条目、工作区 B 7 片段/1 条目、工作区 C 8 片段）；`set_bundle(enabled=true)` 返回 `applied`，日志确认 **version 0.8.0**；未登录 API 探针仍 **401**；线上数据无需迁移/重建。
- 自动化：`node --test test/*.test.js` 共 **59 项全部通过**（v0.7.0 的 50 项 + 7 项 `test/autonomy.test.js` + 2 项新增插件集成测试）；`client.js` 语法解析通过。新增覆盖：暂定→稳定→核心晋升与独立会话/跨度门槛、墓碑不存原文/阻止自动复发/显式覆盖、纠正封存/旧文本不可自动学习/编辑纠正/只置顶不纠正、实时自动提取标记、睡眠本地提取 + 模拟模型引用校验/幂等/暂定淘汰、分批/跨时间强化、LLM 提示与流解析、默认插件自动模式、`correct`/`consolidate` 工具、turn/end 定时整理。
- **真机验证（子代理，允许的 consolidate 写入）**：`status` 初始显示 `记忆等级：暂定 0 / 稳定 0 / 核心 0`、`自动巩固：尚未运行 ｜ 待整理片段 14 条`；运行 `action=consolidate` 返回 `Nobody-Memory · 睡眠整理完成：处理片段 14 条；本地观察 0；模型提炼 0；晋升 0；淘汰暂定 0。`；再次 `status` 显示 `自动巩固：上次运行 2026-12-23T06:08:47.959Z（批次 14…） ｜ 待整理片段 0 条`；`conflicts` 仍正常返回 0 组。数据文件确认默认工作区 14 条片段均已 `consolidatedAt`、`consolidation.runs=1`；其余工作区未被该次手动整理触碰。
- **未在真机验证的部分**：实时自动提取（`autoConfirm:true`）和 `turn/end` 定时器只由插件/测试覆盖，尚未在部署后的真实用户新消息上观察（下一条人类消息可验证）；`consolidateAi` 默认关闭，只通过模拟 LLM 流做自动化测试，未用真实模型/账户跑过；面板目视验证仍未完成。历史规则的睡眠本地提取对默认工作区 14 条片段产出 0 条（无强提示句），对工作区 C 的副本演练产出 1 条暂定记忆，覆盖率有限，符合“高精度规则 + 可选模型”的设计取舍。工作区 B 旧条目的 `tier/evidence` 字段会在下次加载保存时补齐。

#### v0.8.1（2026-12-23，设置面板自动优先布局）

- 用户截图反馈：打开 Settings → Nobody-Memory 仍看到主题名称输入框、合并/重建下拉，误以为要自己确定主题。实际聚类/命名一直自动完成（截图标签为自动生成），旧面板把“可选手动工具”放在主视图导致误解。
- 界面调整（仅客户端展示与文档，不改记忆逻辑）：副标题改为全自动记忆说明；“待确认候选”改名“Agent 待确认提议”，**空时整块隐藏**；分区顺序改为 Agents 提议（仅存在时）→ 已记条目 → 自动主题 → 术语；“自动主题”主视图只读卡片（标签、id、会话数、自动聚类·无需确认、主题词）；重命名/合并/重建/拆分/移动全部折叠进 `<details>`“手动整理主题（可选）”；概览计数标签同步更新；中英文文案同步。
- 测试：`client.js` 语法解析通过（38,470 字节）；全套 **59 项测试仍全部通过**；插件版本 `0.8.1` 重载；未改数据格式/线上数据。新界面尚未目视验证（需用户关闭并重开 Settings → Nobody-Memory 或刷新页面查看）。

#### v0.8.2（2026-12-27，声明支持最新 DSH 0.4.0-rc.1）

- 兼容性：`engines.dsh` 从 `^0.3.0-rc.3` 扩展为 `^0.3.0-rc.3 || ^0.4.0-rc.1`，保留 0.3.0-rc.3 起的支持，并显式允许最新 0.4.0-rc.1（两个版本线各自显式带预发布标签，避免 0.4.0-rc.1 被 SemVer 预发布规则静默排除）。
- 验证：维护者已在 DSH `0.4.0-rc.1` 上实测插件可用；自动化 59 项测试全部通过。

#### v0.9.0（2026-12-29，定期 AI 自检）

- 新增 `src/review.js`：按工作区持久化的自检账本、紧凑快照、结构化 LLM 提示/响应校验、建议应用；新增 `reviews/<wsp-key>.json` 报告账本（保留最近 12 份）。
- 配置新增 `reviewAi`（默认 `false`）、`reviewInterval`（`weekly`/`monthly`）、`reviewProvider`/`reviewModel`、`reviewTimeoutMs`。首次开启后下一个周期自动运行；在首次打开工作区和 `turn/end` 检查到期并串行执行，错过的周期在下次活跃时补跑。
- 工具新增 `review` / `reviews` / `review_apply` / `review_dismiss`；Host API 新增 `/plugins/nobody-memory/api/review`，设置面板新增“AI 自检”卡片（状态、周期、立即自检、报告、发现、可采纳/忽略建议、历史）。
- 自检只读取活跃记忆条目（最多 120 条）与确定性冲突/主题/统计，不发送原始 episodes；模型输出只作为审阅报告与待确认建议，不注入提示、不计证据、不改记忆；采纳建议后仍走正常 store 纠正/墓碑/过时/移动主题逻辑。模型失败只记录错误并延迟重试，空工作区不发模型请求。
- 自动化测试：新增 6 项自检核心/API 测试与 2 项插件集成测试（含 `turn/end` 自动到期执行），全套 **67 项全部通过**；`client.js` 语法检查通过。
- 未验证项：自检 LLM 路径用模拟流测试，尚未逐一验证真实模型 provider；设置面板的目视与交互验证仍未完成。

## 后续优化方向（按优先级）

1. **候选记忆确认流（v0.3.0 基础版 + v0.4.0 面板一键确认已完成）**：自动/显式 propose → 待确认候选进入提示 → 用户明确确认后 approve 入库，reject 不入库且不再自动重提；面板可一键确认/忽略。后续可加候选编辑/批量选择与更细的语义摘取。
2. **可视化面板 + 手动主题管理（v0.4.0 已实现；浏览器目视/交互走查待补）**：Settings → Nobody-Memory 展示主题、词表、条目、候选与来源会话；支持候选确认/忽略、主题合并/重命名/拆分/移动/重建、条目置顶/纠错/删除、导出备份。
3. **集成灵枢功能（阶段 3 已完成，v0.5.0 原生自动写入/召回 + v0.6.0 数据迁移与卸载）**：不再修改灵枢上游；用 Nobody-Memory 自有的 `episodes` 替代灵枢实际在用的自动记忆/召回（脱敏后本地保存用户消息、按工作区其他会话自动召回、`history` 显式查询）。2026-12-22 已将旧灵枢快照中的 20 条 contextual 节点迁移（17 条导入 + 3 条 live 去重，另有 1 条 inbox 提案跳过）并按用户授权从本机卸载灵枢包；`cg/stg` 实测手动调用 0 次，未复制，仅借鉴分层/复核/自动召回思路。备份保留在本机备份目录（`lingshu-data-20261222-141528`、`lingshu-final-data-20261222-155230`）。
4. **语义召回/时间衰减/团队共享等（v0.7.0 已实现核心）**：BM25 + 主题词扩展 + 时间衰减、TTL 过期、启发式冲突提示、导出 + `importShared`/CLI 团队合并已实现；仍可继续做真正的本地向量嵌入、多语言/同义召回、按主题分别加权衰减、实时多人同步与面板导入。

## 许可证

[MIT](LICENSE) © 2026 NobodyIdol
