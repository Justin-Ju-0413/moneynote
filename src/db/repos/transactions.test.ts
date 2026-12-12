import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { liveQuery } from 'dexie'
import { db } from '@/db'
import { queryTransactions, summarizeTransactions } from './transactions'
import type { Transaction } from '@/db/types'

// 按日期与收支索引倒序取数。先匹配条件，再分页。
let seq = 0
function tx(over: Partial<Transaction> & Pick<Transaction, 'date' | 'category' | 'type' | 'amount'>): Transaction {
  seq += 1
  return { note: '', createdAt: seq, updatedAt: seq, ...over }
}

/** 7 笔样本：3 个日期（乱序写入验证排序）、3 分类、收支混合、中英文备注、一条空备注 */
async function seed(): Promise<void> {
  await db.transactions.bulkAdd([
    tx({ date: '2026-09-02', category: 'food', type: 'expense', amount: 35, note: 'Starbucks latte' }),
    tx({ date: '2026-09-01', category: 'food', type: 'expense', amount: 12.5, note: 'star 咖啡' }),
    tx({ date: '2026-09-03', category: 'transport', type: 'expense', amount: 88, note: '打车回家' }),
    tx({ date: '2026-09-02', category: 'salary', type: 'income', amount: 8000, note: '工资' }),
    tx({ date: '2026-08-31', category: 'food', type: 'expense', amount: 120, note: '超市购物' }),
    tx({ date: '2026-09-03', category: 'food', type: 'expense', amount: 20, note: '瑞幸咖啡' }),
    tx({ date: '2026-09-01', category: 'transport', type: 'expense', amount: 35, note: '' }),
  ])
}

describe('queryTransactions（R2 索引下推）', () => {
  beforeEach(async () => {
    await db.transactions.clear()
    seq = 0
    await seed()
  })

  it('无条件：date 降序 + limit 截断（同日按 id 降序保证分页稳定）', async () => {
    const all = await queryTransactions({ limit: 100 })
    expect(all.map((t) => t.date)).toEqual([
      '2026-09-03', '2026-09-03',
      '2026-09-02', '2026-09-02',
      '2026-09-01', '2026-09-01',
      '2026-08-31',
    ])
    // 同日两笔（09-03：打车 id=3、瑞幸 id=6）按 id 降序
    expect(all[0].note).toBe('瑞幸咖啡')
    expect(all[1].note).toBe('打车回家')

    const page = await queryTransactions({ limit: 3 })
    expect(page).toHaveLength(3)
    expect(page.map((t) => t.date)).toEqual(['2026-09-03', '2026-09-03', '2026-09-02'])
  })

  it('无需重新查询即可看到备注修改，筛选汇总也随之刷新', async () => {
    const rows = vi.fn()
    const totals = vi.fn()
    const list = liveQuery(() => queryTransactions({ limit: 50 })).subscribe(rows)
    const summary = liveQuery(() => summarizeTransactions({ search: '瑞幸' })).subscribe(totals)
    try {
      await vi.waitFor(() => {
        expect(rows.mock.lastCall?.[0][0].note).toBe('瑞幸咖啡')
        expect(totals.mock.lastCall?.[0].count).toBe(1)
      })
      await db.transactions.update(rows.mock.lastCall![0][0].id, { note: '修改后保留' })
      await vi.waitFor(() => {
        expect(rows.mock.lastCall?.[0][0].note).toBe('修改后保留')
        expect(totals.mock.lastCall?.[0].count).toBe(0)
      })
    } finally { list.unsubscribe(); summary.unsubscribe() }
  })

  it('分类筛选仅返回该分类', async () => {
    const r = await queryTransactions({ category: 'food', limit: 100 })
    expect(r).toHaveLength(4)
    expect(r.every((t) => t.category === 'food')).toBe(true)
    expect(r.map((t) => t.date)).toEqual(['2026-09-03', '2026-09-02', '2026-09-01', '2026-08-31'])
  })

  it('类型 + 分类组合取交集', async () => {
    const r = await queryTransactions({ category: 'food', type: 'expense', limit: 100 })
    expect(r).toHaveLength(4) // food 全部为 expense
    const salary = await queryTransactions({ category: 'food', type: 'income', limit: 100 })
    expect(salary).toHaveLength(0)
  })

  it('备注子串搜索忽略大小写，支持非前缀中文', async () => {
    const r = await queryTransactions({ search: 'star', limit: 100 })
    expect(r.map((t) => t.note).sort()).toEqual(['Starbucks latte', 'star 咖啡'])

    const zh = await queryTransactions({ search: '瑞幸', limit: 100 })
    expect(zh.map((t) => t.note)).toEqual(['瑞幸咖啡'])

    const matches = await queryTransactions({ search: ' 咖啡 ', limit: 100 })
    expect(matches.map(t => t.note)).toEqual(['瑞幸咖啡', 'star 咖啡'])
  })

  it('搜索 + 分类组合取交集', async () => {
    const r = await queryTransactions({ search: 'star', category: 'food', limit: 100 })
    expect(r.map((t) => t.note).sort()).toEqual(['Starbucks latte', 'star 咖啡'])
    const none = await queryTransactions({ search: 'star', category: 'transport', limit: 100 })
    expect(none).toHaveLength(0)
  })

  it('日期范围：走 date 索引，含端点', async () => {
    const r = await queryTransactions({ dateStart: '2026-09-01', dateEnd: '2026-09-02', limit: 100 })
    expect(r).toHaveLength(4)
    expect(r.every((t) => t.date >= '2026-09-01' && t.date <= '2026-09-02')).toBe(true)

    const openEnd = await queryTransactions({ dateStart: '2026-09-03', limit: 100 })
    expect(openEnd).toHaveLength(2)
    const openStart = await queryTransactions({ dateEnd: '2026-08-31', limit: 100 })
    expect(openStart.map((t) => t.date)).toEqual(['2026-08-31'])
  })

  it('金额区间：min/max 含端点（全表扫 + 内存过滤路径）', async () => {
    const r = await queryTransactions({ amountMin: 30, amountMax: 120, limit: 100 })
    expect(r.map((t) => t.amount).sort((a, b) => a - b)).toEqual([35, 35, 88, 120])

    const min = await queryTransactions({ amountMin: 8000, limit: 100 })
    expect(min.map((t) => t.note)).toEqual(['工资'])
  })

  it('多条件组合：搜索 + 日期范围 + 金额区间交集', async () => {
    const r = await queryTransactions({
      search: 'star',
      dateStart: '2026-09-02',
      dateEnd: '2026-09-02',
      amountMin: 30,
      limit: 100,
    })
    expect(r.map((t) => t.note)).toEqual(['Starbucks latte'])
  })

  it('offset 分页：翻页与全量切片一致', async () => {
    const p1 = await queryTransactions({ limit: 3, offset: 0 })
    const p2 = await queryTransactions({ limit: 3, offset: 3 })
    const all = await queryTransactions({ limit: 100 })
    expect([...p1, ...p2]).toEqual(all.slice(0, 6))
    // 越界 offset 返回空
    expect(await queryTransactions({ limit: 3, offset: 99 })).toEqual([])
  })

  it('空备注仍可按分类和金额查找', async () => {
    await db.transactions.add(
      tx({ date: '2026-09-05', category: 'food', type: 'expense', amount: 1, note: undefined }),
    )
    const searched = await queryTransactions({ search: '咖啡', limit: 100 })
    expect(searched).toHaveLength(2)
    expect(await queryTransactions({ search: '餐饮', limit: 100 })).toHaveLength(5)
    expect(await queryTransactions({ search: '¥1.00', limit: 100 })).toHaveLength(1)
    const all = await queryTransactions({ limit: 100 })
    expect(all).toHaveLength(8)
    expect(all[0].date).toBe('2026-09-05')
  })
  it('自定义分类参与匹配，统计按完整结果计算，页面只取要求的条数', async () => {
    await db.categories.add({ id: 'new-cat', name: '公司茶歇', isBuiltIn: false, type: 'expense',
      icon: '', color: '', keywords: [], sortOrder: 1 })
    await db.transactions.bulkAdd(Array.from({ length: 61 }, (_, index) =>
      tx({ date: '2026-09-03', category: 'new-cat', type: 'expense', amount: 0.1, note: String(index) })))
    const filters = { search: '茶歇', type: 'expense' as const, dateStart: '2026-09-03', dateEnd: '2026-09-03' }
    expect((await queryTransactions({ ...filters, limit: 10, offset: 50 }))[0].note).toBe('10')
    expect(await summarizeTransactions(filters)).toEqual({ count: 61, income: 0, expense: 610 })
    expect(await queryTransactions({ limit: 5, dateStart: '2026-09-30', dateEnd: '2026-09-01' })).toEqual([])
    // No ¥12 entry yet. Neither note "12" nor amounts 12.50 and 120 should match.
    expect(await queryTransactions({ limit: 5, search: '12' })).toHaveLength(0)
    await db.transactions.add(tx({ date: '2026-09-04', category: 'food', type: 'expense', amount: 12, note: '实际金额' }))
    for (const search of ['12', '12.00', '￥12.00']) {
      const hits = await queryTransactions({ limit: 5, search })
      expect(hits.map(t => t.note)).toEqual(['实际金额'])
    }
  })
})
