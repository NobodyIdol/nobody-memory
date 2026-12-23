# 灵枢能力吸收记录（Nobody-Memory 阶段 3，已完成）

日期：2026-12-22。用户决定：只吸收实际在用的核心能力；复制/重写为完全自有，不保留对 `@furongjun1999/dsh-memory` 的运行时依赖；先备份，等 Nobody-Memory 稳定后再迁移旧数据并卸载本地灵枢。用户已明确允许：脱敏后在本机保存用户消息原文，用于自动记忆/召回。

## 盘点事实

- 灵枢包：`@furongjun1999/dsh-memory@0.12.1`，安装体积约 20.63 MB、1373 个文件；其中 `md_cg` 492 个文件约 17.3 MB，`skills` 703 个文件，`src` 24 个文件约 505.7 KB，另有 `ui`、`web`、`docs`。
- 最近 80 个会话（DSH session 日志）中，模型可见 `cg`/`stg` 工具，但真实 `tool/call` 中 `cg`/`stg` 的调用为 **0**。
- 灵枢实际运行数据（`~/.dsh/.dsh-memory`）：初次盘点 15 条 `contextual` 情境节点（自动保存的用户消息），在本次持续使用中增至迁移快照时的 **20 条**；`knowledge`、`self`、`structural` 等层为空；自动召回访问日志 `_access.log` 有 30 条记录。
- 更正：`hippocampus` 目录下是 `inbox.jsonl` 与 `.lock` 两个文件（1 条待处理提案），**不是 2 条海马节点**；迁移时跳过，不自动当事实。
- 因此实际在用的核心是：**自动保存用户消息 + 自动召回**。`cg`/`stg` 的 40/5 个操作、认知图治理、角色扮演/控制台不复制，只借鉴分层、候选/复核、召回排序等设计。
- 备份：
  - 初次备份保存在本机备份目录 `lingshu-data-20261222-141528`（133 个文件，约 387.8 KB，15 条情境节点）。
  - 迁移前最终快照保存在本机备份目录 `lingshu-final-data-20261222-155230`（143 个文件，约 447.5 KB，20 条 contextual 节点，另含 `.dsh-memory`、`.mdcg`、`lingshu-package.json`、manifest）。

## v0.5.0：原生自动写入 / 自动召回

- `src/store.js`：`episodes` 数组与 `addEpisode` / `searchEpisodes` / `renderEpisodicRecall`。真实用户消息先用 `sanitizeForLearning` 脱敏；单条 ≤2000 字符、每工作区 ≤1500 条、按 `sessionId+seq` 去重、按工作区隔离；迁移导入可带 `sourceId` / `source` 幂等去重；不上传、不调用 LLM。
- `index.js`：在真实用户消息事件上自动写入片段（独立于 `learn`，但受 `episodic` 开关控制；子代理、side、系统注入、relay 不保存）；注册第二个系统提示块 `local:nobody-memory-episodic`，自动召回同工作区其他会话的相关片段；`workspace_memory action=history` 可按 query 搜索或按时间列出片段。
- 配置：`episodic`（默认 `true`）、`maxRecalledEpisodes`（默认 2）、`episodeInjectChars`（默认 900）。
- 面板概览增加“对话片段”计数（Host API `state.workspace.episodes`）。
- 修复 `SECRET_CONTEXT_RE` 在中文逗号/句号前吞掉整段后续内容的问题。
- 实时验证：部署后默认工作区收到真实用户消息，自动落盘为 1 条 live episode；另一个工作区（以下称工作区 B）同时真实收到两条用户消息，也被自动落盘（2 条 live episodes）。这说明自动写入、工作区隔离和真实事件监听已实际生效。

## v0.6.0：迁移旧灵枢数据并卸载

- 迁移脚本：`scripts/import-lingshu.mjs`（`importLingshuData` 可复用），只读灵枢 contextual 节点（frontmatter `id/session/role/created_at` + 正文），读取 DSH session header 的 `cwd` 映射到工作区；只导入 `role=user`；脱敏后写入目标 Nobody-Memory 工作区的 `episodes`；保留原始时间与 `sourceId=mem_*`；跳过已有 live 片段（同会话、同规范化文本、时间差 <10s）与已导入 `sourceId`，可幂等重跑。
- 过程：先临时停用 Nobody-Memory（防止宿主旧缓存覆盖），运行导入器，再重新启用。
- 结果：20 条 contextual 节点 → **17 条导入、3 条因已是 live 片段跳过、0 条无法映射、0 条非法**；1 条 `inbox.jsonl` 提案跳过。迁移后 3 个工作区共 **20 条 episodes**：
  - 默认工作区：10 条 = 9 imported + 1 live；
  - 工作区 C（新建）：8 条全部 imported；
  - 工作区 B：2 条均为 live，其 2 条 Lingshu 节点因已是 live 去重跳过。
- 源数据与备份均未修改；灵枢数据文件（`~/.dsh/.dsh-memory`、`~/.mdcg`）保留在磁盘上作为回退材料，未自动删除。
- 卸载：`plugin_manager remove_bundle(@furongjun1999/dsh-memory)` 返回 `application: applied`；pnpm 移除 `@furongjun1999/dsh-memory 0.12.1`；profile 依赖和 `node_modules` 中已无该包；日志 `Plugin remove @furongjun1999/dsh-memory: applied`。
- 卸载后真机验证（只读子代理）：可用工具列表中 **`cg` / `stg` 已不可见**；`workspace_memory` 仍正常工作，`status` 显示默认工作区 `对话片段：10 条`、历史回填 done、8 个会话 / 28 条用户消息；`history query=Nobody-Memory` 返回 2 条（2026-12-22）；无报错。`GET /plugins/nobody-memory/api/workspaces` 未登录探针返回 401；Nobody-Memory 保持 enabled。
- 自动化：迁移测试 3 项（解析与 session 映射、导入/脱敏/inbox/幂等、live 去重与 header 映射），全套 **45 项通过**。

## 仍然保留的限制（不阻塞阶段 3）

- 只保存真实用户消息，不保存助手回复；因此不替代 DSH 自己的对话上下文与压缩。
- 轻量词项 IDF 重叠召回，不是语义向量；阶段 4 再做混合检索/时间衰减。
- 没有在面板中逐条查看/删除 `episodes`；`episodic:false` 停止新保存和召回（已有数据保留），删除工作区文件可清空。
- 没有面板视觉验证（Windows 拒绝前台焦点 `FOREGROUND_DENIED`，后台点击无效）；只验证了槽注册/API/工具/数据层。
- 未复制 cg/stg（实测手动调用 0 次）；若以后需要关系/时间线/状态链，可按需设计精简自有子集。

## 回退材料

- 旧灵枢数据备份：`backups/lingshu-final-data-20261222-155230`（以及初次 `lingshu-data-20261222-141528`）。
- 原始灵枢数据仍在 `~/.dsh/.dsh-memory` 与 `~/.mdcg`（20 条 contextual 节点）。
- 如需恢复灵枢，可重新安装 `@furongjun1999/dsh-memory@0.12.1`（备份中保留了其 `package.json`），并保留本机备份目录直到用户确认不再回退。
