import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/db'
import { defaultCategories, defaultSettings } from '@/db/seed'
import { recordLearning } from '@/nlp/learningRules'
import { CLEARED_TABLES, clearAllData } from './maintenance'

const now = 1_700_000_000_000

/** 给每张表写入一条代表性数据（备份 / 分类 / 设置 / 模板 / 去重策略为应保留项） */
async function seedAll() {
  await db.transactions.add({ id: 1, amount: 12.5, category: 'food', date: '2026-12-01', type: 'expense', createdAt: now, updatedAt: now })
  await db.budgets.add({ category: 'food', amount: 1000, period: 'monthly', createdAt: now, updatedAt: now })
  await db.reviewDecisions.put({ key: 'k', month: '2026-12', signature: 's', action: 'keep', createdAt: now })
  await db.monthClosures.add({
    month: '2026-11', version: 1, createdAt: now, signature: 's', text: 't',
    totals: { expense: 0, income: 0, refund: 0, count: 0, pending: 0 }, budgets: {}, categories: {}, entries: [],
  })
  await db.refundLinks.put({ refundId: 1, expenseId: 2, amountCents: 100, createdAt: now })
  await db.aiSuggestions.add({ task: 'audit', type: 'category', transactionIds: [1], result: 'food', confidence: 0.9, reason: 'r', status: 'pending', createdAt: now })
  await db.dedupRecords.add({ entryAId: 1, entryBId: 2, similarity: 0.9, status: 'PENDING', action: null, detectTime: now })
  await db.chatMessages.add({ role: 'user', content: '奶茶9', createdAt: now })
  await db.auditCache.add({ cacheKey: 'c', task: 'audit', suggestions: '[]', txCount: 1, createdAt: now })
  await db.classificationCache.put({ merchant: 'm', category: 'food', confidence: 0.9, updatedAt: now })
  await db.parseCache.put({
    cacheKey: 'p', originalInput: '奶茶9', hitCount: 1, createdAt: now, updatedAt: now,
    result: { amount: 9, category: 'food', date: '2026-12-01', time: null, note: '奶茶', type: 'expense', confidence: 0.9 },
  })
  await db.importBatches.add({
    id: 'b', sourceName: 'a.csv', createdAt: now, imported: 0, skipped: 0, filtered: 0, userSkipped: 0,
    incomeCents: 0, expenseCents: 0, receipt: [],
  })
  await db.importDrafts.add({ id: 'd', fileHash: 'h', sourceName: 'a.csv', updatedAt: now, revision: 1, pageCount: 1, rows: [] })
  await db.learningRules.add({ merchant: '星巴克', category: 'food', source: 'manual', hitCount: 1, confidence: 1, createdAt: now, updatedAt: now })
  await db.llmUsage.add({ task: 'parse', model: 'm', promptTokens: 1, completionTokens: 1, totalTokens: 2, createdAt: now })
  // 应保留的数据
  await db.backups.add({ createdAt: now, kind: 'manual', payload: '{}' })
  await db.settings.put({ key: 'llm.apiKey', value: 'sk-secret' })
  await db.dedupStrategies.put({ id: 'default', name: '默认', matchFields: ['amount', 'date'], similarityThreshold: 0.8, timeWindow: null, isDefault: true, createdAt: now, updatedAt: now })
}

const count = (name: (typeof CLEARED_TABLES)[number]) => db.table(name).count()

beforeEach(async () => {
  for (const name of CLEARED_TABLES) await db.table(name).clear()
  await Promise.all([db.backups.clear(), db.settings.clear(), db.dedupStrategies.clear(), db.categories.clear(), db.billTemplates.clear()])
  await db.categories.bulkAdd(defaultCategories)
  await db.settings.bulkAdd(defaultSettings)
})

describe('CLEARED_TABLES 与 schema 的表分区', () => {
  // 独立于 CLEARED_TABLES 手写的保留清单：新增表时必须显式决定「清空还是保留」，
  // 否则这里会失败，提醒补上测试而不是让新表悄悄漏出清除范围
  const PRESERVED_TABLES = ['categories', 'settings', 'billTemplates', 'dedupStrategies', 'backups']
  const ALL_TABLES = [
    'transactions', 'categories', 'budgets', 'settings', 'classificationCache', 'parseCache',
    'billTemplates', 'aiSuggestions', 'dedupStrategies', 'dedupRecords', 'backups', 'auditCache',
    'chatMessages', 'learningRules', 'llmUsage', 'importDrafts', 'importBatches', 'refundLinks',
    'reviewDecisions', 'monthClosures',
  ]

  it('CLEARED_TABLES + 保留表 = schema 全部 20 张表，互不重叠', () => {
    const cleared = [...CLEARED_TABLES]
    expect(new Set(cleared).size).toBe(cleared.length)
    expect(cleared.some((name) => PRESERVED_TABLES.includes(name))).toBe(false)
    expect([...cleared, ...PRESERVED_TABLES].sort()).toEqual([...ALL_TABLES].sort())
    // 与 Dexie 实际建表结果核对，避免清单与 schema.ts 脱节
    expect(db.tables.map((t) => t.name).sort()).toEqual([...ALL_TABLES].sort())
  })
})

describe('clearAllData（设置页「清除所有数据」）', () => {
  it('清空全部 15 张用户数据表：含学习规则与 AI 用量记录', async () => {
    await seedAll()
    for (const name of CLEARED_TABLES) expect(await count(name), `seed ${name}`).toBeGreaterThan(0)

    await clearAllData()

    for (const name of CLEARED_TABLES) expect(await count(name), `cleared ${name}`).toBe(0)
  })

  it('保留备份、分类、设置（含 AI 配置）、账单模板与去重策略', async () => {
    await db.billTemplates.add({
      fingerprint: 'f', name: 'tpl', source: 'custom', isBuiltIn: false, fileType: 'csv', headerRowIndex: 0,
      columnMappings: [], filterRules: [], importCount: 0, lastUsedAt: now, createdAt: now, updatedAt: now,
    })
    await seedAll()

    await clearAllData()

    expect(await db.backups.count()).toBe(1)
    expect(await db.settings.get('llm.apiKey')).toEqual({ key: 'llm.apiKey', value: 'sk-secret' })
    expect(await db.settings.get('backup.auto')).toBeUndefined()
    expect(await db.settings.count()).toBe(defaultSettings.length)
    expect(await db.categories.count()).toBe(defaultCategories.length)
    expect(await db.billTemplates.count()).toBe(1)
    expect(await db.dedupStrategies.count()).toBe(1)
  })

  it('撤回学习规则提炼进分类的 keywords，用户自建/内置关键词不受影响', async () => {
    const foodBefore = (await db.categories.get('food'))!
    const userKeyword = '我的自定义词'
    await db.categories.update('food', { keywords: [...foodBefore.keywords, userKeyword] })
    // manual 规则 1 次即提炼：核心词「格林豪泰」写入 housing.keywords
    await recordLearning('格林豪泰', 'housing', 'manual', 1)
    // 手工写入一条「认领」了关键词、但核心词与当前 merchant 不一致的旧规则 → 不应撤回该词
    await db.categories.update('food', { keywords: [...(await db.categories.get('food'))!.keywords, '旧词'] })
    await db.learningRules.add({ merchant: '某商户', category: 'food', source: 'llm', hitCount: 5, confidence: 1, promotedKeyword: '旧词', createdAt: now, updatedAt: now })
    expect((await db.categories.get('housing'))!.keywords).toContain('格林豪泰')
    expect((await db.categories.get('food'))!.keywords).toContain(userKeyword)
    expect((await db.categories.get('food'))!.keywords).toContain('旧词')

    await clearAllData()

    const housing = (await db.categories.get('housing'))!
    expect(housing.keywords).not.toContain('格林豪泰')
    // 内置/默认关键词保持原样
    expect(housing.keywords).toEqual(defaultCategories.find(c => c.id === 'housing')!.keywords)
    const food = (await db.categories.get('food'))!
    expect(food.keywords).toContain(userKeyword)
    expect(food.keywords).toContain('旧词')
    expect(await db.learningRules.count()).toBe(0)
  })

  it('空库调用不报错（幂等）', async () => {
    await expect(clearAllData()).resolves.toBeUndefined()
    await expect(clearAllData()).resolves.toBeUndefined()
  })
})
