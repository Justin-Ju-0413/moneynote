import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/db'
import type { AiSuggestion, LLMConfig } from '@/llm/types'
import type { Transaction } from '@/db/types'
import { applyReviewed, auditKey, readAudit, stageSuggestions, undoReviewedCategory } from './audit'
import { matchLearningRule, recordLearning } from '@/nlp/learningRules'

const first: Transaction = { id: 1, date: '2026-12-01', amount: 23, category: 'other', note: '示例商户甲',
  type: 'expense', createdAt: 1, updatedAt: 1 }
const rows = [first, { ...first, id: 2, note: '示例商户乙' }]
const config: LLMConfig = { enabled: true, apiKey: 'fake', endpoint: 'https://example.invalid/v1',
  model: 'model-a', maxTokens: 100, temperature: 0, timeout: 1000 }
const item: AiSuggestion = { type: 'category', task: 'audit', transactionIds: [1], result: 'food',
  reason: 'test', confidence: .9, createdAt: 1, status: 'pending', source: 'model' }
const duplicate: AiSuggestion = { ...item, type: 'duplicate', result: '疑似重复', transactionIds: [1,2] }

beforeEach(async () => {
  for (const table of [db.transactions, db.aiSuggestions, db.auditCache, db.learningRules, db.chatMessages, db.dedupRecords]) {
    await table.clear()
  }
  await db.transactions.bulkAdd(rows)
})

it('缓存按服务、模型、脱敏、格式、任务和账本内容隔离，键中不含备注或密钥', async () => {
  const key = await auditKey(config, 'audit', rows)
  expect(key).not.toMatch(/示例商户|fake|example/)
  expect(await auditKey({ ...config, endpoint: 'https://example.invalid' }, 'audit', rows)).toBe(key)
  for (const patch of [{ endpoint: 'https://different.invalid' }, { model: 'other' }, { privacyMode: false },
    { outputMode: 'text' as const }, { batchSize: 3 }]) {
    expect(await auditKey({ ...config, ...patch }, 'audit', rows)).not.toBe(key)
  }
  expect(await auditKey(config, 'dedupe', rows)).not.toBe(key)
  expect(await auditKey(config, 'audit', [{ ...first, note: '新备注' }, rows[1]])).not.toBe(key)
})

it('重复运行、并发写入或忽略后读取缓存，都不复制同一建议', async () => {
  const key = await auditKey(config, 'audit', rows)
  await Promise.all([1, 2].map(() => stageSuggestions('audit', rows, [item, item], key)))
  const list = await db.aiSuggestions.toArray()
  expect(list).toHaveLength(1)
  const cached = await readAudit(key, 'audit', 2)
  expect(cached).toHaveLength(1)
  await db.aiSuggestions.update(list[0].id!, { status: 'dismissed' })
  expect(await stageSuggestions('audit', rows, cached!)).toEqual({ added: 0, repeated: 1 })
  await db.auditCache.update(key, { suggestions: 'broken' })
  expect(await readAudit(key, 'audit', 2)).toBeNull()
})

it('分析中交易发生变化时拒绝保存建议，旧建议不能覆盖后续手动修改', async () => {
  await stageSuggestions('audit', rows, [item])
  const [saved] = await db.aiSuggestions.toArray()
  await db.transactions.update(1, { note: '人工核对' })
  await expect(stageSuggestions('audit', rows, [duplicate])).rejects.toThrow('重新分析')
  await expect(applyReviewed(saved)).rejects.toThrow('重新分析')
  expect((await db.transactions.get(1))?.category).toBe('other')
  expect(await db.learningRules.count()).toBe(0)
})

it('分类确认和撤销更新本地学习，撤销不能覆盖后续编辑', async () => {
  await stageSuggestions('audit', rows, [item])
  const [saved] = await db.aiSuggestions.toArray()
  const undo = await applyReviewed(saved)
  expect((await matchLearningRule(first.note!))?.category).toBe('food')
  await expect(applyReviewed(saved)).rejects.toThrow()
  await undoReviewedCategory(undo!)
  expect((await db.transactions.get(1))?.category).toBe('other')
  expect(await matchLearningRule(first.note!)).toBeNull()
  await db.transactions.update(1, { category: 'shopping' })
  await expect(undoReviewedCategory(undo!)).rejects.toThrow()
  expect((await db.transactions.get(1))?.category).toBe('shopping')
})

it('同一天的退款与消费、重复编号和旧版无快照建议均不能删账', async () => {
  const refund = { ...rows[1], type: 'income' as const, category: 'refund' }
  await db.transactions.put(refund)
  await stageSuggestions('audit', [first, refund], [duplicate, { ...duplicate, transactionIds: [1,1] }])
  expect(await db.aiSuggestions.count()).toBe(0)
  const id = await db.aiSuggestions.add(duplicate)
  await expect(applyReviewed({ ...duplicate, id })).rejects.toThrow('重新分析')
  expect(await db.transactions.count()).toBe(2)
})

it('撤销恢复先前规则，遇到后来改过的规则则保留新选择', async () => {
  await recordLearning(first.note!, 'transport', 'manual')
  await stageSuggestions('audit', rows, [item])
  const [saved] = await db.aiSuggestions.toArray()
  const undo = await applyReviewed(saved)
  await undoReviewedCategory(undo!)
  expect((await matchLearningRule(first.note!))?.category).toBe('transport')
  await stageSuggestions('audit', await db.transactions.toArray(), [item])
  const second = await db.aiSuggestions.where('status').equals('pending').first()
  const again = await applyReviewed(second!)
  await recordLearning(first.note!, 'education', 'manual')
  await undoReviewedCategory(again!)
  expect((await matchLearningRule(first.note!))?.category).toBe('education')
})

it('合并失败完整回滚，重试只删除明确列出的重复项并使关联操作失效', async () => {
  await db.transactions.add({ ...first, id: 3 })
  await stageSuggestions('audit', rows, [duplicate, { ...item, transactionIds: [2] }])
  const [saved] = await db.aiSuggestions.toArray()
  await db.chatMessages.add({ role: 'assistant', content: '', createdAt: 1, card: { txId: 2, kind: 'modify', status: 'pending' } })
  await db.dedupRecords.add({ entryAId: 1, entryBId: 2, similarity: 1, status: 'PENDING', action: null, detectTime: 1 })
  const mock = vi.spyOn(db.aiSuggestions, 'update').mockRejectedValueOnce(new Error('failed'))
  try { await expect(applyReviewed(saved)).rejects.toThrow('failed') } finally { mock.mockRestore() }
  expect(await db.transactions.count()).toBe(3)
  expect(await db.dedupRecords.count()).toBe(1)
  await applyReviewed(saved)
  expect(await db.transactions.toCollection().primaryKeys()).toEqual([1,3])
  expect(await db.dedupRecords.count()).toBe(0)
  expect((await db.chatMessages.toArray())[0].card?.status).toBe('cancelled')
  expect((await db.aiSuggestions.toArray()).map(s => s.status)).toEqual(['accepted','dismissed'])
})
