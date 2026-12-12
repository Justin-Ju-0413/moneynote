import { removeEntries } from './commands'
import Dexie from 'dexie'
import { recordLearning } from '@/nlp/learningRules'
import { db } from '@/db'
import type { ImportBatch, SavedDraft, Transaction } from '@/db/types'
import { existingForRows, fallbackCategory, reviewLines } from '@/utils/importReview'
import type { ImportDraft, ReviewLine, ReviewRow } from '@/utils/importReview'

export type ReviewSession = SavedDraft & Pick<ImportDraft, 'pages'>
export const staleDraft = '草稿已在其他窗口更新、入账或移除，请关闭后重新打开。'

async function digest(data: ArrayBuffer) {
  if (!globalThis.crypto?.subtle) throw new Error('请在 HTTPS 或 localhost 下使用账单导入。')
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function fingerprintFile(file: File) {
  if (/\.(pdf|png|jpe?g)$/i.test(file.name) && file.size > 32 * 1024 * 1024) throw new Error('请将文件拆分为每份 32 MB 以内再导入')
  if (/\.xlsx$/i.test(file.name) && file.size > 20 * 1024 * 1024) throw new Error('Excel 文件超过 20 MB，请拆分后再导入')
  return digest(await file.arrayBuffer())
}

export function findDraft(fileHash: string) {
  return db.importDrafts.where('fileHash').equals(fileHash).first()
}

// Explicit allowlist: never persist the page image, raw document text, model settings or consent.
function storedRows(rows: ReviewRow[]): ReviewRow[] {
  return rows.map(row => ({
    sourceKey: row.sourceKey, rowId: row.rowId ?? crypto.randomUUID(), location: row.location, date: row.date,
    time: row.time ?? row.transaction?.time, type: row.type, amount: row.amount, note: row.note,
    category: row.category || row.transaction?.category || fallbackCategory(row.type),
    rememberCategory: row.rememberCategory === true,
    reason: row.reason, filtered: row.filtered, decision: row.decision, original: '',
  }))
}

export async function startDraft(fileHash: string, sourceName: string, input: ImportDraft): Promise<ReviewSession> {
  const categories = new Map((await db.categories.toArray()).map(c => [c.id, c.type]))
  const rows = storedRows(input.rows)
  for (const row of rows) {
    // Stable line numbers from the spreadsheet parser, never from OCR or manual additions.
    row.sourceKey = !input.pages && /^(?:(?:第 )?\d+ 行|行 \d+)$/.test(row.location) ? fileHash+'|'+row.location : undefined
    if (categories.get(row.category || '') !== row.type) row.category = fallbackCategory(row.type)
  }
  return db.transaction('rw', db.importDrafts, async () => {
    const previous = await findDraft(fileHash)
    if (previous) return { ...previous, pages: input.pages }
    const draft: SavedDraft = { id: crypto.randomUUID(), fileHash, sourceName,
      updatedAt: Date.now(), revision: 1, pageCount: input.pages?.length ?? 0, rows }
    await db.importDrafts.add(draft)
    return { ...draft, rows: rows.map((row, i) => ({ ...row, original: input.rows[i].original })), pages: input.pages }
  })
}

async function checkedDraft(id: string, revision: number) {
  const stored = await db.importDrafts.get(id)
  if (!stored || stored.revision !== revision) throw new Error(staleDraft)
  return stored
}

export function saveDraft(id: string, revision: number, rows: ReviewRow[]) {
  return db.transaction('rw', db.importDrafts, async () => {
    await checkedDraft(id, revision)
    await db.importDrafts.update(id, { rows: storedRows(rows), updatedAt: Date.now(), revision: revision + 1 })
    return revision + 1
  })
}

export function discardDraft(draft: SavedDraft) {
  return db.transaction('rw', db.importDrafts, async () => {
    await checkedDraft(draft.id, draft.revision)
    await db.importDrafts.delete(draft.id)
  })
}

export function listBatches(offset: number, limit: number) {
  return db.importBatches.orderBy('createdAt').reverse().offset(offset).limit(limit).toArray()
}

// Fixed field order also works after a JSON backup round-trip. ID and owner are checked separately.
function transactionDigest(tx: Transaction) {
  return digest(new TextEncoder().encode(JSON.stringify([tx.importBatchId, tx.createdAt, tx.updatedAt,
    tx.date, tx.time, tx.type, tx.amount, tx.category, tx.note, tx.rawInput])).buffer)
}

export function commitDraft(id: string, revision: number, preview: ReviewLine[]): Promise<ImportBatch> {
  return db.transaction('rw', [db.importDrafts, db.importBatches, db.transactions, db.categories, db.learningRules], async () => {
    const draft = await checkedDraft(id, revision)
    const categories = new Map((await db.categories.toArray()).map(c => [c.id, c.type]))
    const lines = reviewLines(draft.rows, await existingForRows(draft.rows))
    if (!lines.length || lines.length !== preview.length || lines.some((line, i) =>
      line.status === '待核对' || line.status !== preview[i].status || line.row.rowId !== preview[i].row.rowId ||
      JSON.stringify(line.transaction) !== JSON.stringify(preview[i].transaction))) {
      throw new Error('账本或待核对内容已变化，请重新核对后确认。')
    }
    const now = Date.now()
    const batch: ImportBatch = { id, fileHash: draft.fileHash, sourceName: draft.sourceName, createdAt: now,
      imported: 0, skipped: 0, userSkipped: 0, filtered: 0, incomeCents: 0, expenseCents: 0, receipt: [] }
    const additions: Transaction[] = []
    const corrections = new Map<string, { merchant: string; category: string }>()
    const positions: number[] = []
    for (const { row, status, transaction } of lines) {
      if (status === '待核对') throw new Error('请先处理待核对的流水。')
      if (status === '新增' && transaction) {
        if (categories.get(transaction.category) !== transaction.type) throw new Error('交易分类已变化，请重新选择分类。')
        if (row.rememberCategory && transaction.note?.trim()) {
          const merchant = transaction.note.trim()
          const key = JSON.stringify([transaction.type, merchant])
          const previous = corrections.get(key)
          if (previous && previous.category !== transaction.category) {
            throw new Error('同一备注选中了不同的记忆分类，请保留一种再入账。')
          }
          corrections.set(key, { merchant, category: transaction.category })
        }
        positions.push(batch.receipt.length)
        additions.push({ ...transaction, importBatchId: id, createdAt: now, updatedAt: now })
        const total = transaction.type === 'income' ? 'incomeCents' : 'expenseCents'
        batch[total] += Math.round(transaction.amount * 100)
        if (!Number.isSafeInteger(batch[total])) throw new Error('合计金额过大，请分批导入。')
        batch.imported++
      } else if (status === '规则过滤') batch.filtered++
      else if (status === '用户跳过') batch.userSkipped++
      else batch.skipped++
      batch.receipt.push({ location: row.location, status, sourceKey: row.sourceKey })
    }
    if (additions.length) {
      // Keep the IndexedDB transaction open across WebCrypto, and write only after validation.
      const hashes = await Dexie.waitFor(Promise.all(additions.map(transactionDigest)))
      const ids = await db.transactions.bulkAdd(additions, { allKeys: true })
      positions.forEach((position, i) => Object.assign(batch.receipt[position], {
        transactionId: ids[i], digest: hashes[i], category: additions[i].category,
      }))
    }
    for (const correction of corrections.values()) {
      await recordLearning(correction.merchant, correction.category, 'manual')
    }
    await db.importBatches.add(batch)
    await db.importDrafts.delete(id)
    return batch
  })
}

export interface UndoPreview {
  batchId: string
  removable: number[]
  changed: number
  missing: number
  incomeCents: number
  expenseCents: number
}

async function inspectUndo(batch: ImportBatch): Promise<UndoPreview> {
  if (batch.undo) throw new Error('该批次已撤销。')
  const lines = batch.receipt.filter(row => row.status === '新增')
  const ids = lines.map(line => line.transactionId!)
  if (new Set(ids).size !== ids.length || ids.some(id => !Number.isSafeInteger(id))) throw new Error('回执无效，无法撤销。')
  const txs = await db.transactions.bulkGet(ids)
  const hashes = await Dexie.waitFor(Promise.all(txs.map(tx => tx && transactionDigest(tx))))
  const links = await db.refundLinks.toArray()
  const protectedIds = new Set(links.flatMap(l => [l.refundId,l.expenseId]))
  const result: UndoPreview = { batchId: batch.id, removable: [], changed: 0, missing: 0, incomeCents: 0, expenseCents: 0 }
  txs.forEach((tx, i) => {
    if (!tx) result.missing++
    else if (protectedIds.has(ids[i]) || tx.importBatchId !== batch.id || tx.createdAt !== batch.createdAt ||
      tx.updatedAt !== batch.createdAt || hashes[i] !== lines[i].digest) result.changed++
    else {
      result.removable.push(ids[i])
      result[tx.type === 'income' ? 'incomeCents' : 'expenseCents'] += Math.round(tx.amount * 100)
    }
  })
  return result
}

async function getBatch(id: string) {
  const batch = await db.importBatches.get(id)
  if (!batch) throw new Error('未找到该导入批次。')
  return batch
}

export function previewUndo(id: string) {
  return db.transaction('r', db.refundLinks, db.transactions, db.importBatches, async () => inspectUndo(await getBatch(id)))
}

export function undoBatch(preview: UndoPreview) {
  return db.transaction('rw', [db.refundLinks, db.transactions, db.importBatches, db.dedupRecords, db.aiSuggestions, db.chatMessages], async () => {
    const batch = await getBatch(preview.batchId)
    const current = await inspectUndo(batch)
    if (JSON.stringify(current) !== JSON.stringify(preview)) throw new Error('账本已变化，请重新预览撤销范围。')
    if (!current.removable.length) throw new Error('没有可以撤销的记录。')
    const removed = new Set(current.removable)
    await removeEntries(current.removable)
    batch.undo = { at: Date.now(), removed: removed.size, changed: current.changed, missing: current.missing }
    for (const line of batch.receipt) {
      if (line.transactionId !== undefined && removed.has(line.transactionId)) line.undone = true
    }
    await db.importBatches.put(batch)
    return batch
  })
}
