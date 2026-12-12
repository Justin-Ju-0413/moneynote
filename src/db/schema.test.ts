import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach } from 'vitest'
import { db } from './index'

// schema 契约单测:用 fake-indexeddb 在 node 环境验证 DB 打开、20 张表存在、
// transactions CRUD、以及 [type+date] 复合索引的范围查询(月收支聚合依赖)。
// 为未来 upgrade() 数据迁移提供测试地基(ROADMAP P1-6)。
describe('schema 契约', () => {
  beforeEach(async () => {
    await db.transactions.clear()
  })

  it('db 打开并具备全部 20 张表', () => {
    expect(db.monthClosures).toBeDefined()
    expect(db.refundLinks).toBeDefined()
    expect(db.reviewDecisions).toBeDefined()
    expect(db.importDrafts).toBeDefined()
    expect(db.importBatches).toBeDefined()
    expect(db.transactions).toBeDefined()
    expect(db.categories).toBeDefined()
    expect(db.budgets).toBeDefined()
    expect(db.settings).toBeDefined()
    expect(db.classificationCache).toBeDefined()
    expect(db.parseCache).toBeDefined()
    expect(db.billTemplates).toBeDefined()
    expect(db.aiSuggestions).toBeDefined()
    expect(db.dedupStrategies).toBeDefined()
    expect(db.dedupRecords).toBeDefined()
    expect(db.backups).toBeDefined()
    expect(db.auditCache).toBeDefined()
    expect(db.chatMessages).toBeDefined()
    expect(db.learningRules).toBeDefined()
    expect(db.llmUsage).toBeDefined()
  })

  it('llmUsage 表可增删改查（C3 成本可观测）', async () => {
    const id = await db.llmUsage.add({
      task: 'audit', model: 'deepseek-v4-flash',
      promptTokens: 10, completionTokens: 5, totalTokens: 15,
      createdAt: 1000,
    })
    const row = await db.llmUsage.get(id)
    expect(row?.totalTokens).toBe(15)
    const byTime = await db.llmUsage.where('createdAt').between(0, 2000, true, true).toArray()
    expect(byTime).toHaveLength(1)
    await db.llmUsage.delete(id)
    expect(await db.llmUsage.count()).toBe(0)
  })

  it('transactions CRUD', async () => {
    const id = await db.transactions.add({
      amount: 10,
      category: 'food',
      date: '2026-07-23',
      type: 'expense',
      note: '测试',
      createdAt: 1,
      updatedAt: 1,
    })
    expect((await db.transactions.get(id))?.amount).toBe(10)

    await db.transactions.update(id, { amount: 20 })
    expect((await db.transactions.get(id))?.amount).toBe(20)

    await db.transactions.delete(id)
    expect(await db.transactions.get(id)).toBeUndefined()
  })

  it('[type+date] 复合索引支持按类型+日期范围查询', async () => {
    await db.transactions.bulkAdd([
      { amount: 10, category: 'food', date: '2026-07-01', type: 'expense', note: 'a', createdAt: 1, updatedAt: 1 },
      { amount: 20, category: 'food', date: '2026-07-15', type: 'expense', note: 'b', createdAt: 2, updatedAt: 2 },
      { amount: 30, category: 'salary', date: '2026-07-15', type: 'income', note: 'c', createdAt: 3, updatedAt: 3 },
    ])
    const expense = await db.transactions
      .where('[type+date]')
      .between(['expense', '2026-07-01'], ['expense', '2026-07-31'], true, true)
      .toArray()
    expect(expense).toHaveLength(2)
    expect(expense.every((t) => t.type === 'expense')).toBe(true)

    const income = await db.transactions
      .where('[type+date]')
      .between(['income', '2026-07-01'], ['income', '2026-07-31'], true, true)
      .toArray()
    expect(income).toHaveLength(1)
    expect(income[0].category).toBe('salary')
  })

  it('chatMessages 表可读写(聊天历史持久化)', async () => {
    await db.chatMessages.clear()
    const id = await db.chatMessages.add({
      role: 'user',
      content: '测试',
      createdAt: 1,
    })
    const all = await db.chatMessages.orderBy('createdAt').toArray()
    expect(all).toHaveLength(1)
    expect(all[0].id).toBe(id)
    await db.chatMessages.clear()
  })

  it('learningRules 表可增删改查', async () => {
    const id = await db.learningRules.add({
      merchant: '格林豪泰', category: 'housing', source: 'manual',
      hitCount: 1, confidence: 1, createdAt: 1, updatedAt: 1,
    })
    const row = await db.learningRules.get(id)
    expect(row?.category).toBe('housing')
    const byMerchant = await db.learningRules.where('merchant').equals('格林豪泰').toArray()
    expect(byMerchant).toHaveLength(1)
    await db.learningRules.delete(id)
    expect(await db.learningRules.count()).toBe(0)
  })

  it('v14 契约：transactions 含 note 索引（category 自 v1 已有，不重复），索引可前缀查询', async () => {
    // 索引声明断言（Dexie 由 version 链解析，不依赖真实 IDB 实现）
    const indexNames = db.transactions.schema.indexes.map((idx) => idx.name)
    expect(indexNames).toContain('date')
    expect(indexNames).toContain('category')
    expect(indexNames).toContain('note')
    expect(indexNames).toContain('[type+date]')
    expect(indexNames).toContain('[date+amount+note]')

    // note 索引功能验证：前缀查询（大小写不敏感）+ 无 note 记录不进索引
    await db.transactions.bulkAdd([
      { amount: 1, category: 'food', date: '2026-09-01', type: 'expense', note: 'Starbucks', createdAt: 1, updatedAt: 1 },
      { amount: 2, category: 'food', date: '2026-09-02', type: 'expense', note: 'star 咖啡', createdAt: 2, updatedAt: 2 },
      { amount: 3, category: 'food', date: '2026-09-03', type: 'expense', note: '瑞幸咖啡', createdAt: 3, updatedAt: 3 },
      { amount: 4, category: 'food', date: '2026-09-04', type: 'expense', createdAt: 4, updatedAt: 4 },
    ])
    const star = await db.transactions.where('note').startsWithIgnoreCase('star').toArray()
    expect(star.map((t) => t.amount).sort()).toEqual([1, 2])

    const zh = await db.transactions.where('note').startsWithIgnoreCase('瑞幸').toArray()
    expect(zh).toHaveLength(1)
    expect(zh[0].amount).toBe(3)
  })
})
