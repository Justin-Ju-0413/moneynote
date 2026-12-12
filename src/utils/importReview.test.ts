import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { bulkImportTransactions, db } from '@/db'
import { existingForRows, reviewLines, type ReviewRow } from './importReview'
import { pageRows } from './documentImport'

const base: ReviewRow = { date: '2026-07-01', amount: '18.50', type: 'expense', note: '早餐',
  reason: '', original: '', location: '第 2 行' }
beforeEach(async () => { await db.transactions.clear() })

it('preserves refunds, flags similar transactions and rechecks concurrent commits', async () => {
  const draft = [{ ...base, sourceKey: 'a|2' }, { ...base, sourceKey: 'a|2' }, { ...base, sourceKey: 'a|4', type: 'income' }, { ...base, note: '午餐' }]
  const lines = reviewLines(draft, [])
  expect(lines.map(line => line.status)).toEqual(['新增', '重复跳过', '新增', '待核对'])
  const transactions = lines.flatMap(line => line.transaction || [])
  const results = await Promise.all([bulkImportTransactions(transactions), bulkImportTransactions(transactions)])
  expect(results.map(r => r.imported).sort()).toEqual([0, 2])
  expect(await db.transactions.count()).toBe(2)
  expect(reviewLines(draft, await existingForRows(draft)).map(l => l.status)).toEqual(['重复跳过', '重复跳过', '重复跳过', '待核对'])
})
it('rejects impossible dates and invalid amounts even after explicit confirmation', () => {
  for (const patch of [{ date: '2026-02-31' }, { type: '' }, { amount: '2x' }, { amount: '0.009' }, { amount: '1e99' }]) {
    expect(reviewLines([{ ...base, ...patch, decision: 'keep' }], [])[0].status).toBe('待核对')
  }
})
it('keeps text statement entries and blank pages traceable', () => {
  const rows = pageRows('2026/7/1 paid -18.50\n2026/7/2 received +500.00', 2)
  expect(rows.map(r => [r.date, r.amount, r.type])).toEqual([
    ['2026-07-01', '18.50', 'expense'], ['2026-07-02', '500.00', 'income']])
  expect(pageRows('', 3)[0]).toMatchObject({ location: '第 3 页 · 1', reason: 'empty' })
})

it('同日同额同备注的两行或不同文件不能仅凭内容自动丢弃', () => {
  const first = {...base, sourceKey:'a|1'}
  for (const sourceKey of ['a|2','b|1',undefined]) {
    expect(reviewLines([first,{...base,sourceKey}],[])[1].status).toBe('待核对')
    expect(reviewLines([first,{...base,sourceKey,decision:'keep'}],[])[1].status).toBe('新增')
  }
})
