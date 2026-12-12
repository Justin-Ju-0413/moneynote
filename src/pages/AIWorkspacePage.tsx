import { useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ShieldCheck, Tags, CopyX, CalendarRange } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Toggle } from '@/components/ui/Toggle'
import { EmptyState } from '@/components/ui/EmptyState'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/toast-context'
import { useAIWorkspace } from '@/hooks/useAIWorkspace'
import { undoReviewedCategory } from '@/db/repos/audit'
import { db } from '@/db'
import type { Transaction } from '@/db/types'
import { useCategories } from '@/hooks/useCategories'
import { formatAmountSigned } from '@/utils/format'
import type { AuditTask, AiSuggestion, SuggestionType } from '@/llm/types'

const EMPTY_TX_MAP: Map<number, Transaction> = new Map()

// 任务图标用 lucide；色值走语义 token（index.css --color-task-*，暗色自动提亮）
const TASKS: { task: AuditTask; label: string; desc: string; icon: LucideIcon; color: string }[] = [
  { task: 'audit', label: '综合审计', desc: '异常 + 重复 + 分类', icon: ShieldCheck, color: 'var(--color-task-anomaly)' },
  { task: 'categorize', label: '自动归类', desc: '批量分类建议', icon: Tags, color: 'var(--color-task-category)' },
  { task: 'dedupe', label: '智能查重', desc: 'AI 找重复流水', icon: CopyX, color: 'var(--color-task-duplicate)' },
  { task: 'analyzeMonth', label: '月度摘要', desc: '本月消费总结', icon: CalendarRange, color: 'var(--color-task-summary)' },
]

const TYPE_META: Record<SuggestionType, { label: string; color: string }> = {
  category: { label: '分类建议', color: 'var(--color-task-category)' },
  duplicate: { label: '疑似重复', color: 'var(--color-task-duplicate)' },
  anomaly: { label: '异常提醒', color: 'var(--color-task-anomaly)' },
  summary: { label: '月度摘要', color: 'var(--color-task-summary)' },
}

// CSS 变量色值转半透明 tint 底（hex+alpha 拼接对 var() 无效，统一走 color-mix）
const tint = (color: string) => `color-mix(in srgb, ${color} 10%, transparent)`

export function AIWorkspacePage() {
  const { showToast } = useToast()
  const {
    pendingSuggestions,
    running,
    error,
    notice,
    ready,
    saveConfig,
    progress,
    streamingSummary,
    forceRefresh,
    setForceRefresh,
    selectedMonth,
    setSelectedMonth,
    runTask,
    applySuggestion,
    dismissSuggestion,
    clearAll,
    cleanupProcessed,
    hasApiKey,
    privacyMode,
  } = useAIWorkspace()

  const txCount = useLiveQuery(() => db.transactions.count()) ?? 0
  const linkedIds = [...new Set(pendingSuggestions.flatMap(s => s.transactionIds))].sort((a, b) => a - b).join(',')
  const txMap = useLiveQuery(async () => {
    if (!linkedIds) return EMPTY_TX_MAP
    const map = new Map<number, Transaction>()
    const rows = await db.transactions.bulkGet(linkedIds.split(',').map(Number))
    for (const tx of rows) if (tx?.id !== undefined) map.set(tx.id, tx)
    return map
  }, [linkedIds]) ?? EMPTY_TX_MAP
  const [merging, setMerging] = useState<AiSuggestion | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  const handleRun = async (task: AuditTask) => {
    if (running) return
    await runTask(task)
  }

  const handleApply = async (s: AiSuggestion) => {
    try {
      const undo = await applySuggestion(s)
      showToast('已应用建议', 'success', undo ? {
        label: '撤销',
        onClick: async () => {
          try {
            await undoReviewedCategory(undo)
            showToast('已恢复原分类', 'success')
          } catch { showToast('记录已变化，无法撤销。请到明细中核对。', 'error') }
        },
      } : undefined)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '未能应用建议', 'error')
    } finally {
      setMerging(null)
    }
  }

  const handleDismiss = async (id: number) => {
    await dismissSuggestion(id)
  }

  const handleClear = () => setConfirmClear(true)
  const doClear = async () => {
    await clearAll()
    showToast('已清空')
    setConfirmClear(false)
  }

  const handleCleanupProcessed = async () => {
    await cleanupProcessed()
    showToast('已清除已处理建议')
  }

  const handlePrivacyToggle = async () => {
    try {
      await saveConfig({ privacyMode: !privacyMode })
      showToast(privacyMode ? '已关闭脱敏' : '已开启脱敏', 'info')
    } catch {
      showToast('脱敏设置未保存，请重试', 'error')
    }
  }

  return (
    <div>
      <PageHeader title="AI 工作台" subtitle="统一运行审计、归类、查重与月度摘要" />
      <div className="px-5 space-y-5 md:px-8 md:space-y-6 lg:px-10 lg:space-y-8">
        {/* 任务区 */}
        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-medium text-accent">任务</h3>
              <p className="mt-1 text-xs text-text-muted">
                {!ready ? '读取配置中…' : hasApiKey ? `已配置在线 AI · 共 ${txCount} 笔流水` : `本地模式 · 共 ${txCount} 笔流水`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={privacyMode ? 'text-xs text-text-secondary' : 'text-xs text-warning'}>
                {privacyMode ? '发送前脱敏' : '脱敏已关闭'}
              </span>
              <Toggle
                checked={privacyMode}
                disabled={!ready || running}
                onChange={handlePrivacyToggle}
                label="发送前脱敏"
                title="对发送的备注遮盖手机号、长号码等信息"
              />
            </div>
          </div>

          {hasApiKey && <p className="mb-3 text-xs leading-relaxed text-text-muted">
            {privacyMode ? '在线分析会发送流水信息，备注中的手机号和长号码等会被遮盖。' : '在线分析会将流水和原始备注发送到已配置的服务商。'}
          </p>}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {TASKS.map((t) => (
              <button
                key={t.task}
                disabled={!ready || running || txCount === 0}
                onClick={() => handleRun(t.task)}
                aria-label={t.label}
                className={`flex flex-col items-start gap-1 p-3 rounded-xl border text-left transition-colors ${
                  running
                    ? 'border-primary-200/30 opacity-50'
                    : 'border-primary-300/50 hover:bg-primary-50/40 hover:border-primary-400'
                }`}
              >
                <span
                  aria-hidden="true"
                  className="flex items-center justify-center w-8 h-8 rounded-lg"
                  style={{ backgroundColor: tint(t.color), color: t.color }}
                >
                  <t.icon size={18} />
                </span>
                <span className="text-xs font-medium text-text">{t.label}</span>
                <span className="text-[10px] text-text-muted">{t.desc}</span>
              </button>
            ))}
          </div>

          {/* 月度摘要的月份选择 */}
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <label className="text-[11px] text-text-muted">摘要月份</label>
            <input
              type="month"
              aria-label="摘要月份"
              disabled={running}
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-2 py-1 border border-primary-300/50 text-xs bg-transparent text-text outline-none"
            />
            <span className="text-[10px] text-text-muted">用于「月度摘要」任务</span>
          </div>

          {running && (
            <p className="text-[10px] text-accent mt-3 animate-pulse">
              {hasApiKey ? '分析中…' : '本地分析中…'}{progress ? ` (${progress.current}/${progress.total})` : ''}
            </p>
          )}
          {/* 月度摘要流式呈现:AI 增量输出渐进显示,完成后定稿为下方摘要建议卡 */}
          {running && streamingSummary !== null && (
            <div className="mt-3 rounded-2xl border border-primary-200/40 bg-primary-50/40 px-3.5 py-2.5 text-xs text-text leading-relaxed whitespace-pre-wrap break-words">
              {streamingSummary || 'AI 正在生成月度摘要…'}
              <span
                aria-hidden="true"
                className="inline-block w-1.5 h-3 ml-0.5 align-text-bottom bg-primary-500/70 rounded-sm animate-pulse"
              />
            </div>
          )}
          {error && (
            <p className="text-[10px] text-danger mt-3">提示：{error}</p>
          )}
          {!running && notice && <p role="status" className="mt-3 text-xs text-accent">{notice}</p>}

          {/* 强制刷新开关 */}
          <label className="flex items-center gap-2 mt-3 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={forceRefresh && hasApiKey}
              disabled={running || !hasApiKey}
              onChange={(e) => setForceRefresh(e.target.checked)}
              className="accent-primary-600"
            />
            <span className="text-xs text-text-muted">{hasApiKey ? '强制刷新（忽略缓存，重新调用 AI）' : '本地模式不会调用在线模型'}</span>
          </label>
        </Card>

        {/* 待审核建议 */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-medium text-accent">
              待审核建议 · {pendingSuggestions.length}
            </h3>
            {pendingSuggestions.length > 0 && (
              <div className="flex gap-3">
                <button disabled={running} className="text-xs text-text-muted hover:text-accent" onClick={handleCleanupProcessed}>
                  清除已处理
                </button>
                <button disabled={running} className="text-xs text-text-muted hover:text-danger" onClick={handleClear}>
                  清空
                </button>
              </div>
            )}
          </div>

          {pendingSuggestions.length === 0 ? (
            <Card>
              <EmptyState
                title="暂无待审核建议"
                description="运行上方任务后，AI 建议会出现在这里供你逐条确认"
              />
            </Card>
          ) : (
            <div className="space-y-2.5">
              {pendingSuggestions.map((s) => (
                <SuggestionCard
                  key={s.id}
                  suggestion={s}
                  txMap={txMap}
                  onApply={() => s.type === 'duplicate' ? setMerging(s) : void handleApply(s)}
                  onDismiss={() => s.id !== undefined && handleDismiss(s.id)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!merging}
        title="确认合并重复交易"
        message={merging ? merging.transactionIds.map((id, index) => {
          const tx = txMap.get(id)
          const label = index === 0 ? '保留' : '删除'
          return tx ? `${label} #${id} · ${tx.date} ${tx.time ?? ''} · ${formatAmountSigned(tx.amount, tx.type)} · ${tx.note || '无备注'}`
            : `#${id} 记录已变化，需重新分析`
        }).join('\n') + '\n将删除同组其余记录，请确认属于同一笔交易。' : ''}
        confirmText="确认合并"
        danger
        onConfirm={() => { if (merging) void handleApply(merging) }}
        onCancel={() => setMerging(null)}
      />
      <ConfirmDialog
        open={confirmClear}
        title="清空建议"
        message="清空所有建议和审计缓存？不会删除账本中的交易。"
        confirmText="清空"
        danger
        onConfirm={doClear}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}

interface SuggestionCardProps {
  suggestion: AiSuggestion
  txMap: Map<number, Transaction>
  onApply: () => void
  onDismiss: () => void
}

function SuggestionCard({ suggestion, txMap, onApply, onDismiss }: SuggestionCardProps) {
  const { getInfo } = useCategories()
  const meta = TYPE_META[suggestion.type]
  const isSummary = suggestion.type === 'summary'
  const txs = suggestion.transactionIds
    .map((id) => txMap.get(id))
    .filter((t): t is NonNullable<typeof t> => !!t)

  return (
    <Card>
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="flex items-center gap-2">
          <Badge color={meta.color}>{meta.label}</Badge>
          <span className="text-[10px] text-text-muted">
            {suggestion.source === 'model' ? '在线模型' : suggestion.source === 'local' ? '本地规则' : '旧版建议'} · 置信度 {Math.round(suggestion.confidence * 100)}%
          </span>
        </div>
      </div>

      {/* 摘要类：突出展示结论 */}
      {isSummary && (
        <p className="text-sm font-heading text-heading mb-2">{suggestion.result}</p>
      )}

      {/* 分类建议：展示建议分类 */}
      {suggestion.type === 'category' && (
        <p className="text-xs text-text mb-2">
          建议分类为
          <span className="font-heading text-accent mx-1">
            {getInfo(suggestion.result).name}
          </span>
        </p>
      )}

      {/* 关联流水 */}
      {txs.length > 0 && (
        <div className="space-y-1 mb-2">
          {txs.slice(0, 3).map((t) => (
            <div key={t.id} className="flex items-center justify-between text-[10px] text-text-muted">
              <span className="truncate max-w-[60%]">{t.note || '(无备注)'}</span>
              <span className="font-heading text-text">{formatAmountSigned(t.amount, t.type)}</span>
            </div>
          ))}
          {txs.length > 3 && <p className="text-[10px] text-text-placeholder">等 {txs.length} 笔</p>}
        </div>
      )}

      <p className="break-words text-xs text-text-secondary leading-relaxed mb-3">{suggestion.reason}</p>
      {!suggestion.snapshot && <p className="mb-2 text-xs text-warning">旧建议缺少原交易校验信息，请忽略并重新分析。</p>}

      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={!suggestion.snapshot} onClick={onApply} className="flex-1">
          {suggestion.type === 'category' ? '应用' : suggestion.type === 'duplicate' ? '合并去重' : '确认'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDismiss} className="flex-1">
          忽略
        </Button>
      </div>
    </Card>
  )
}
