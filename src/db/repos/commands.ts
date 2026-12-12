import { db } from '@/db'
import type { Transaction } from '@/db/types'
import { validEntry } from '@/utils/ledger'

export const changedMessage = '记录已变化，请关闭后重新核对。'

export function writeTables() {
  return [db.refundLinks, db.transactions, db.categories, db.aiSuggestions, db.dedupRecords, db.chatMessages]
}

export function entryFields(t: Transaction) {
  return [t.id, t.createdAt, t.updatedAt, t.importBatchId, t.type, t.category, t.amount, t.date, t.time, t.note]
}

export async function requireCurrent(expected: Transaction) {
  const tx = expected.id && await db.transactions.get(expected.id)
  if (!tx || JSON.stringify(entryFields(tx)) !== JSON.stringify(entryFields(expected))) throw new Error(changedMessage)
  return tx
}

export async function checkEntry(tx: Transaction) {
  if (!validEntry(tx)) throw new Error('请检查日期和金额，金额必须大于零且最多两位小数')
  if ((await db.categories.get(tx.category))?.type !== tx.type) throw new Error('分类已变化，请重新选择')
}

// Run inside the caller's write transaction. Invalidate stale actions atomically.
export async function invalidateTargets(ids: number[], exceptRecord?: number) {
  const touched = new Set(ids)
  await db.dedupRecords.where('status').equals('PENDING')
    .filter(r => r.id !== exceptRecord && (touched.has(r.entryAId) || touched.has(r.entryBId))).delete()
  await db.aiSuggestions.where('status').equals('pending')
    .filter(s => s.transactionIds.some(id => touched.has(id))).modify({ status: 'dismissed' })
  await db.chatMessages.filter(m => m.card?.status === 'pending' && m.card.txId !== undefined && touched.has(m.card.txId))
    .modify(m => { if (m.card) m.card.status = 'cancelled' })
}

export async function assertUnlinked(ids: number[]) {
  if (!ids.length) return
  const related = await db.refundLinks.where('expenseId').anyOf(ids).first()
  if (related || await db.refundLinks.where('refundId').anyOf(ids).first())
    throw new Error('请先在明细中解除退款关联，再更改这笔记录。')
}

export async function removeEntries(ids: number[], exceptRecord?: number) {
  await assertUnlinked(ids)
  await db.transactions.bulkDelete(ids)
  await invalidateTargets(ids, exceptRecord)
}

export function restoreEntry(tx: Transaction) {
  return db.transaction('rw', db.transactions, db.categories, db.importBatches, db.reviewDecisions, async () => {
    await checkEntry(tx)
    if (tx.importBatchId) {
      const batch = await db.importBatches.get(tx.importBatchId)
      if (!batch || batch.undo) throw new Error(changedMessage)
    }
    await db.transactions.add(tx)
    await db.reviewDecisions.where('month').equals(tx.date.slice(0,7)).filter(d=>d.action==='merge' && d.key.split(':')[1]?.split(',').includes(String(tx.id))).delete()
  })
}
