import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useToday } from '@/hooks/useToday'
import { budgetStatus, cents, historyUrl, monthRange, parseMoney, yuan } from '@/utils/ledger'
import { saveMonthlyBudget } from '@/db/repos/daily'
import { useLiveQuery } from 'dexie-react-hooks'
import { PageHeader } from '@/components/layout/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { useToast } from '@/components/ui/toast-context'
import { useCategories } from '@/hooks/useCategories'
import { getTransactionsByTypeInRange } from '@/db/repos/transactions'
import { computeRangeStats, getCategoryMonthlyAverage } from '@/db/repos/stats'
import { db } from '@/db'
import { Lightbulb } from 'lucide-react'

function tierBarColor(tier: string, normalColor: string): string {
  if (tier === 'over' || tier === 'full') return 'var(--color-danger)'
  if (tier === 'warning') return 'var(--color-warning)'
  return normalColor
}

export function BudgetPage() {
  const { showToast } = useToast()
  const [showDialog, setShowDialog] = useState(false)
  const [editBudget, setEditBudget] = useState<string | null>(null)
  const [inputAmount, setInputAmount] = useState('')

  const today = useToday()
  const [start, end] = monthRange(today)
  const [saving, setSaving] = useState(false)
  const budgets = useLiveQuery(() => db.budgets.toArray(), [])
  const { expenseCategories, getInfo } = useCategories()
  const month = useLiveQuery(async () => computeRangeStats(
    await getTransactionsByTypeInRange('expense', start, end),
  ), [start, end])
  const budgetsList = budgets ?? []
  const totalSpent = month?.totalExpense ?? 0
  const totalBudgetAmount = budgetsList.find(b => b.category === 'total')?.amount ?? 0
  const total = budgetStatus(totalBudgetAmount, totalSpent, today)
  const totalTier = total.tier
  const spending = month?.byCategory ?? {}
  const limit = parseMoney(inputAmount)

  // 弹窗内的预算建议：近 3 个完整月（不含当月）该分类月均支出，仅提示不自动填入
  const suggestion = useLiveQuery(
    async () => {
      if (!editBudget) return null
      return getCategoryMonthlyAverage(editBudget, { months: 3, baseMonth: today })
    },
    [editBudget, today],
    null,
  )

  const handleSaveBudget = async () => {
    if (!editBudget || saving || limit === null) return
    setSaving(true)
    try {
      await saveMonthlyBudget(editBudget, inputAmount)
      showToast('预算已保存')
      setShowDialog(false)
    } catch {
      showToast('预算未保存，请检查分类或稍后重试', 'error')
    } finally { setSaving(false) }
  }

  const openBudgetDialog = (category: string) => {
    const existing = budgetsList.find(b => b.category === category)
    setEditBudget(category)
    setInputAmount(existing?.amount ? String(existing.amount) : '')
    setShowDialog(true)
  }

  const categories = expenseCategories

  return (
    <div>
      <PageHeader title="预算" subtitle="管理每月支出" />
      <div className="px-5 space-y-5 md:px-8 md:space-y-6 lg:px-10 lg:space-y-8">
        {/* 总预算卡片 */}
        <Card className="cursor-pointer" onClick={() => openBudgetDialog('total')}>
          <div className="flex items-center justify-between mb-3">
            <span className="text-xs text-accent font-medium">月度总预算</span>
            <button type="button" className="text-xs text-accent" aria-label="编辑月度总预算">编辑</button>
          </div>
          {totalBudgetAmount > 0 ? (
            <>
              <div className="flex items-baseline gap-1 mb-3">
                <span className="text-2xl font-heading tabular-nums text-text">{yuan(cents(totalSpent))}</span>
                <span className="text-xs text-text-muted tabular-nums">/ {yuan(cents(totalBudgetAmount))}</span>
              </div>
              <div className="h-1.5 rounded-full bg-primary-100 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${Math.min(total.percent, 100)}%`,
                    backgroundColor: tierBarColor(totalTier, 'var(--color-expense)'),
                  }}
                />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {totalTier === 'full' ? (
                  <span className="text-xs font-medium text-warning">预算已用完</span>
                ) : totalTier === 'over' ? (
                  <span className="text-[11px] tabular-nums inline-flex items-center rounded-full px-2.5 py-1 bg-danger/10 text-danger">
                    已超出 {yuan(-total.remaining)}
                  </span>
                ) : totalTier === 'warning' ? (
                  <span className="text-[11px] tabular-nums inline-flex items-center rounded-full px-2.5 py-1 bg-warning/10 text-warning">
                    已用 {Math.min(99, Math.round(total.percent))}%，接近预算
                  </span>
                ) : (
                  <span className="text-[11px] tabular-nums text-text-muted">
                    剩余 {yuan(total.remaining)}
                  </span>
                )}
                {total.remaining > 0 && (
                  <span className="text-[11px] tabular-nums text-text-muted">
                    日均可用 {yuan(total.daily)} · 剩 {total.days} 天（含今天）
                  </span>
                )}
              </div>
            </>
          ) : (
            <p className="text-xs text-text-muted">点击设置月度总预算</p>
          )}
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-text-muted">本月已支出 {yuan(cents(totalSpent))}</span>
          <Link to={historyUrl(start, end, 'expense')} className="font-medium text-accent">查看本月支出 →</Link>
        </div>
        {/* 各分类预算 */}
        <h2 className="text-xs text-accent font-medium">分类预算</h2>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3 md:gap-4 lg:gap-5">
        {categories.map((c) => {
          const budget = budgetsList.find(b => b.category === c.id)
          const spent = spending[c.id] || 0
          const budgetAmount = budget?.amount || 0
          const progress = budgetStatus(budgetAmount, spent, today)
          const tier = progress.tier

          return (
            <Card key={c.id} className="cursor-pointer" onClick={() => openBudgetDialog(c.id)}>
              <div className="flex items-center gap-3">
                <CategoryIcon category={c.id} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5">
                    <button className="truncate text-xs text-text" aria-label={'编辑预算 ' + c.name}>{c.name}</button>
                    {budgetAmount > 0 && (
                      <span className="text-[10px] font-mono tabular-nums text-text-muted">
                        {yuan(cents(spent))} / {yuan(cents(budgetAmount))}
                      </span>
                    )}
                  </div>
                  {budgetAmount > 0 ? (
                    <>
                      <div className="h-1.5 rounded-full bg-primary-100 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${Math.min(progress.percent, 100)}%`,
                            backgroundColor: tierBarColor(tier, c.color),
                          }}
                        />
                      </div>
                      {tier !== 'normal' && (
                        <span
                          className={`text-[10px] tabular-nums mt-1.5 inline-flex items-center rounded-full px-2 py-0.5 ${
                            tier === 'over' ? 'bg-danger/10 text-danger' : 'bg-warning/10 text-warning'
                          }`}
                        >
                          {tier === 'full' ? '预算已用完' : tier === 'over'
                            ? '超支 ' + yuan(-progress.remaining)
                            : `已用 ${Math.min(99, Math.round(progress.percent))}%，注意控制`}
                        </span>
                      )}
                    </>
                  ) : (
                    <p className="text-[11px] text-text-muted">未设置预算</p>
                  )}
                  {spent > 0 && <Link to={historyUrl(start, end, 'expense', c.id)} onClick={e => e.stopPropagation()}
                    className="mt-1 block py-1 text-xs text-accent" aria-label={'查看' + c.name + '支出明细'}>
                    {budgetAmount ? '查看明细' : '已支出 ' + yuan(cents(spent))} →
                  </Link>}
                </div>
              </div>
            </Card>
          )
        })}
        </div>
      </div>

      {/* 设置预算弹窗 */}
      <Dialog open={showDialog} onClose={() => { if (!saving) setShowDialog(false) }} title="设置预算">
        <div className="space-y-5">
          <div>
            <label className="text-[11px] text-text-muted mb-1.5 block">
              {editBudget === 'total' ? '月度总预算' : `${getInfo(editBudget || 'other').name} 预算`}
            </label>
            <div className="flex items-center gap-2 rounded-input border border-primary-300/70 bg-bg px-3 py-2.5">
              <span className="text-text-muted text-sm">¥</span>
              <input
                type="text" inputMode="decimal" aria-label="预算金额"
                value={inputAmount}
                onChange={(e) => setInputAmount(e.target.value)}
                placeholder="输入预算金额"
                className="flex-1 text-sm outline-none bg-transparent text-text"
              />
            </div>
            <p className="mt-2 text-xs text-text-muted">输入 0 可取消此项预算。</p>
            {inputAmount && limit === null && <p role="alert" className="mt-2 text-xs text-danger">请输入非负金额，最多保留两位小数</p>}
            {suggestion && suggestion.monthsWithData > 0 && (
              <p className="text-[11px] text-text-muted mt-2 flex items-center gap-1.5">
                <Lightbulb size={12} strokeWidth={1.75} className="text-primary-400 shrink-0" />
                近 {suggestion.monthsWithData} 个月月均支出
                <span className="font-mono tabular-nums text-text">¥{suggestion.average.toFixed(0)}</span>
                ，可作预算参考
              </p>
            )}
          </div>
          <Button disabled={saving || limit === null} onClick={handleSaveBudget} className="w-full">保存</Button>
        </div>
      </Dialog>
    </div>
  )
}
