import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { db } from '@/db'
import { entryFromTransaction, saveMonthlyBudget, saveQuickEntry, type QuickEntry } from './daily'
import { budgetStatus, monthRange, parseMoney } from '@/utils/ledger'
import { computeRangeStats } from './stats'
import { monthlyReport } from '@/utils/monthReport'

const draft: QuickEntry = { date: '2026-07-01', amount: '18.50', type: 'expense', note: ' 早餐 ', category: 'food' }

beforeEach(async () => {
  await db.budgets.clear()
  await db.transactions.clear()
})

it('快速记账仅复制用户可编辑字段，默认改为今天且不继承导入批次', async () => {
  const source = { ...draft, amount: 18.5, id: 71, importBatchId: 'bank', rawInput: '原件', time: '09:00',
    createdAt: 11, updatedAt: 11 }
  await db.transactions.add(source)
  const copy = entryFromTransaction(source, '2026-08-02')
  const id = await saveQuickEntry(copy)
  const tx = await db.transactions.get(id!)
  expect(tx).toMatchObject({ amount: 18.5, type: 'expense', category: 'food', note: '早餐', date: '2026-08-02' })
  expect(tx).not.toHaveProperty('importBatchId')
  expect(tx).not.toHaveProperty('time')
  expect(tx).not.toHaveProperty('rawInput')
  expect(await db.transactions.get(71)).toEqual(source)
})

it('拒绝空金额、负数、精度溢出、无效日期和分类方向错误', async () => {
  for (const value of ['', '-1', '0.001', '1e3', 'Infinity', '1.00x']) expect(parseMoney(value)).toBeNull()
  for (const change of [{ amount: '0' }, { amount: '0.009' }, { date: '2026-02-29' },
    { category: 'salary' }, { category: 'missing' }]) {
    await expect(async () => await saveQuickEntry({ ...draft, ...change })).rejects.toThrow()
  }
  expect(await db.transactions.count()).toBe(0)
})

it('同一预算并发保存保持单条，零金额关闭预算，非法输入不覆盖', async () => {
  await Promise.all([saveMonthlyBudget('food', '12.34'), saveMonthlyBudget('food', '18.56')])
  expect(await db.budgets.count()).toBe(1)
  await expect(async () => await saveMonthlyBudget('food', '1.999')).rejects.toThrow()
  await expect(saveMonthlyBudget('salary', '10')).rejects.toThrow()
  expect((await db.budgets.toArray())[0].amount).toBe(18.56)
  await saveMonthlyBudget('food', '0')
  expect((await db.budgets.toArray())[0].amount).toBe(0)
})

it('按分计算刚好用完、触发预警与超支，日均包含今天且向下取整', () => {
  expect(budgetStatus(.3, .1 + .2, '2026-07-31')).toMatchObject({ tier: 'full', remaining: 0, days: 1 })
  expect(budgetStatus(1, .8, '2026-07-29')).toMatchObject({ tier: 'warning', days: 3, daily: 6 })
  expect(budgetStatus(5, 5.01, '2026-07-01')).toMatchObject({ tier: 'over', remaining: -1, daily: 0 })
  expect(budgetStatus(0, 12, '2024-02-01')).toMatchObject({ tier: 'unset', days: 29 })
  expect(monthRange('2024-02-10')).toEqual(['2024-02-01','2024-02-29'])
})

it('本地月报按分类降序，比较有支出的天数、上月金额和预算，排除交易备注', async () => {
  await saveQuickEntry({ ...draft, amount: '0.1' })
  await saveQuickEntry({ ...draft, amount: '0.2', category: 'transport' })
  await saveQuickEntry({ ...draft, amount: '0.4', type: 'income', category: 'salary' })
  const stats = computeRangeStats(await db.transactions.toArray())
  expect(stats).toMatchObject({ totalIncome: .4, totalExpense: .3, netIncome: .1 })
  const input = { month: '2026-07', today: '2026-07-30', stats, previous: { ...stats, totalExpense: 1 },
    budget: .6, categoryName: (id: string) => id }
  const report = monthlyReport(input)
  expect(report.categories[0]).toMatchObject({ id: 'transport', share: '66.7%' })
  expect(report.daily).toBe('¥0.30')
  expect(report.comparison).toBe('支出比上月少 ¥0.70')
  expect(report.budgetLine).toContain('日均可用 ¥0.15')
  expect(report.text).not.toContain('早餐')
  expect(monthlyReport({ ...input, today: '2026-08-01' }).budgetLine).toBeNull()
  expect(monthlyReport({ ...input, previous: computeRangeStats([]) }).comparison).toContain('上月没有记录')
  expect(monthlyReport({ ...input, stats: computeRangeStats([]) }).comparison).toContain('本月没有记账记录')
})
