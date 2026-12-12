import { formatAmount } from '@/utils/format'
import { historyUrl } from '@/utils/ledger'
import { PageHeader } from '@/components/layout/PageHeader'
import { PeriodSwitcher } from '@/components/stats/PeriodSwitcher'
import { CategoryPieChart } from '@/components/stats/CategoryPieChart'
import { TrendLineChart } from '@/components/stats/TrendLineChart'
import { MonthCompareChart } from '@/components/stats/MonthCompareChart'
import { Card } from '@/components/ui/Card'
import { useStats } from '@/hooks/useStats'
import { Link, useSearchParams } from 'react-router-dom'
import { FileText } from 'lucide-react'
import { MonthReport } from '@/components/stats/MonthReport'

export function StatsPage() {
  const [params, setParams] = useSearchParams()
  const report = params.get('report')
  const { period, setPeriod, periodLabel, navigateDate, stats, dateRange, currentDate, previousByCategory, monthCompare, previousStats } = useStats(report ?? undefined)

  return (
    <div>
      <PageHeader title="统计" subtitle="查看消费趋势" />
      <div className="px-5 space-y-5 md:px-8 md:space-y-6 lg:px-10 lg:space-y-8">
        <Link to="/budget" className="lg:hidden text-sm text-accent font-medium">查看月度预算 →</Link>
        <PeriodSwitcher
          period={period}
          onChange={setPeriod}
          label={periodLabel}
          onPrev={() => navigateDate(-1)}
          onNext={() => navigateDate(1)}
        />

        <Card>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Link to={historyUrl(...dateRange,'expense')}>
              <p className="text-xs text-text-muted mb-2">支出</p>
              <p className="break-all text-base sm:text-xl md:text-2xl lg:text-3xl font-heading tabular-nums text-expense">{formatAmount(stats.totalExpense)}</p>
            </Link>
            <Link to={historyUrl(...dateRange,'income')}>
              <p className="text-xs text-text-muted mb-2">收入</p>
              <p className="break-all text-base sm:text-xl md:text-2xl lg:text-3xl font-heading tabular-nums text-income">{formatAmount(stats.totalIncome)}</p>
            </Link>
            <Link to={historyUrl(...dateRange)}>
              <p className="text-xs text-text-muted mb-2">结余</p>
              <p className="break-all text-base sm:text-xl md:text-2xl lg:text-3xl font-heading tabular-nums text-text">{formatAmount(stats.netIncome)}</p>
            </Link>
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-primary-200 pt-3">
            <p className="text-xs text-text-muted">{stats.count} 笔支出 · {stats.incomeCount} 笔收入</p>
            {period === 'month' && <button className="inline-flex min-h-9 items-center gap-1.5 rounded-button bg-primary-100/70 px-3 text-xs font-medium text-accent"
              onClick={() => setParams({ report: currentDate.format('YYYY-MM') }, { replace: true })}>
              <FileText size={15} />查看月报
            </button>}
          </div>
        </Card>

        {period === 'month' && (
          <MonthCompareChart data={monthCompare} monthKey={currentDate.format('YYYY-MM')} />
        )}

        <div className="md:grid md:grid-cols-2 md:gap-5 lg:gap-6">
          <CategoryPieChart range={dateRange} data={stats.byCategory} total={stats.totalExpense} previous={previousByCategory} />
          <TrendLineChart data={stats.byDate} dateRange={dateRange} />
        </div>
      </div>
      {period === 'month' && report && <MonthReport range={dateRange} stats={stats} previous={previousStats}
        close={() => setParams({}, { replace: true })} />}
    </div>
  )
}
