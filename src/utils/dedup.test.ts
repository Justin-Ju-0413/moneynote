import { describe, it, expect } from 'vitest'
import {
  stringSimilarity,
  isInSameTimeWindow,
  calculateSimilarity,
  detectDuplicates,
  DEFAULT_DEDUP_STRATEGY,
} from './dedup'
import type { DedupStrategy, Transaction } from '@/db/types'

function tx(over: Partial<Transaction> & { id: number }): Transaction {
  return { amount: 10, category: 'food', date: '2026-07-01', type: 'expense', createdAt: 0, updatedAt: 0, ...over }
}

describe('stringSimilarity', () => {
  it('完全相同为 1', () => {
    expect(stringSimilarity('星巴克', '星巴克')).toBe(1)
  })
  it('任一为空为 0', () => {
    expect(stringSimilarity('', 'abc')).toBe(0)
  })
  it('部分重叠在 (0,1)', () => {
    const s = stringSimilarity('星巴克拿铁', '星巴克咖啡')
    expect(s).toBeGreaterThan(0)
    expect(s).toBeLessThan(1)
  })
})

describe('isInSameTimeWindow', () => {
  it('SAME_DAY 精确匹配日期', () => {
    expect(isInSameTimeWindow('2026-07-01', '2026-07-01', 'SAME_DAY')).toBe(true)
    expect(isInSameTimeWindow('2026-07-01', '2026-07-02', 'SAME_DAY')).toBe(false)
  })
  it('SAME_MONTH 同年同月', () => {
    expect(isInSameTimeWindow('2026-07-01', '2026-07-31', 'SAME_MONTH')).toBe(true)
    expect(isInSameTimeWindow('2026-07-31', '2026-08-01', 'SAME_MONTH')).toBe(false)
  })
  it('SAME_YEAR 同年', () => {
    expect(isInSameTimeWindow('2026-01-01', '2026-12-31', 'SAME_YEAR')).toBe(true)
    expect(isInSameTimeWindow('2026-12-31', '2027-01-01', 'SAME_YEAR')).toBe(false)
  })
  it('null 窗口始终为真', () => {
    expect(isInSameTimeWindow('2026-01-01', '2027-12-31', null)).toBe(true)
  })
})

describe('calculateSimilarity', () => {
  it('金额完全相同该字段为 1', () => {
    const a = tx({ id: 1, amount: 28, note: 'x' })
    const b = tx({ id: 2, amount: 28, note: 'x', date: '2026-07-01' })
    // amount + date + note 全等 -> 1
    expect(calculateSimilarity(a, b, ['amount', 'date', 'note'])).toBe(1)
  })
  it('金额差异越大相似度越低', () => {
    const a = tx({ id: 1, amount: 10 })
    const b = tx({ id: 2, amount: 20, date: '2026-07-02' })
    const sim = calculateSimilarity(a, b, ['amount'])
    expect(sim).toBeCloseTo(0.5, 5) // 1 - 10/20
  })
  it('无字段时为 0', () => {
    expect(calculateSimilarity(tx({ id: 1 }), tx({ id: 2 }), [])).toBe(0)
  })
})

describe('detectDuplicates', () => {
  it('检测同日同额同备注的重复对', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 3, amount: 100, note: '其他', date: '2026-07-02' }),
    ]
    const pairs = detectDuplicates(txs, DEFAULT_DEDUP_STRATEGY)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].entryAId).toBe(1)
    expect(pairs[0].entryBId).toBe(2)
    expect(pairs[0].status).toBe('PENDING')
  })

  it('不同月的不参与比较（SAME_MONTH 窗口）', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '星巴克', date: '2026-08-01' }),
    ]
    expect(detectDuplicates(txs, DEFAULT_DEDUP_STRATEGY)).toHaveLength(0)
  })

  it('低于阈值的对被过滤', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克拿铁', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '完全不同的备注', date: '2026-07-01' }),
    ]
    // amount=1, date=1, note 很低 -> 平均可能低于 0.85
    const pairs = detectDuplicates(txs, DEFAULT_DEDUP_STRATEGY)
    // note 相似度极低，平均 (1+1+低)/3 < 0.85
    expect(pairs).toHaveLength(0)
  })

  it('硬去重快速路径：三笔全同发出 3 对，相似度均为 1', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 3, amount: 28, note: '星巴克', date: '2026-07-01' }),
    ]
    const pairs = detectDuplicates(txs, DEFAULT_DEDUP_STRATEGY)
    expect(pairs).toHaveLength(3) // C(3,2)
    expect(pairs.every((p) => p.similarity === 1)).toBe(true)
  })

  it('精确重复不重复发出（快速路径与模糊路径不重叠）', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '星巴克', date: '2026-07-01' }),
    ]
    const pairs = detectDuplicates(txs, DEFAULT_DEDUP_STRATEGY)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].similarity).toBe(1)
  })

  it('精确重复与模糊近重复并存：两者都被发出', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 3, amount: 28, note: '星巴克拿铁', date: '2026-07-01' }),
    ]
    const pairs = detectDuplicates(txs, DEFAULT_DEDUP_STRATEGY)
    // (1,2) 精确 sim=1；(1,3) (2,3) 模糊——note Jaccard 0.6，平均 (1+1+0.6)/3≈0.867 >= 0.85
    expect(pairs).toHaveLength(3)
    const exact = pairs.find((p) => p.entryAId === 1 && p.entryBId === 2)
    expect(exact?.similarity).toBe(1)
  })
})

// ── C2-b 分桶优化 + 防御性同号守卫 ──

describe('detectDuplicates 分桶与剪枝（C2-b）', () => {
  it('跨零场景正确性锁定：正负金额混合时达标对仍发出（不变式文档化）', () => {
    const txs = [
      tx({ id: 1, amount: -2, note: '同备注', date: '2026-07-01' }),
      tx({ id: 2, amount: 8, note: '同备注', date: '2026-07-01' }),
      tx({ id: 3, amount: 10, note: '同备注', date: '2026-07-01' }),
    ]
    // fields ['amount','date']（n=2）：(8,10) amountSim=0.8 → (0.8+1)/2=0.9 ≥ 0.85
    const strategy: DedupStrategy = { ...DEFAULT_DEDUP_STRATEGY, matchFields: ['amount', 'date'] }
    const pairs = detectDuplicates(txs, strategy)
    const pair = pairs.find((p) => p.entryAId === 2 && p.entryBId === 3)
    expect(pair).toBeDefined()
    expect(pair!.similarity).toBeCloseTo(0.9, 5)
  })

  it('SAME_MONTH 分桶：跨月对不比较，同月精确对发出', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 3, amount: 28, note: '星巴克', date: '2026-08-01' }),
    ]
    const pairs = detectDuplicates(txs, DEFAULT_DEDUP_STRATEGY)
    // (1,2) 同月三字段全等 → ①精确对发出；(3) 跨月不与任何比较
    expect(pairs).toHaveLength(1)
    expect(pairs[0].entryAId).toBe(1)
    expect(pairs[0].entryBId).toBe(2)
    expect(pairs[0].similarity).toBe(1)
  })

  it('null 窗口不分桶：跨月对也参与比较', () => {
    const txs = [
      tx({ id: 1, amount: 28, note: '星巴克', date: '2026-07-01' }),
      tx({ id: 2, amount: 28, note: '星巴克', date: '2026-08-01' }),
    ]
    // date 不同 → 默认三字段策略不达标；用 amount+note（n=2）验证跨月比较确实发生
    const strategy: DedupStrategy = { ...DEFAULT_DEDUP_STRATEGY, matchFields: ['amount', 'note'], timeWindow: null }
    const pairs = detectDuplicates(txs, strategy)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].similarity).toBe(1)
  })
})

it('不同收支方向即使金额、日期和说明相同也不进入精确或模糊候选', () => {
  for (const note of ['咖啡', '咖啡店']) {
    expect(detectDuplicates([tx({ id: 1, note: '咖啡' }), tx({ id: 2, type: 'income', category: 'refund', note })])).toEqual([])
  }
})
