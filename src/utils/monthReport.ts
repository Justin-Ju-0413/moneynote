import type { RangeStats } from '@/db/repos/stats'
import { budgetStatus, cents, yuan } from './ledger'
import { formatAmount } from './format'

interface ReportInput {
  month: string
  today: string
  stats: RangeStats
  previous: RangeStats
  budget: number
  categoryName: (id: string) => string
}

/** Only aggregate data leaves the report builder. No notes or merchant names. */
export function monthlyReport({ month, today, stats, previous, budget, categoryName }: ReportInput) {
  const count = stats.count + stats.incomeCount
  const positive = Object.values(stats.byCategory).reduce((n, value) => n+Math.max(0,cents(value)),0)
  const categories = Object.entries(stats.byCategory).sort(([, a], [, b]) => b - a).map(([id, value]) => ({
    id, label: categoryName(id), amount: formatAmount(value),
    share: positive > 0 && value > 0 ? (100 * cents(value) / positive).toFixed(1) + '%' : '—',
  }))
  const days = Object.keys(stats.byDate).length
  const daily = days ? formatAmount(stats.totalExpense / days) : null
  const change = cents(stats.totalExpense) - cents(previous.totalExpense)
  const comparison = !count ? '本月没有记账记录' : previous.count + previous.incomeCount === 0 ? '上月没有记录，暂不比较'
    : change === 0 ? '支出与上月持平' : '支出比上月' + (change > 0 ? '多 ' : '少 ') + yuan(Math.abs(change))
  const current = month === today.slice(0, 7)
  const balance = budgetStatus(budget, stats.totalExpense, today)
  const budgetLine = !current ? null : !budget ? '尚未设置本月总预算' :
    balance.tier === 'full' ? '本月预算已用完' :
      balance.remaining < 0 ? '已超出月度预算 ' + yuan(-balance.remaining) :
        '预算剩余 ' + yuan(balance.remaining) + '，日均可用 ' + yuan(balance.daily)
  const periodNote = current ? '按本月已入账金额与上月整月比较' : '按所选月份与上月整月比较'
  const text = [
    'MoneyNote · ' + month + ' 月报',
    '共 ' + count + ' 笔，支出 ' + stats.count + ' 笔，收入 ' + stats.incomeCount + ' 笔',
    '收入 ' + formatAmount(stats.totalIncome), '支出 ' + formatAmount(stats.totalExpense),
    '结余 ' + formatAmount(stats.netIncome), comparison, periodNote,
    daily && '有支出的 ' + days + ' 天，日均支出 ' + daily, budgetLine,
    categories.length ? '支出分类' : '本月没有支出',
    ...categories.map(c => [c.label, c.amount, c.share].join('  ')),
  ].filter(Boolean).join('\n')
  return { count, categories, days, daily, comparison, budgetLine, periodNote, text }
}
