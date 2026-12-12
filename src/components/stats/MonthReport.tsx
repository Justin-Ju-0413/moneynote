import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronRight, Download } from 'lucide-react'
import { Link } from 'react-router-dom'
import { db } from '@/db'
import type { RangeStats } from '@/db/repos/stats'
import { useCategories } from '@/hooks/useCategories'
import { useToday } from '@/hooks/useToday'
import { downloadFile } from '@/utils/export'
import { historyUrl } from '@/utils/ledger'
import { monthlyReport } from '@/utils/monthReport'
import { formatAmount } from '@/utils/format'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { CategoryIcon } from '@/components/ui/CategoryIcon'

export function MonthReport({ range, stats, previous, close }: {
  range: [string, string]; stats: RangeStats; previous?: RangeStats; close: () => void
}) {
  const { getInfo, byId } = useCategories()
  const today = useToday()
  const month = range[0].slice(0, 7)
  const budget = useLiveQuery(async () =>
    (await db.budgets.where('[category+period]').equals(['total', 'monthly']).first())?.amount ?? 0, [])
  const report = previous && budget !== undefined && byId.size ? monthlyReport({
    month, today, stats, previous, budget, categoryName: id => getInfo(id).name,
  }) : null

  return <Dialog open title={month + ' 月报'} onClose={close}>
    {!report ? <p className="text-sm">正在汇总…</p> : <div className="space-y-4 text-sm">
      <div className="rounded-card bg-primary-100/70 p-4">
        <p className="text-xs text-text-secondary">月结余 · {report.count} 笔交易</p>
        <p className="my-1 break-all font-heading text-3xl tabular-nums text-heading">{formatAmount(stats.netIncome)}</p>
        <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
          <Link className="break-all text-expense" to={historyUrl(...range, 'expense')}>支出 {formatAmount(stats.totalExpense)} →</Link>
          <Link className="break-all text-income" to={historyUrl(...range, 'income')}>收入 {formatAmount(stats.totalIncome)} →</Link>
        </div>
      </div>
      <div className="space-y-1">
        <p className="font-medium">{report.comparison}</p>
        <p className="text-xs text-text-muted">{report.periodNote}</p>
        {report.daily && <p className="text-xs text-text-secondary">有支出的 {report.days} 天，日均支出 {report.daily}</p>}
        {report.budgetLine && <Link className="block py-1 text-xs text-accent" to="/budget">{report.budgetLine} →</Link>}
      </div>
      {report.categories.length > 0 && <div>
        <div className="flex justify-between text-xs font-medium text-text-muted"><span>支出分类</span><span>占比与金额</span></div>
        {report.categories.map(c => <Link key={c.id} to={historyUrl(...range, 'expense', c.id)}
          className="flex min-h-12 items-center gap-2 border-b border-primary-200 py-2 hover:text-accent">
          <CategoryIcon category={c.id} size="sm" />
          <span className="flex-1 truncate">{c.label}</span>
          <span className="text-xs tabular-nums text-text-muted">{c.share}</span>
          <span className="font-medium tabular-nums">{c.amount}</span>
          <ChevronRight size={14} className="text-text-muted" />
        </Link>)}
      </div>}
      <div className="sticky bottom-0 flex items-center justify-between gap-2 bg-bg pt-2">
        <div className="flex flex-wrap gap-x-4 gap-y-2"><Link className="text-sm font-medium text-accent" to={historyUrl(...range)}>查看整月明细 →</Link>
          <Link className="text-sm font-medium text-accent" to={'/review?tab=close&month='+month}>核对与月结 →</Link></div>
        <Button className="inline-flex items-center gap-1.5" onClick={() =>
          downloadFile(report.text, 'MoneyNote-' + month + '.txt', 'text/plain;charset=utf-8')}>
          <Download size={15} />导出月报
        </Button>
      </div>
    </div>}
  </Dialog>
}
