/* Nobody-Memory settings panel. Plain browser module, no build step. */
window.__ModuleLoader__.load({
  id: 'dsh-nobody-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React
    const API = '/plugins/nobody-memory/api'

    const KIND = {
      zh: { preference: '偏好', decision: '决策', pitfall: '踩坑', fact: '事实', term: '术语', note: '备注' },
      en: { preference: 'Preference', decision: 'Decision', pitfall: 'Pitfall', fact: 'Fact', term: 'Term', note: 'Note' },
    }
    const TEXT = {
      zh: {
        subtitle: '全自动记忆：自动提取、按证据升级；你只需纠正或删除（数据只保存在本机）',
        workspace: '工作区', refresh: '刷新', export: '导出备份', exportReady: '备份已生成，点击“下载 JSON”保存。', download: '下载 JSON',
        loading: '读取中…', noWorkspaces: '还没有任何工作区记忆。先在会话里使用 Nobody-Memory，再回来刷新。',
        summarySessions: '已学习会话', summaryMessages: '用户消息', summaryTerms: '词条', summaryTopics: '主题', summaryPending: 'Agent 待确认提议', summaryEntries: '已记条目', summaryEpisodes: '对话片段',
        candidatesTitle: 'Agent 提议（等待确认）', candidatesHint: '只有 Agent 主动 propose、需要你确认的候选会出现在这里；自动摘取的规则已直接进入暂定记忆并自动升级，不需要逐条确认。',
        candidatesEmpty: '暂无待确认候选。自动记忆会直接进入下方条目；Agent 主动提出的候选会出现在这里。',
        confirm: '确认记住', ignore: '忽略', autoSource: '系统自动提出', agentSource: 'Agent 提出', pending: '待确认', approved: '已确认', rejected: '已拒绝',
        rejectConfirm: '忽略这条候选？忽略后不会被记住，同一句话也不会自动再次提出。',
        mergeConfirm: '确定把所选的“并入主题”合并到“保留主题”吗？会话、主题条目和候选都会一起移动。',
        topicsTitle: '自动主题', topicsHint: '系统按会话词频自动聚类并生成标签，不需要你确认；新增会话会自动归类。只有想改名、合并或重建时，才展开下方手动工具。',
        manualTopicTools: '手动整理主题（可选）', manualTopicHint: '以下操作仅用于主动干预：重命名、合并、重建，或拆分/移动单个会话；不操作时主题仍会自动更新。',
        autoTopicNote: '自动聚类 · 无需确认',
        rename: '保存名称', renamePlaceholder: '留空恢复自动标签', renameHint: '留空保存可恢复自动标签。', autoLabel: '自动标签',
        mergeKeep: '保留主题', mergeDrop: '并入主题', merge: '合并主题', rebuild: '重建主题',
        rebuildConfirm: '重建会按当前词表重新分组：手动主题名称会重置，主题条目的归属会按来源会话尽量跟随。继续？',
        sessions: '查看会话', splitSession: '拆成新主题', unassigned: '未归属会话', noTopics: '暂无主题', sessionCount: '个会话',
        moveTo: '移动到…', moveOut: '移出主题（未归属）', moveToLabel: '移动会话', moveNotice: '会话已移动。',
        entriesTitle: '已记条目', entriesHint: '自动记忆按证据与时间从暂定 → 稳定 → 核心自动升级。编辑正文或类型视为人工纠正（旧内容封存、不再自动学习）；删除会阻止同文自动复发。', entriesEmpty: '暂无已记条目。',
        pin: '置顶', unpin: '取消置顶', edit: '编辑', delete: '删除', save: '保存', cancel: '取消', text: '正文', kind: '类型', scope: '范围', workspaceWide: '工作区通用',
        pinnedLabel: '置顶', feedback: '反馈', markUseful: '有用', markWrong: '有误', markOutdated: '过时', restore: '恢复', feedbackPlaceholder: '标记条目…',
        deleteConfirm: '确定删除这条记忆吗？删除后不可恢复，且同文不会再被自动记起。', active: '有效', disputed: '有误', outdated: '过时', expired: '已过期', superseded: '已被纠正',
        tierTentative: '暂定记忆', tierStable: '稳定记忆', tierCore: '核心记忆',
        evidenceLabel: '证据', sessionsLabel: '个独立会话', originLabel: '来源', correctionsLabel: '人工纠正',
        originAuto: '自动提取', originSleepLocal: '睡眠整理', originSleepAi: '模型整理', originManual: '人工记录', originApproved: '人工确认', originCorrection: '人工纠正', originImport: '导入', originLegacy: '旧版迁移', originLabelColon: '：',
        correctEditHint: '修改正文或类型会记为人工纠正：旧内容封存、旧文本加入墓碑，不再被自动学习。只改范围、置顶或标签不算纠正。',
        termsTitle: '术语概览', generalTerms: '跨主题通用术语', globalTerms: '全局高频术语', noTerms: '暂无', topicTerms: '主题术语',
        footer: '数据文件：', sessionMeta: '条用户消息', updated: '更新',
        done: '已完成', approvedNotice: '已确认候选，写入正式记忆。', rejectedNotice: '已忽略候选。', renamedNotice: '主题名称已保存。', mergedNotice: '主题已合并。', rebuiltNotice: '主题已重建。', splitNotice: '已为该会话新建主题。', updatedNotice: '条目已更新。', deletedNotice: '条目已删除。', feedbackNotice: '条目反馈已更新。',
        reviewTitle: 'AI 自检', reviewEnabled: '已开启', reviewDisabled: '未开启', reviewPending: '条建议待处理',
        reviewHint: '开启后按周或月调用你配置的模型检查已有记忆，给出摘要、问题和整理建议；默认关闭。报告只用于审阅，不会自动修改记忆，也不会作为证据注入提示。',
        reviewDisabledHint: '在 profile 的 cordis.patch.yml 中设置 reviewAi: true，并选择 reviewInterval: weekly 或 monthly 后生效；下面仍可查看历史报告。',
        reviewInterval: '自检周期', reviewWeekly: '每周', reviewMonthly: '每月', reviewLast: '上次自检', reviewNext: '下次自检', reviewNever: '尚未运行',
        reviewRunNow: '立即自检', reviewRunning: '自检中…', reviewNoReports: '还没有自检报告。开启并到达周期后会自动运行，也可以手动立即自检。',
        reviewLastError: '上次自检失败', reviewReport: '最新报告', reviewHistory: '历史报告', reviewFindings: '发现', reviewProposals: '建议',
        reviewNoFindings: '未发现问题。', reviewNoProposals: '没有整理建议。', reviewApply: '采纳', reviewDismiss: '忽略',
        reviewActionMerge: '合并', reviewActionCorrect: '纠正', reviewActionForget: '删除', reviewActionMarkOutdated: '标记过时', reviewActionMoveTopic: '移动主题',
        reviewStatusPending: '待确认', reviewStatusApplied: '已采纳', reviewStatusDismissed: '已忽略', reviewStatusFailed: '处理失败', reviewStatusInvalid: '建议失效',
        reviewConfidence: '置信度', reviewTriggerManual: '手动触发', reviewTriggerScheduled: '定期触发',
        reviewRunQueued: 'AI 自检完成。', reviewAppliedNotice: '已采纳自检建议。', reviewDismissedNotice: '已忽略自检建议。', colon: '：',
        loadError: '读取失败', actionError: '操作失败',
      },
      en: {
        subtitle: 'Automatic memory: auto-extracted and promoted by evidence; you only correct or delete (data stays on this machine)',
        workspace: 'Workspace', refresh: 'Refresh', export: 'Export backup', exportReady: 'Backup ready — click “Download JSON”.', download: 'Download JSON',
        loading: 'Loading…', noWorkspaces: 'No workspace memory exists yet. Use Nobody-Memory in a session, then come back and refresh.',
        summarySessions: 'Learned sessions', summaryMessages: 'User messages', summaryTerms: 'Terms', summaryTopics: 'Topics', summaryPending: 'Agent proposals pending', summaryEntries: 'Saved entries', summaryEpisodes: 'Conversation snippets',
        candidatesTitle: 'Agent proposals (awaiting confirmation)', candidatesHint: 'Only candidates explicitly proposed by the Agent appear here. Auto-extracted rules already enter tentative memory and promote automatically; they need no per-item confirmation.',
        candidatesEmpty: 'No pending candidates. Automatic memory goes straight to saved entries; Agent proposals appear here.',
        confirm: 'Confirm', ignore: 'Ignore', autoSource: 'Auto-extracted', agentSource: 'Agent proposed', pending: 'Pending', approved: 'Approved', rejected: 'Rejected',
        rejectConfirm: 'Ignore this candidate? It will not be remembered, and the same sentence will not be proposed automatically again.',
        mergeConfirm: 'Merge the “Into” topic into the “Keep” topic? Sessions, topic entries and candidates will all move with it.',
        topicsTitle: 'Automatic topics', topicsHint: 'Sessions cluster automatically by vocabulary and labels are generated for you — no confirmation needed. Expand the manual tools below only if you want to rename, merge, or rebuild.',
        manualTopicTools: 'Manual topic tools (optional)', manualTopicHint: 'These actions are optional intervention: rename, merge, rebuild, or split/move one session. Topics keep updating automatically when you do nothing.',
        autoTopicNote: 'Auto-clustered · no confirmation needed',
        rename: 'Save name', renamePlaceholder: 'Leave empty to restore the auto label', renameHint: 'Save an empty name to restore the auto label.', autoLabel: 'Auto label',
        mergeKeep: 'Keep topic', mergeDrop: 'Merge into', merge: 'Merge topics', rebuild: 'Rebuild topics',
        rebuildConfirm: 'Rebuild clusters every session again: custom topic names are reset and topic-scoped entries follow their source session where possible. Continue?',
        sessions: 'Show sessions', splitSession: 'Split into new topic', unassigned: 'Unassigned sessions', noTopics: 'No topics yet', sessionCount: 'sessions',
        moveTo: 'Move to…', moveOut: 'Remove from topic (unassigned)', moveToLabel: 'Move session', moveNotice: 'Session moved.',
        entriesTitle: 'Saved entries', entriesHint: 'Automatic memory promotes tentative → stable → core as evidence accumulates. Editing text or kind is a human correction (old content sealed and no longer auto-learned); deleting blocks the same text from automatically returning.', entriesEmpty: 'No saved entries.',
        pin: 'Pin', unpin: 'Unpin', edit: 'Edit', delete: 'Delete', save: 'Save', cancel: 'Cancel', text: 'Text', kind: 'Kind', scope: 'Scope', workspaceWide: 'Workspace-wide',
        pinnedLabel: 'Pinned', feedback: 'Feedback', markUseful: 'Useful', markWrong: 'Wrong', markOutdated: 'Outdated', restore: 'Restore', feedbackPlaceholder: 'Mark entry…',
        deleteConfirm: 'Delete this memory entry? This cannot be undone, and the same text will not be remembered automatically again.', active: 'Active', disputed: 'Disputed', outdated: 'Outdated', expired: 'Expired', superseded: 'Superseded',
        tierTentative: 'Tentative', tierStable: 'Stable', tierCore: 'Core',
        evidenceLabel: 'Evidence', sessionsLabel: 'independent sessions', originLabel: 'Origin', correctionsLabel: 'human corrections',
        originAuto: 'Auto-extracted', originSleepLocal: 'Sleep pass', originSleepAi: 'Model sleep pass', originManual: 'Manual', originApproved: 'Approved', originCorrection: 'Human correction', originImport: 'Imported', originLegacy: 'Legacy migrated', originLabelColon: ': ',
        correctEditHint: 'Changing text or kind is recorded as a human correction: old content is sealed, its old text is tombstoned and no longer auto-learned. Changing only scope, pin, or tags is not a correction.',
        termsTitle: 'Vocabulary', generalTerms: 'Cross-topic general terms', globalTerms: 'Workspace frequent terms', noTerms: 'None', topicTerms: 'Topic terms',
        footer: 'Data file: ', sessionMeta: 'user messages', updated: 'Updated',
        done: 'Done', approvedNotice: 'Candidate confirmed as memory.', rejectedNotice: 'Candidate ignored.', renamedNotice: 'Topic name saved.', mergedNotice: 'Topics merged.', rebuiltNotice: 'Topics rebuilt.', splitNotice: 'New topic created for that session.', updatedNotice: 'Entry updated.', deletedNotice: 'Entry deleted.', feedbackNotice: 'Entry feedback updated.',
        reviewTitle: 'AI self-review', reviewEnabled: 'On', reviewDisabled: 'Off', reviewPending: 'pending suggestions',
        reviewHint: 'When enabled, a weekly or monthly model review audits existing memories and returns a summary, findings, and cleanup suggestions; off by default. Reports are for review only — they never modify memories automatically or enter the prompt as evidence.',
        reviewDisabledHint: 'Enable it in the profile cordis.patch.yml with reviewAi: true and choose reviewInterval: weekly or monthly; past reports remain visible below.',
        reviewInterval: 'Interval', reviewWeekly: 'Weekly', reviewMonthly: 'Monthly', reviewLast: 'Last review', reviewNext: 'Next review', reviewNever: 'Not run yet',
        reviewRunNow: 'Run review now', reviewRunning: 'Reviewing…', reviewNoReports: 'No review reports yet. When enabled, the first automatic review runs after one interval; you can also run one now.',
        reviewLastError: 'Last review failed', reviewReport: 'Latest report', reviewHistory: 'Report history', reviewFindings: 'Findings', reviewProposals: 'Suggestions',
        reviewNoFindings: 'No findings.', reviewNoProposals: 'No cleanup suggestions.', reviewApply: 'Apply', reviewDismiss: 'Dismiss',
        reviewActionMerge: 'Merge', reviewActionCorrect: 'Correct', reviewActionForget: 'Forget', reviewActionMarkOutdated: 'Mark outdated', reviewActionMoveTopic: 'Move topic',
        reviewStatusPending: 'Pending', reviewStatusApplied: 'Applied', reviewStatusDismissed: 'Dismissed', reviewStatusFailed: 'Failed', reviewStatusInvalid: 'Invalid',
        reviewConfidence: 'Confidence', reviewTriggerManual: 'Manual', reviewTriggerScheduled: 'Scheduled',
        reviewRunQueued: 'AI self-review finished.', reviewAppliedNotice: 'Suggestion applied.', reviewDismissedNotice: 'Suggestion dismissed.', colon: ': ',
        loadError: 'Load failed', actionError: 'Action failed',
      },
    }

    const CSS = `
.nm-root{color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.55;padding:2px 2px 36px;max-width:980px;margin:0 auto;box-sizing:border-box}
.nm-root *{box-sizing:border-box}
.nm-head{display:flex;gap:14px;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;margin-bottom:14px}
.nm-title{font-size:22px;line-height:1.25;margin:0;font-weight:650;letter-spacing:-.01em}
.nm-sub{margin:5px 0 0;color:var(--dsw-alias-label-secondary);font-size:12px}
.nm-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.nm-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:5px 11px;font:inherit;font-size:12px;line-height:1.45;cursor:pointer;white-space:nowrap}
.nm-btn:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}
.nm-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.nm-btn:disabled{opacity:.5;cursor:default}
.nm-btn.primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary)}
.nm-btn.danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.nm-section{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:12px;padding:14px 16px;margin-top:14px}
.nm-section h2{font-size:15px;line-height:1.4;margin:0;font-weight:650;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.nm-hint{color:var(--dsw-alias-label-secondary);font-size:12px;margin:4px 0 0}
.nm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:8px;margin-top:12px}
.nm-stat{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2)}
.nm-stat b{display:block;font-size:20px;line-height:1.25;font-weight:650}
.nm-stat span{color:var(--dsw-alias-label-secondary);font-size:11px}
.nm-card{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);padding:10px 12px;margin-top:10px}
.nm-text{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}
.nm-badge{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 7px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);margin-right:5px;white-space:nowrap}
.nm-badge.brand{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.nm-badge.error{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary)}
.nm-badge.success{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary)}
.nm-badge.warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary)}
.nm-input,.nm-select,.nm-textarea{font:inherit;font-size:12px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:7px;padding:5px 8px;max-width:100%}
.nm-textarea{width:100%;min-height:64px;resize:vertical;display:block;margin-top:5px}
.nm-input:focus,.nm-select:focus,.nm-textarea:focus{outline:1px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.nm-input{min-width:0;flex:1 1 180px}
.nm-select{min-width:0;max-width:100%}
.nm-feedback{font-size:11px;padding:3px 6px;color:var(--dsw-alias-label-secondary)}
.nm-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}
.nm-chip{font-size:11px;border-radius:999px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);padding:1px 7px;color:var(--dsw-alias-label-secondary)}
.nm-error{border:1px solid var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);border-radius:8px;padding:8px 10px;margin-top:10px;background:var(--dsw-alias-bg-layer-1);font-size:12px;overflow-wrap:anywhere}
.nm-notice{border:1px solid var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);border-radius:8px;padding:8px 10px;margin-top:10px;background:var(--dsw-alias-bg-layer-1);font-size:12px}
.nm-muted{color:var(--dsw-alias-label-secondary);font-size:12px}
.nm-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;overflow-wrap:anywhere}
.nm-details{margin-top:8px}
.nm-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary);font-size:12px}
.nm-divider{border-top:1px solid var(--dsw-alias-border-l1);margin:8px 0}
.nm-actions{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:8px}
.nm-draft{margin-top:8px;display:flex;flex-direction:column;gap:6px}
.nm-subcard{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:8px 10px;margin-top:8px;background:var(--dsw-alias-bg-base)}
.nm-progress{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:10px}
.nm-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-brand-primary);display:inline-block}
@media (max-width:560px){.nm-section{padding:12px}.nm-head{align-items:stretch}.nm-title{font-size:20px}}
`

    function readLang(locale) {
      try {
        const active = String(locale?.getLocale?.()?.active || '').toLowerCase()
        return active.startsWith('zh') ? 'zh' : 'en'
      } catch { return 'zh' }
    }

    function useLang(locale) {
      const [lang, setLang] = useState(() => readLang(locale))
      useEffect(() => {
        let off
        try { off = locale?.subscribe?.(() => setLang(readLang(locale))) } catch { off = undefined }
        return () => { try { if (typeof off === 'function') off() } catch { /* disposed */ } }
      }, [locale])
      return lang
    }

    function makeT(lang) {
      const table = TEXT[lang] || TEXT.zh
      return (key) => table[key] ?? TEXT.en[key] ?? key
    }

    async function request(path, options) {
      const res = await fetch(API + path, { credentials: 'same-origin', ...(options || {}) })
      let data = null
      try { data = await res.json() } catch { data = null }
      if (!res.ok || !data || data.ok === false) {
        const message = data && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`
        const error = new Error(message)
        error.status = res.status
        throw error
      }
      return data
    }

    function Badge({ tone, children }) {
      return h('span', { className: 'nm-badge' + (tone ? ' ' + tone : '') }, children)
    }

    function sourceLabel(c, t) { return c.source === 'auto' ? t('autoSource') : t('agentSource') }
    const ORIGIN_KEY = {
      auto: 'originAuto', 'sleep-local': 'originSleepLocal', 'sleep-ai': 'originSleepAi',
      manual: 'originManual', approved: 'originApproved', correction: 'originCorrection',
      import: 'originImport', legacy: 'originLegacy',
    }
    function scopeLabel(scope, state, t) {
      if (!scope) return t('workspaceWide')
      return state.topicsById?.[scope]?.label ? `${state.topicsById[scope].label}（${scope}）` : scope
    }

    function CandidatesSection({ state, t, lang, runAction, busy }) {
      const pending = state.candidates.filter((c) => c.status === 'pending')
      if (pending.length === 0) return null
      return h('section', { className: 'nm-section', id: 'nm-candidates' },
        h('h2', null, t('candidatesTitle'), pending.length > 0 && h(Badge, { tone: 'brand' }, String(pending.length))),
        h('p', { className: 'nm-hint' }, t('candidatesHint')),
        pending.map((c) => h('div', { className: 'nm-card', key: c.id },
              h('div', { className: 'nm-row' },
                h(Badge, { tone: 'brand' }, KIND[lang]?.[c.kind] || c.kind),
                h(Badge, null, scopeLabel(c.topicId, state, t)),
                h(Badge, null, sourceLabel(c, t)),
                c.reason && h(Badge, null, c.reason),
              ),
              h('p', { className: 'nm-text' }, c.text),
              h('div', { className: 'nm-actions' },
                h('button', { type: 'button', className: 'nm-btn primary', disabled: Boolean(busy), onClick: () => runAction('approve_candidate', { id: c.id }, 'approvedNotice') }, t('confirm')),
                h('button', { type: 'button', className: 'nm-btn', disabled: Boolean(busy), onClick: () => { if (typeof window === 'undefined' || typeof window.confirm !== 'function' || window.confirm(t('rejectConfirm'))) runAction('reject_candidate', { id: c.id, reason: 'rejected in settings panel' }, 'rejectedNotice') } }, t('ignore')),
                h('span', { className: 'nm-muted nm-mono' }, c.id),
              ),
            )),
      )
    }

    function TopicSummary({ topic, t }) {
      return h('div', { className: 'nm-card' },
        h('div', { className: 'nm-row' },
          h('strong', { style: { fontSize: '13px', fontWeight: 650 } }, topic.label),
          h(Badge, null, topic.id),
          h(Badge, null, `${topic.sessionCount} ${t('sessionCount')}`),
          h(Badge, { tone: 'brand' }, t('autoTopicNote')),
        ),
        topic.terms.length > 0 && h('div', { className: 'nm-chips' },
          topic.terms.map((term) => h('span', { className: 'nm-chip', key: term.form }, term.form))),
      )
    }

    function TopicCard({ topic, topics, state, t, lang, runAction, busy }) {
      const [draft, setDraft] = useState(topic.label)
      useEffect(() => { setDraft(topic.label) }, [topic.label])
      const bound = busy ? true : false
      return h('div', { className: 'nm-card' },
        h('div', { className: 'nm-row', style: { alignItems: 'flex-start' } },
          h('input', {
            className: 'nm-input', value: draft, onChange: (e) => setDraft(e.target.value),
            placeholder: t('renamePlaceholder'), 'aria-label': `${t('rename')} ${topic.id}`, maxLength: 60,
          }),
          h('button', { type: 'button', className: 'nm-btn primary', disabled: bound, onClick: () => runAction('rename_topic', { topicId: topic.id, label: draft }, 'renamedNotice') }, t('rename')),
          draft !== '' && h('button', { type: 'button', className: 'nm-btn', disabled: bound, onClick: () => { setDraft(''); runAction('rename_topic', { topicId: topic.id, label: '' }, 'renamedNotice') } }, t('autoLabel')),
        ),
        h('p', { className: 'nm-hint' }, `${t('renameHint')} ${topic.id} · ${topic.sessionCount} ${t('sessionCount')}${topic.customLabel ? '' : ' · ' + t('autoLabel')}`),
        topic.terms.length > 0 && h('div', { className: 'nm-chips' },
          topic.terms.map((term) => h('span', { className: 'nm-chip', key: term.form }, term.form))),
        topic.sessions.length > 0 && h('details', { className: 'nm-details' },
          h('summary', null, `${t('sessions')}（${topic.sessions.length}）`),
          topic.sessions.map((session) => h('div', { className: 'nm-row', key: session.id, style: { marginTop: '6px' } },
            h('span', { className: 'nm-mono', title: session.id, style: { flex: '1 1 170px' } }, `${session.id.slice(0, 12)}… · ${session.userMessages} ${t('sessionMeta')}`),
            h('button', { type: 'button', className: 'nm-btn', disabled: bound, onClick: () => runAction('split_session', { sessionId: session.id }, 'splitNotice') }, t('splitSession')),
            h('select', {
              className: 'nm-select', disabled: bound, value: '', 'aria-label': `${t('moveToLabel')} ${session.id}`,
              onChange: (e) => {
                const target = e.target.value
                if (!target) return
                runAction('move_session', { sessionId: session.id, topicId: target === '__unassigned__' ? null : target }, 'moveNotice')
              },
            },
              h('option', { value: '' }, t('moveTo')),
              h('option', { value: '__unassigned__' }, t('moveOut')),
              topics.filter((x) => x.id !== topic.id).map((x) => h('option', { key: x.id, value: x.id }, `${x.label}（${x.id}）`)),
            ),
          )),
        ),
      )
    }

    function TopicsSection({ state, t, lang, runAction, busy }) {
      const [keepId, setKeepId] = useState('')
      const [dropId, setDropId] = useState('')
      useEffect(() => {
        if (keepId && !state.topics.some((x) => x.id === keepId)) setKeepId('')
        if (dropId && !state.topics.some((x) => x.id === dropId)) setDropId('')
      }, [state.topics, keepId, dropId])
      const canMerge = Boolean(keepId && dropId && keepId !== dropId && !busy)
      const doRebuild = () => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('rebuildConfirm'))) return
        runAction('rebuild_topics', {}, 'rebuiltNotice')
      }
      const doMerge = async () => {
        if (!canMerge) return
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('mergeConfirm'))) return
        const ok = await runAction('merge_topics', { keepId, dropId }, 'mergedNotice')
        if (ok) { setKeepId(''); setDropId('') }
      }
      return h('section', { className: 'nm-section', id: 'nm-topics' },
        h('h2', null, t('topicsTitle'), h(Badge, null, String(state.topics.length))),
        h('p', { className: 'nm-hint' }, t('topicsHint')),
        state.topics.length === 0
          ? h('p', { className: 'nm-muted', style: { marginTop: '10px' } }, t('noTopics'))
          : h(React.Fragment, null,
              state.topics.map((topic) => h(TopicSummary, { key: topic.id, topic, t })),
              h('details', { className: 'nm-details', style: { marginTop: '12px' } },
                h('summary', null, t('manualTopicTools')),
                h('p', { className: 'nm-hint' }, t('manualTopicHint')),
                h('div', { className: 'nm-row', style: { marginTop: '10px' } },
                  h('select', { className: 'nm-select', 'aria-label': t('mergeKeep'), value: keepId, onChange: (e) => setKeepId(e.target.value), disabled: Boolean(busy) },
                    h('option', { value: '' }, t('mergeKeep')),
                    state.topics.map((topic) => h('option', { key: topic.id, value: topic.id }, `${topic.label}（${topic.id}）`))),
                  h('select', { className: 'nm-select', 'aria-label': t('mergeDrop'), value: dropId, onChange: (e) => setDropId(e.target.value), disabled: Boolean(busy) },
                    h('option', { value: '' }, t('mergeDrop')),
                    state.topics.map((topic) => h('option', { key: topic.id, value: topic.id }, `${topic.label}（${topic.id}）`))),
                  h('button', { type: 'button', className: 'nm-btn', disabled: !canMerge, onClick: doMerge }, t('merge')),
                  h('button', { type: 'button', className: 'nm-btn', disabled: Boolean(busy), onClick: doRebuild }, t('rebuild')),
                ),
                state.topics.map((topic) => h(TopicCard, { key: topic.id, topic, topics: state.topics, state, t, lang, runAction, busy })),
              ),
            ),
      )
    }

    function EntryRow({ entry, state, t, lang, runAction, busy }) {
      const [editing, setEditing] = useState(false)
      const [draft, setDraft] = useState({ text: entry.text, kind: entry.kind, topicId: entry.topicId || '', pinned: entry.pinned })
      useEffect(() => {
        if (!editing) setDraft({ text: entry.text, kind: entry.kind, topicId: entry.topicId || '', pinned: entry.pinned })
      }, [entry.text, entry.kind, entry.topicId, entry.pinned, editing])
      const startEdit = () => { setDraft({ text: entry.text, kind: entry.kind, topicId: entry.topicId || '', pinned: entry.pinned }); setEditing(true) }
      const saveEdit = async () => {
        const ok = await runAction('update_entry', { id: entry.id, text: draft.text, kind: draft.kind, topicId: draft.topicId || null, pinned: draft.pinned === true }, 'updatedNotice')
        if (ok) setEditing(false)
      }
      const del = () => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('deleteConfirm'))) return
        runAction('delete_entry', { id: entry.id }, 'deletedNotice')
      }
      const togglePin = () => runAction('update_entry', { id: entry.id, pinned: !entry.pinned }, 'updatedNotice')
      const expired = Number.isFinite(entry.expiresAt) && entry.expiresAt <= Date.now()
      const statusTone = expired ? 'warn' : entry.status === 'active' ? 'success' : 'warn'
      const tierKey = entry.tier === 'tentative' ? 'tierTentative' : entry.tier === 'core' ? 'tierCore' : 'tierStable'
      const originKey = ORIGIN_KEY[entry.origin] || 'originManual'
      return h('div', { className: 'nm-card' },
        h('div', { className: 'nm-row' },
          h(Badge, { tone: 'brand' }, KIND[lang]?.[entry.kind] || entry.kind),
          h(Badge, { tone: statusTone }, t(expired ? 'expired' : entry.status) || entry.status),
          entry.status === 'active' && h(Badge, { tone: entry.tier === 'core' ? 'brand' : entry.tier === 'tentative' ? 'warn' : null }, t(tierKey)),
          entry.pinned && h(Badge, { tone: 'brand' }, t('pinnedLabel')),
          h(Badge, null, scopeLabel(entry.topicId, state, t)),
          h('span', { className: 'nm-muted nm-mono' }, entry.id),
        ),
        editing
          ? h('div', { className: 'nm-draft' },
              h('label', { className: 'nm-muted' }, t('text')),
              h('textarea', { className: 'nm-textarea', 'aria-label': t('text'), value: draft.text, onChange: (e) => setDraft({ ...draft, text: e.target.value }), maxLength: 400 }),
              h('div', { className: 'nm-row' },
                h('select', { className: 'nm-select', 'aria-label': t('kind'), value: draft.kind, onChange: (e) => setDraft({ ...draft, kind: e.target.value }) },
                  Object.keys(KIND[lang] || KIND.en).map((k) => h('option', { key: k, value: k }, KIND[lang]?.[k] || k))),
                h('select', { className: 'nm-select', 'aria-label': t('scope'), value: draft.topicId, onChange: (e) => setDraft({ ...draft, topicId: e.target.value }) },
                  h('option', { value: '' }, t('workspaceWide')),
                  state.topics.map((topic) => h('option', { key: topic.id, value: topic.id }, `${topic.label}（${topic.id}）`))),
                h('label', { className: 'nm-row', style: { gap: '4px', fontSize: '12px' } },
                  h('input', { type: 'checkbox', checked: draft.pinned === true, onChange: (e) => setDraft({ ...draft, pinned: e.target.checked }) }),
                  t('pinnedLabel')),
              ),
              h('p', { className: 'nm-hint', style: { margin: 0 } }, t('correctEditHint')),
              h('div', { className: 'nm-actions' },
                h('button', { type: 'button', className: 'nm-btn primary', disabled: Boolean(busy), onClick: saveEdit }, t('save')),
                h('button', { type: 'button', className: 'nm-btn', disabled: Boolean(busy), onClick: () => setEditing(false) }, t('cancel')),
              ),
            )
          : h('p', { className: 'nm-text' }, entry.text),
        !editing && h('p', { className: 'nm-muted', style: { margin: '2px 0' } },
          `${t('evidenceLabel')} ${entry.evidenceCount ?? 1} · ${entry.independentSessions ?? 0} ${t('sessionsLabel')} · ${t('originLabel')}${t('originLabelColon')}${t(originKey)}${entry.correctionCount ? ` · ${t('correctionsLabel')} ${entry.correctionCount}` : ''}${expired ? ` · ${t('expired')}` : ''}`),
        !editing && h('div', { className: 'nm-actions' },
          entry.status !== 'superseded' && h('button', { type: 'button', className: 'nm-btn', disabled: Boolean(busy), 'aria-label': `${entry.pinned ? t('unpin') : t('pin')} ${entry.id}`, onClick: togglePin }, entry.pinned ? t('unpin') : t('pin')),
          entry.status !== 'superseded' && h('button', { type: 'button', className: 'nm-btn', disabled: Boolean(busy), 'aria-label': `${t('edit')} ${entry.id}`, onClick: startEdit }, t('edit')),
          h('button', { type: 'button', className: 'nm-btn danger', disabled: Boolean(busy), 'aria-label': `${t('delete')} ${entry.id}`, onClick: del }, t('delete')),
          entry.status !== 'superseded' && h('select', { className: 'nm-select nm-feedback', 'aria-label': `${t('feedback')} ${entry.id}`, value: '', disabled: Boolean(busy), onChange: (e) => { if (e.target.value) runAction('feedback_entry', { id: entry.id, verdict: e.target.value }, 'feedbackNotice') } },
            h('option', { value: '' }, t('feedbackPlaceholder')),
            h('option', { value: 'useful' }, t('markUseful')),
            h('option', { value: 'wrong' }, t('markWrong')),
            h('option', { value: 'outdated' }, t('markOutdated')),
            h('option', { value: 'restore' }, t('restore')),
          ),
        ),
      )
    }

    function EntriesSection({ state, t, lang, runAction, busy }) {
      return h('section', { className: 'nm-section', id: 'nm-entries' },
        h('h2', null, t('entriesTitle'), h(Badge, null, String(state.entries.length))),
        h('p', { className: 'nm-hint' }, t('entriesHint')),
        state.entries.length === 0
          ? h('p', { className: 'nm-muted', style: { marginTop: '10px' } }, t('entriesEmpty'))
          : state.entries.map((entry) => h(EntryRow, { key: entry.id, entry, state, t, lang, runAction, busy })),
      )
    }

    function TermsSection({ state, t }) {
      const renderTerms = (title, terms) => h('div', null,
        h('h3', { style: { fontSize: '12px', margin: '12px 0 0', fontWeight: 600 } }, title),
        terms.length
          ? h('div', { className: 'nm-chips' }, terms.map((term) => h('span', { className: 'nm-chip', key: term.form }, `${term.form}${term.sessions ? ` · ${term.sessions}` : ''}`)))
          : h('p', { className: 'nm-muted' }, t('noTerms')),
      )
      return h('section', { className: 'nm-section', id: 'nm-terms' },
        h('h2', null, t('termsTitle')),
        renderTerms(t('generalTerms'), state.generalTerms || []),
        renderTerms(t('globalTerms'), state.globalTerms || []),
      )
    }

    function formatTime(value, t) {
      if (!Number.isFinite(value)) return t('reviewNever')
      try { return new Date(value).toLocaleString() } catch { return new Date(value).toISOString() }
    }

    function reviewIntervalLabel(value, t) {
      return value === 'monthly' ? t('reviewMonthly') : t('reviewWeekly')
    }

    function reviewActionLabel(action, t) {
      const map = {
        merge: 'reviewActionMerge', correct: 'reviewActionCorrect', forget: 'reviewActionForget',
        mark_outdated: 'reviewActionMarkOutdated', move_topic: 'reviewActionMoveTopic',
      }
      return t(map[action] || action)
    }

    function reviewStatusLabel(status, t) {
      const map = {
        pending: 'reviewStatusPending', applied: 'reviewStatusApplied', dismissed: 'reviewStatusDismissed',
        failed: 'reviewStatusFailed', invalid: 'reviewStatusInvalid',
      }
      return t(map[status] || status)
    }

    function ReviewSection({ state, t, runReviewAction, busy }) {
      const review = state.review
      if (!review) return null
      const reports = Array.isArray(review.reports) ? review.reports : []
      const latest = reports[0] || null
      const pending = latest ? (latest.proposals || []).filter((proposal) => proposal.status === 'pending') : []
      const renderReport = (report) => h('div', { className: 'nm-card', key: report.id || 'report' },
        h('div', { className: 'nm-row' },
          h(Badge, { tone: 'brand' }, report.trigger === 'manual' ? t('reviewTriggerManual') : t('reviewTriggerScheduled')),
          h(Badge, null, reviewIntervalLabel(report.interval, t)),
          h('span', { className: 'nm-muted' }, formatTime(report.createdAt, t)),
          report.model && h('span', { className: 'nm-muted nm-mono' }, `${report.provider || ''}/${report.model}`),
        ),
        h('p', { className: 'nm-text' }, report.summary || ''),
        (report.findings || []).length > 0
          ? h(React.Fragment, null,
              h('h3', { style: { fontSize: '12px', margin: '10px 0 0', fontWeight: 600 } }, `${t('reviewFindings')}（${report.findings.length}）`),
              report.findings.map((finding) => h('div', { className: 'nm-subcard', key: finding.id },
                h('div', { className: 'nm-row' },
                  h(Badge, { tone: finding.severity === 'high' ? 'error' : finding.severity === 'medium' ? 'warn' : null }, finding.severity || 'medium'),
                  h(Badge, null, finding.type || 'other'),
                  (finding.entryIds || []).map((id) => h('span', { className: 'nm-muted nm-mono', key: id }, id)),
                ),
                h('p', { className: 'nm-text' }, finding.reason || ''),
              )),
            )
          : h('p', { className: 'nm-muted' }, t('reviewNoFindings')),
        (report.proposals || []).length > 0
          ? h(React.Fragment, null,
              h('h3', { style: { fontSize: '12px', margin: '10px 0 0', fontWeight: 600 } }, `${t('reviewProposals')}（${report.proposals.length}）`),
              report.proposals.map((proposal) => h('div', { className: 'nm-subcard', key: proposal.id },
                h('div', { className: 'nm-row' },
                  h(Badge, { tone: proposal.status === 'pending' ? 'brand' : null }, reviewActionLabel(proposal.action, t)),
                  h(Badge, { tone: proposal.status === 'pending' ? 'warn' : proposal.status === 'applied' ? 'success' : null }, reviewStatusLabel(proposal.status, t)),
                  h('span', { className: 'nm-muted nm-mono' }, proposal.id),
                  Number.isFinite(proposal.confidence) && h('span', { className: 'nm-muted' }, `${t('reviewConfidence')} ${Math.round(proposal.confidence * 100)}%`),
                ),
                h('div', { className: 'nm-row', style: { marginTop: '4px' } },
                  (proposal.entryIds || []).map((id) => h('span', { className: 'nm-chip', key: id }, id)),
                  proposal.topicId && h('span', { className: 'nm-chip' }, proposal.topicId),
                ),
                proposal.text && h('p', { className: 'nm-text' }, `→ ${proposal.text}`),
                proposal.reason && h('p', { className: 'nm-hint' }, proposal.reason),
                proposal.status === 'pending' && h('div', { className: 'nm-actions' },
                  h('button', { type: 'button', className: 'nm-btn primary', disabled: Boolean(busy), onClick: () => runReviewAction('apply_proposal', { id: proposal.id }, 'reviewAppliedNotice') }, t('reviewApply')),
                  h('button', { type: 'button', className: 'nm-btn', disabled: Boolean(busy), onClick: () => runReviewAction('dismiss_proposal', { id: proposal.id }, 'reviewDismissedNotice') }, t('reviewDismiss')),
                ),
              )),
            )
          : h('p', { className: 'nm-muted' }, t('reviewNoProposals')),
      )
      return h('section', { className: 'nm-section', id: 'nm-review' },
        h('h2', null, t('reviewTitle'),
          h(Badge, { tone: review.enabled ? 'success' : null }, review.enabled ? t('reviewEnabled') : t('reviewDisabled')),
          pending.length > 0 && h(Badge, { tone: 'brand' }, `${pending.length} ${t('reviewPending')}`),
        ),
        h('p', { className: 'nm-hint' }, t('reviewHint')),
        h('div', { className: 'nm-row', style: { marginTop: '8px' } },
          h('span', { className: 'nm-muted' }, `${t('reviewInterval')}${t('colon')}${reviewIntervalLabel(review.interval, t)}`),
          h('span', { className: 'nm-muted' }, `${t('reviewLast')}${t('colon')}${formatTime(review.lastSuccessAt || review.lastAttemptAt, t)}`),
          h('span', { className: 'nm-muted' }, `${t('reviewNext')}${t('colon')}${formatTime(review.nextDueAt, t)}`),
        ),
        !review.enabled && h('p', { className: 'nm-muted' }, t('reviewDisabledHint')),
        review.lastError && h('div', { className: 'nm-error', role: 'status' }, `${t('reviewLastError')}${t('colon')}${review.lastError}`),
        h('div', { className: 'nm-actions' },
          h('button', {
            type: 'button', className: 'nm-btn primary',
            disabled: Boolean(busy) || !review.enabled || review.running,
            onClick: () => runReviewAction('run', {}, 'reviewRunQueued'),
          }, review.running ? t('reviewRunning') : t('reviewRunNow')),
        ),
        !latest
          ? h('p', { className: 'nm-muted' }, t('reviewNoReports'))
          : h(React.Fragment, null,
              h('h3', { style: { fontSize: '12px', margin: '12px 0 0', fontWeight: 600 } }, t('reviewReport')),
              renderReport(latest),
              reports.length > 1 && h('details', { className: 'nm-details' },
                h('summary', null, `${t('reviewHistory')}（${reports.length - 1}）`),
                reports.slice(1).map((report) => h('p', { key: report.id, className: 'nm-text nm-muted' }, `${formatTime(report.createdAt, t)} · ${report.summary || ''}`)),
              ),
            ),
      )
    }

    function Panel(props) {
      const lang = useLang(props.locale)
      const t = makeT(lang)
      const [workspaces, setWorkspaces] = useState([])
      const [workspaceKey, setWorkspaceKey] = useState('')
      const [state, setState] = useState(null)
      const [csrf, setCsrf] = useState('')
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [download, setDownload] = useState(null)
      const [reloadTick, setReloadTick] = useState(0)

      useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            const data = await request('/workspaces')
            if (!alive) return
            setWorkspaces(data.workspaces || [])
            setCsrf(data.csrf || '')
            setWorkspaceKey((prev) => (prev && data.workspaces.some((w) => w.key === prev)) ? prev : (data.workspaces[0]?.key || ''))
            if (!data.workspaces.length) { setState(null); setLoading(false) }
          } catch (err) {
            if (alive) { setError(`${t('loadError')}: ${err.message}`); setLoading(false) }
          }
        })()
        return () => { alive = false }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [reloadTick])

      useEffect(() => {
        if (!workspaceKey) return
        let alive = true
        ;(async () => {
          try {
            setLoading(true)
            const data = await request('/state?workspace=' + encodeURIComponent(workspaceKey))
            if (!alive) return
            setState(data.state)
            setCsrf(data.csrf || '')
            setError('')
            setLoading(false)
          } catch (err) {
            if (alive) { setError(`${t('loadError')}: ${err.message}`); setLoading(false) }
          }
        })()
        return () => { alive = false }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [workspaceKey, reloadTick])

      useEffect(() => () => { if (download?.url) URL.revokeObjectURL(download.url) }, [download])

      const refresh = () => { setNotice(''); setError(''); setReloadTick((x) => x + 1) }

      const refreshList = async () => {
        try {
          const data = await request('/workspaces')
          setWorkspaces(data.workspaces || [])
          setCsrf(data.csrf || '')
        } catch { /* keep the current state; next action will report */ }
      }

      async function runAction(action, extra, successKey) {
        if (busy) return false
        setBusy(action)
        setError('')
        setNotice('')
        try {
          const data = await request('/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-nobody-memory-csrf': csrf },
            body: JSON.stringify({ workspace: workspaceKey, action, ...extra }),
          })
          if (data.state) setState(data.state)
          setNotice(successKey ? t(successKey) : t('done'))
          refreshList()
          return true
        } catch (err) {
          setError(`${t('actionError')}: ${err.message}`)
          return false
        } finally {
          setBusy('')
        }
      }

      async function runReviewAction(action, extra, successKey) {
        if (busy) return false
        setBusy('review:' + action)
        setError('')
        setNotice('')
        try {
          const data = await request('/review', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-nobody-memory-csrf': csrf },
            body: JSON.stringify({ workspace: workspaceKey, action, ...extra }),
          })
          if (data.state) setState(data.state)
          setNotice(successKey ? t(successKey) : t('done'))
          refreshList()
          return true
        } catch (err) {
          setError(`${t('actionError')}: ${err.message}`)
          return false
        } finally {
          setBusy('')
        }
      }

      async function exportBackup() {
        if (!workspaceKey || busy) return
        setBusy('export')
        setError('')
        setNotice('')
        try {
          const data = await request('/export?workspace=' + encodeURIComponent(workspaceKey))
          const blob = new Blob([JSON.stringify(data.data, null, 2)], { type: 'application/json' })
          setDownload({ url: URL.createObjectURL(blob), filename: data.filename })
          setNotice(t('exportReady'))
        } catch (err) {
          setError(`${t('actionError')}: ${err.message}`)
        } finally {
          setBusy('')
        }
      }

      const onWorkspaceChange = (key) => {
        setWorkspaceKey(key)
        setState(null)
        setNotice('')
        setError('')
        setDownload(null)
      }

      return h('div', { className: 'nm-root' },
        h('style', null, CSS),
        h('div', { className: 'nm-head' },
          h('div', null,
            h('h1', { className: 'nm-title' }, 'Nobody-Memory'),
            h('p', { className: 'nm-sub' }, t('subtitle')),
          ),
          h('div', { className: 'nm-row' },
            workspaces.length > 0 && h('select', {
              className: 'nm-select', 'aria-label': t('workspace'), value: workspaceKey,
              onChange: (e) => onWorkspaceChange(e.target.value), disabled: Boolean(busy),
              style: { maxWidth: '260px' },
            }, workspaces.map((w) => h('option', { key: w.key, value: w.key }, `${w.title} — ${w.path}`))),
            h('button', { type: 'button', className: 'nm-btn', onClick: refresh, disabled: Boolean(busy) || loading }, t('refresh')),
            h('button', { type: 'button', className: 'nm-btn', onClick: exportBackup, disabled: Boolean(busy) || !state }, t('export')),
          ),
        ),
        error && h('div', { className: 'nm-error', role: 'alert' }, error),
        notice && h('div', { className: 'nm-notice', role: 'status' }, notice),
        download && h('div', { className: 'nm-row', style: { marginTop: '8px' } },
          h('a', { className: 'nm-btn primary', href: download.url, download: download.filename }, t('download')),
          h('span', { className: 'nm-muted nm-mono' }, download.filename),
        ),
        loading && !state && h('div', { className: 'nm-progress', role: 'status' }, h('span', { className: 'nm-dot' }), t('loading')),
        !loading && !error && !workspaces.length && h('section', { className: 'nm-section' }, h('p', { className: 'nm-muted', style: { margin: 0 } }, t('noWorkspaces'))),
        state && h(React.Fragment, null,
          h('div', { className: 'nm-grid' },
            h('div', { className: 'nm-stat' }, h('b', null, String(state.workspace.sessions)), h('span', null, t('summarySessions'))),
            h('div', { className: 'nm-stat' }, h('b', null, String(state.workspace.stats?.userMessages ?? 0)), h('span', null, t('summaryMessages'))),
            h('div', { className: 'nm-stat' }, h('b', null, String(state.workspace.terms)), h('span', null, t('summaryTerms'))),
            h('div', { className: 'nm-stat' }, h('b', null, String(state.topics.length)), h('span', null, t('summaryTopics'))),
            h('div', { className: 'nm-stat' }, h('b', null, String(state.workspace.pendingCandidates)), h('span', null, t('summaryPending'))),
            h('div', { className: 'nm-stat' }, h('b', null, String(state.entries.length)), h('span', null, t('summaryEntries'))),
            h('div', { className: 'nm-stat' }, h('b', null, String(state.workspace.episodes ?? 0)), h('span', null, t('summaryEpisodes'))),
          ),
          h(ReviewSection, { state, t, runReviewAction, busy }),
          h(CandidatesSection, { state, t, lang, runAction, busy }),
          h(EntriesSection, { state, t, lang, runAction, busy }),
          h(TopicsSection, { state, t, lang, runAction, busy }),
          h(TermsSection, { state, t }),
          h('p', { className: 'nm-muted', style: { marginTop: '12px' } },
            t('footer'), h('span', { className: 'nm-mono' }, state.workspace.file),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const locale = ctx.locale
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id: 'nobody-memory', order: 95, label: () => 'Nobody-Memory' },
          (props) => h(Panel, { ...props, locale }),
        ))
      },
    }
  },
})
