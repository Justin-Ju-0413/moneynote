import 'fake-indexeddb/auto'
import { beforeEach, expect, it, vi } from 'vitest'
import { db } from '@/db'
import { createBackup, restoreBackupPayload } from '@/utils/backup'
import { existingForRows, reviewLines, type ReviewRow } from '@/utils/importReview'
import { commitDraft, startDraft, discardDraft, findDraft, saveDraft, previewUndo, undoBatch, listBatches } from './imports'
import type { SavedDraft } from '../types'

const base: ReviewRow = { amount: '12.34', date: '2026-12-01', note: '早餐', category: 'food',
  type: 'expense', reason: '', original: '不得保存 OCR 原文', location: '第 2 行' }
const start = (rows = [base], hash = 'same-file') => startDraft(hash, '虚构账单', { rows })
async function commit(d: SavedDraft) {
  return commitDraft(d.id, d.revision, reviewLines(d.rows, await existingForRows(d.rows)))
}
beforeEach(async () => {
  for (const table of [db.transactions, db.importDrafts, db.importBatches, db.dedupRecords, db.aiSuggestions, db.chatMessages, db.backups, db.learningRules]) {
    await table.clear()
  }
})

it('同文件只有一个草稿，不保存原件、原文、密钥或在线发送授权', async () => {
  const raw = { ...base, apiKey: 'fixture-secret', selected: [1] }
  const draft = await startDraft('same-file', '图片', { rows: [raw], pages: [{ number: 1, image: 'data:image/jpg;base64,ABCD' }] })
  const duplicate = await start()
  expect(draft.pages).toHaveLength(1)
  expect(duplicate.id).toBe(draft.id)
  expect(duplicate.pages).toBeUndefined()
  const next = await saveDraft(draft.id, 1, [{ ...raw, decision: 'skip', note: '自定义' }])
  expect(next).toBe(2)
  const saved = await findDraft('same-file')
  expect(saved?.rows[0]).toMatchObject({ note: '自定义', decision: 'skip' })
  expect(JSON.stringify(saved)).not.toMatch(/data:image|不得保存|fixture-secret|selected|pages/)
  await expect(saveDraft(draft.id, 1, [base])).rejects.toThrow('其他窗口')
  await expect(discardDraft(draft)).rejects.toThrow('其他窗口')
  await discardDraft(saved!)
  await expect(saveDraft(draft.id, 2, [base])).rejects.toThrow()
  expect(await db.importDrafts.count()).toBe(0)
})

it('500 笔表格核对，金额精确到分，跳过、过滤、反向收入和重导均有回执', async () => {
  const rows = Array.from({ length: 496 }, (_, i) => ({ ...base, amount: String(i + 1), location: '行 ' + i }))
  rows.push({ ...rows[0] }, { ...rows[0], type: 'income' }, { ...base, decision: 'skip' }, { ...base, filtered: true })
  const result = await commit(await start(rows))
  expect(result).toMatchObject({ imported: 497, skipped: 1, filtered: 1, userSkipped: 1,
    incomeCents: 100, expenseCents: 496 * 497 * 50 })
  expect(result.receipt).toHaveLength(500)
  expect(result.receipt.filter(r => r.transactionId)).toHaveLength(497)
  const again = await commit(await start(rows))
  expect(again).toMatchObject({ imported: 0, skipped: 498 })
  expect(await db.transactions.count()).toBe(497)
  expect((await listBatches(1, 1))[0].id).toBe(result.id)
  expect((await previewUndo(again.id)).removable).toEqual([])
})

it('两个窗口确认同一草稿只会入账一次，失效窗口不能重建草稿', async () => {
  const [a, b] = await Promise.all([start(), start()])
  const results = await Promise.allSettled([commit(a), commit(b)])
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  expect(await db.transactions.count()).toBe(1)
  expect(await db.importBatches.count()).toBe(1)
  await expect(saveDraft(b.id, b.revision, b.rows)).rejects.toThrow('其他窗口')
})

it('预览后新增同笔交易或仍有待核对行，拒绝提交并保留草稿', async () => {
  const a = await start()
  const preview = reviewLines(a.rows, [])
  const b = await start([base], 'another')
  await commit(b)
  await expect(commitDraft(a.id, a.revision, preview)).rejects.toThrow('重新核对')
  const unresolved = await start([{ ...base, date: '' }], 'invalid')
  await expect(commit(unresolved)).rejects.toThrow('重新核对')
  expect(await db.importDrafts.count()).toBe(2)
  expect(await db.transactions.count()).toBe(1)
})

it('回执写入失败，交易和显式勾选的学习规则一起回滚且可重试', async () => {
  const draft = await start([{ ...base, rememberCategory: true, note: '示例小铺' }])
  expect(await db.learningRules.count()).toBe(0)
  const spy = vi.spyOn(db.importBatches, 'add').mockRejectedValueOnce(new Error('quota'))
  try { await expect(commit(draft)).rejects.toThrow('quota') } finally { spy.mockRestore() }
  expect(await db.transactions.count()).toBe(0)
  expect(await db.importDrafts.get(draft.id)).toBeDefined()
  expect(await db.learningRules.count()).toBe(0)
  expect((await commit(draft)).imported).toBe(1)
  expect((await db.learningRules.toArray())[0]).toMatchObject({ merchant: '示例小铺', source: 'manual' })
})

it('未勾选、跳过、重复和冲突的行不产生学习规则', async () => {
  const remember = { ...base, rememberCategory: true }
  await commit(await start([base, remember, { ...remember, note: '跳过', decision: 'skip' }]))
  expect(await db.learningRules.count()).toBe(0)
  const conflict = await start([{ ...remember, amount: '10' }, { ...remember, amount: '20', category: 'shopping' }])
  await expect(commit(conflict)).rejects.toThrow('记忆分类')
  expect(await db.learningRules.count()).toBe(0)
  expect(await db.transactions.count()).toBe(1)
})

it('预览变化后拒绝撤销，修订时间或内容任一改变都保留，删除记录不恢复', async () => {
  const older = await commit(await start())
  const batch = await commit(await start([base, ...[2,3,4,5].map(amount => ({ ...base, amount: String(amount) }))]))
  const stale = await previewUndo(batch.id)
  const [edited, missing, changedTime, safe] = stale.removable
  await db.transactions.update(edited, { note: '更正备注' })
  await db.transactions.delete(missing)
  await db.transactions.update(changedTime, { updatedAt: batch.createdAt + 1 })
  await expect(undoBatch(stale)).rejects.toThrow('重新预览')
  const preview = await previewUndo(batch.id)
  expect(preview).toMatchObject({ removable: [safe], changed: 2, missing: 1, incomeCents: 0, expenseCents: 500 })
  const result = await undoBatch(preview)
  expect(result.undo).toMatchObject({ removed: 1, changed: 2, missing: 1 })
  expect(await db.transactions.get(older.receipt[0].transactionId!)).toBeDefined()
  expect(await db.transactions.count()).toBe(3)
  expect((await db.transactions.get(edited))?.note).toBe('更正备注')
  await expect(undoBatch(preview)).rejects.toThrow('已撤销')
  expect((await commit(await start([{ ...base, amount: '5' }]))).imported).toBe(1)
})

it('清理与撤销交易相关的待处理引用，保留其他交易和已完成卡片', async () => {
  const batch = await commit(await start())
  const p = await previewUndo(batch.id)
  const id = p.removable[0]
  await db.dedupRecords.add({ entryAId: id, entryBId: 500, status: 'PENDING', similarity: 1, action: null, detectTime: 1 })
  for (const txId of [id, id + 1]) {
    await db.aiSuggestions.add({ task: 'audit', type: 'anomaly', result: '异常', transactionIds: [txId],
      status: 'pending', createdAt: 1, confidence: 1, reason: '' })
    await db.chatMessages.add({ role: 'assistant', content: '', createdAt: 1, card: { txId, kind: 'delete', status: 'pending' } })
  }
  await db.chatMessages.add({ role: 'assistant', content: '', createdAt: 1, card: { txId: id, kind: 'modify', status: 'confirmed' } })
  await undoBatch(p)
  expect(await db.dedupRecords.count()).toBe(0)
  expect((await db.aiSuggestions.toArray()).map(r => r.status)).toEqual(['dismissed', 'pending'])
  expect((await db.chatMessages.toArray()).map(r => r.card?.status)).toEqual(['cancelled', 'pending', 'confirmed'])
})

it('快照包含回执，不含草稿。旧备份清理过期批次，保留本机进度并使旧窗口失效', async () => {
  const batch = await commit(await start())
  const local = await start([base], 'pending')
  const id = await createBackup()
  const payload = (await db.backups.get(id))!.payload
  expect(payload).not.toContain('importDrafts')
  await undoBatch(await previewUndo(batch.id))
  await restoreBackupPayload(payload)
  expect((await previewUndo(batch.id)).removable).toHaveLength(1)
  const legacy = JSON.parse(payload)
  delete legacy.tables.importBatches
  await restoreBackupPayload(JSON.stringify(legacy))
  expect(await db.importBatches.count()).toBe(0)
  expect((await db.transactions.toArray())[0].importBatchId).toBeUndefined()
  expect((await db.importDrafts.get(local.id))?.rows).toHaveLength(1)
  await expect(commit(local)).rejects.toThrow('其他窗口')
})

it('损坏的回执不覆盖账本，已部分撤销的回执能完整恢复', async () => {
  const batch = await commit(await start([base, { ...base, amount: '19' }]))
  const id = batch.receipt[0].transactionId!
  await db.transactions.update(id, { note: '后改' })
  await undoBatch(await previewUndo(batch.id))
  const snapshot = (await db.backups.get(await createBackup()))!.payload
  const broken = JSON.parse(snapshot)
  broken.tables.importBatches[0].receipt[1].transactionId = id
  broken.tables.transactions = []
  await expect(restoreBackupPayload(JSON.stringify(broken))).rejects.toThrow('无效导入回执')
  expect((await db.transactions.get(id))?.note).toBe('后改')
  await db.importBatches.clear()
  await restoreBackupPayload(snapshot)
  expect((await db.importBatches.get(batch.id))?.undo).toMatchObject({ removed: 1, changed: 1 })
  await expect(previewUndo(batch.id)).rejects.toThrow('已撤销')
})
