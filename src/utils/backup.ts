// 数据备份：自动/手动快照，防止 IndexedDB 意外丢失
// 自动备份通过对核心表挂 Dexie 钩子 + 防抖实现
import { db } from '@/db'
import type { BackupRecord, ImportBatch, MonthClosure, Transaction } from '@/db/types'

// 参与备份的表（缓存类 classificationCache/parseCache 可再生，不计入）
const BACKUP_TABLES = [
  'transactions', 'budgets', 'settings', 'categories',
  'billTemplates', 'aiSuggestions', 'dedupStrategies', 'dedupRecords',
  'learningRules', 'importBatches', 'reviewDecisions', 'refundLinks', 'monthClosures',
] as const

const MAX_AUTO_BACKUPS = 10
const DEBOUNCE_MS = 60_000
const DAY_MS = 24 * 60 * 60 * 1000

let autoTimer: ReturnType<typeof setTimeout> | null = null
let isRestoring = false
let autoPauseCount = 0
let autoEnabled = true
let initialized = false

export function setAutoBackupEnabled(enabled: boolean): void {
  autoEnabled = enabled
}

/**
 * 在回调执行期间暂停自动备份（清除数据等整体清空操作使用）：
 * 清空本身不应在 60 秒后生成一份空库自动备份、并让 pruneBackups 挤掉最旧的已有自动备份。
 * 进入时同时取消尚未触发的待备份计时器（它要快照的数据即将被清除）。
 */
export async function withAutoBackupPaused<T>(fn: () => Promise<T>): Promise<T> {
  autoPauseCount++
  if (autoTimer) {
    clearTimeout(autoTimer)
    autoTimer = null
  }
  try {
    return await fn()
  } finally {
    autoPauseCount--
  }
}

interface BackupPayload {
  version: 1
  createdAt: number
  kind: 'auto' | 'manual'
  tables: Record<string, unknown[]>
}

// 请求持久化存储，降低浏览器在存储压力下驱逐 IndexedDB 的概率
export async function requestPersistentStorage(): Promise<void> {
  try {
    if (navigator.storage?.persist) {
      const already = await navigator.storage.persisted()
      if (!already) await navigator.storage.persist()
    }
  } catch {
    /* 忽略不支持的环境 */
  }
}

export async function createBackup(kind: 'auto' | 'manual' = 'manual'): Promise<number> {
  const tables: Record<string, unknown[]> = {}
  await db.transaction('r', BACKUP_TABLES.map(name => db.table(name)), async () => {
    for (const name of BACKUP_TABLES) tables[name] = await db.table(name).toArray()
  })
  const createdAt = Date.now()
  const payload: BackupPayload = { version: 1, createdAt, kind, tables }
  const id = await db.backups.add({
    createdAt,
    kind,
    payload: JSON.stringify(payload),
  })
  await pruneBackups()
  return id as number
}

export async function listBackups(): Promise<BackupRecord[]> {
  return db.backups.orderBy('createdAt').reverse().toArray()
}

export async function deleteBackup(id: number): Promise<void> {
  await db.backups.delete(id)
}

async function pruneBackups(): Promise<void> {
  const auto = await db.backups.where('kind').equals('auto').reverse().toArray()
  if (auto.length > MAX_AUTO_BACKUPS) {
    const toDelete = auto.slice(MAX_AUTO_BACKUPS).map((b) => b.id).filter((x): x is number => x !== undefined)
    if (toDelete.length) await db.backups.bulkDelete(toDelete)
  }
}

export async function restoreBackup(id: number): Promise<void> {
  const rec = await db.backups.get(id)
  if (!rec) return
  await restoreBackupPayload(rec.payload)
}

function validBatch(batch: ImportBatch) {
  const count = (value: number) => Number.isSafeInteger(value) && value >= 0
  if (!batch.id || typeof batch.id !== 'string' || !count(batch.createdAt) || typeof batch.sourceName !== 'string' ||
    !Array.isArray(batch.receipt) ||
    ![batch.incomeCents, batch.expenseCents, batch.imported, batch.skipped, batch.filtered, batch.userSkipped].every(count)) return false
  const ids = new Set<number>()
  let removed = 0
  const totals = { '新增': 0, '用户跳过': 0, '规则过滤': 0, '重复跳过': 0 }
  for (const row of batch.receipt) {
    if (!row || typeof row.location !== 'string' || typeof row.status !== 'string' || !Object.hasOwn(totals, row.status)) return false
    totals[row.status]++
    if (row.status !== '新增') {
      if (row.transactionId !== undefined || row.digest !== undefined || row.undone || row.category !== undefined) return false
      continue
    }
    if (!row.transactionId || !count(row.transactionId) || ids.has(row.transactionId) ||
      typeof row.category !== 'string' || typeof row.digest !== 'string' || !/^[0-9a-f]{64}$/.test(row.digest)) return false
    ids.add(row.transactionId)
    if (row.undone) removed++
  }
  if (batch.undo) {
    const { at, changed, missing } = batch.undo
    if (![at, changed, missing].every(count) || !removed || batch.undo.removed !== removed ||
      changed + missing + removed !== batch.imported) return false
  } else if (removed) return false
  return totals['新增'] === batch.imported && totals['用户跳过'] === batch.userSkipped &&
    totals['规则过滤'] === batch.filtered && totals['重复跳过'] === batch.skipped
}

function validClosure(row: MonthClosure) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(row.month) || !Number.isSafeInteger(row.version) || row.version < 1 ||
    !Number.isFinite(row.createdAt) || !/^[a-f0-9]{64}$/.test(row.signature) ||
    !Array.isArray(row.entries) || !row.totals || row.entries.length !== row.totals.count || row.totals.pending !== 0 ||
    typeof row.text !== 'string' || !row.budgets || !row.categories ||
    Object.values(row.categories).some(n => typeof n !== 'string') || Object.values(row.budgets).some(v => !Number.isSafeInteger(v))) return false
  const ids = new Set<number>()
  let income = 0, expense = 0, refund = 0
  for (const item of row.entries) {
    if (!item || !Number.isSafeInteger(item.id) || ids.has(item.id) || !Number.isSafeInteger(item.amount) ||
      !['expense','income'].includes(item.type) || typeof item.category !== 'string' || !/^[a-f0-9]{64}$/.test(item.signature) ||
      typeof item.date !== 'string' || !item.date.startsWith(row.month+'-')) return false
    ids.add(item.id)
    if (item.type === 'income') income += item.amount
    else expense += item.amount
    if (item.amount < 0) refund -= item.amount
  }
  return row.totals.income === income && row.totals.expense === expense && row.totals.refund === refund
}

export function parseBackupFile(text: string): BackupPayload {
  const data = JSON.parse(text)
  if (data?.version !== 1 || !Number.isFinite(data.createdAt) || !Array.isArray(data.tables?.transactions)) {
    throw new Error('请选择 MoneyNote 导出的备份快照')
  }
  for (const name of BACKUP_TABLES) {
    const rows = data.tables[name]
    if (rows === undefined) continue // Older snapshots can omit newer tables.
    if (!Array.isArray(rows) || rows.some(r => !r || typeof r !== 'object' || Array.isArray(r))) {
      throw new Error('备份表格式无效')
    }
  }
  for (const row of data.tables.transactions) {
    if (!Number.isFinite(row.amount) || typeof row.date !== 'string' || !['income', 'expense'].includes(row.type)) {
      throw new Error('备份中有无效交易')
    }
  }
  for (const batch of data.tables.importBatches ?? []) {
    if (!validBatch(batch)) throw new Error('备份中有无效导入回执')
  }
  const index = new Map<number | undefined, Transaction>(data.tables.transactions.map((tx: Transaction) => [tx.id,tx] as const))
  for (const closure of data.tables.monthClosures ?? []) {
    if (!validClosure(closure)) throw new Error('备份中有无效月结版本')
  }
  const used = new Map<number,number>()
  for (const l of data.tables.refundLinks ?? []) {
    const r = index.get(l.refundId)
    const x = index.get(l.expenseId)
    const total = (used.get(l.expenseId) ?? 0) + l.amountCents
    if (!r || !x || r.type !== 'income' || x.type !== 'expense' || r.date < x.date ||
        !Number.isSafeInteger(l.amountCents) || l.amountCents <= 0 || Math.round(r.amount*100) !== l.amountCents ||
        total > Math.round(x.amount*100)) throw new Error('备份中有无效退款关联')
    used.set(l.expenseId,total)
  }
  for (const d of data.tables.reviewDecisions ?? []) {
    if (!d.key || typeof d.key !== 'string' || typeof d.signature !== 'string' ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(d.month)) throw new Error('备份中有无效核对记录')
  }
  return data
}

export async function restoreBackupPayload(text: string): Promise<void> {
  const payload = parseBackupFile(text)
  isRestoring = true
  try {
    await db.transaction('rw', [...BACKUP_TABLES.map(name => db.table(name)), db.importDrafts], async () => {
      // Drafts are device-local. Invalidate stale editors even when restoring a legacy backup.
      await db.importDrafts.toCollection().modify(draft => { draft.revision++ })
      for (const table of ['reviewDecisions','refundLinks','monthClosures','dedupRecords','aiSuggestions'] as const) {
        if (!payload.tables[table]) await db.table(table).clear()
      }
      if (!payload.tables.importBatches) {
        await db.importBatches.clear()
        for (const tx of payload.tables.transactions) {
          delete (tx as { importBatchId?: string }).importBatchId
          delete (tx as { sourceKey?: string }).sourceKey
        }
      }
      for (const name of BACKUP_TABLES) {
        const rows = payload.tables[name]
        if (!rows) continue
        const table = db.table(name)
        await table.clear()
        await table.bulkAdd(rows)
      }
    })
  } finally {
    isRestoring = false
  }
}

function scheduleAutoBackup(): void {
  if (!autoEnabled || isRestoring || autoPauseCount > 0) return
  if (autoTimer) clearTimeout(autoTimer)
  autoTimer = setTimeout(() => {
    autoTimer = null
    return createBackup('auto').catch(() => {})
  }, DEBOUNCE_MS)
}

// 挂载钩子并补做启动检查：超过一天无自动备份则补一次
export async function initAutoBackup(): Promise<void> {
  if (initialized) return
  initialized = true

  const setting = await db.settings.get('backup.auto')
  autoEnabled = setting?.value !== false

  for (const name of ['transactions', 'budgets', 'refundLinks', 'reviewDecisions', 'monthClosures'] as const) {
    const table = (db as unknown as { table: (n: string) => { hook: (e: string, fn: () => void) => unknown } }).table(name)
    table.hook('creating', scheduleAutoBackup)
    table.hook('updating', scheduleAutoBackup)
    table.hook('deleting', scheduleAutoBackup)
  }

  const last = await db.backups.where('kind').equals('auto').reverse().first()
  const count = await db.transactions.count()
  if (count > 0 && (!last || Date.now() - last.createdAt > DAY_MS)) {
    createBackup('auto').catch(() => {})
  }
}
