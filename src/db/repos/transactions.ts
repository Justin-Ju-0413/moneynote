import { db } from '@/db'
import { netRows } from './refunds'
import { assertUnlinked, changedMessage, checkEntry, invalidateTargets, removeEntries, requireCurrent, writeTables } from './commands'
import { cents } from '@/utils/ledger'
import { transactionMatcher } from '@/utils/transactionFilter'
import type { Transaction } from '@/db/types'

// transactions 数据访问层（C1）：命令式查询/写，供 hook 与页面共用，为同步层铺路。
// live 能力由 hook 层 useLiveQuery 薄封装。

/** 最近 N 笔（date 倒序） */
export function getRecentTransactions(limit = 10): Promise<Transaction[]> {
  return db.transactions.orderBy('date').reverse().limit(limit).toArray()
}

/** 日期区间（含端点，date 倒序） */
export function getTransactionsByDateRange(start: string, end: string): Promise<Transaction[]> {
  return db.transactions.where('date').between(start, end, true, true).reverse().toArray()
}

/** 全量（导出/统计/查重等需要全表场景） */
export function getAllTransactions(): Promise<Transaction[]> {
  return db.transactions.toArray()
}

/** 类型 + 日期区间（走 [type+date] 复合索引） */
export function getTransactionsByTypeInRange(
  type: 'expense' | 'income',
  start: string,
  end: string,
): Promise<Transaction[]> {
  return db.transactions
    .where('[type+date]')
    .between([type, start], [type, end], true, true)
    .toArray()
}

export async function addTransaction(
  data: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<number | undefined> {
  return db.transaction('rw', db.transactions, db.categories, async () => {
    const now = Date.now()
    const tx = { ...data, createdAt: now, updatedAt: now }
    await checkEntry(tx)
    return db.transactions.add(tx)
  })
}

export function updateTransaction(id: number, data: Partial<Transaction>, expected?: Transaction) {
  return db.transaction('rw', writeTables(), async () => {
    const old = expected ? await requireCurrent(expected) : await db.transactions.get(id)
    if (!old || old.id !== id) throw new Error(changedMessage)
    const tx = { ...old, ...data, id, createdAt: old.createdAt, importBatchId: old.importBatchId,
      updatedAt: Math.max(Date.now(), old.updatedAt + 1) }
    await checkEntry(tx)
    await assertUnlinked([id])
    await db.transactions.put(tx)
    await invalidateTargets([id])
    return 1
  })
}

export function deleteTransaction(id: number, expected?: Transaction) {
  return db.transaction('rw', writeTables(), async () => {
    if (expected && (await requireCurrent(expected)).id !== id) throw new Error(changedMessage)
    await removeEntries([id])
  })
}

/** 某分类下的交易数（删除分类前检查用） */
export function countTransactionsByCategory(categoryId: string): Promise<number> {
  return db.transactions.where('category').equals(categoryId).count()
}

export interface TransactionFilters {
  basis?: 'raw' | 'net'
  search?: string
  category?: string
  type?: Transaction['type']
  dateStart?: string
  dateEnd?: string
  amountMin?: number
  amountMax?: number
}

export interface TransactionQuery extends TransactionFilters {
  limit: number
  offset?: number
}

// Reverse index order gives date DESC, id DESC. Only materialize the requested page.
function filteredEntries(filters: TransactionFilters, names: Map<string, string>) {
  const { search, category, type, dateStart = '', dateEnd = '\uffff', amountMin, amountMax } = filters
  if (dateStart > dateEnd || (amountMin != null && amountMax != null && amountMin > amountMax)) return null
  const matches = transactionMatcher({ search, category, getCategoryName: id => names.get(id) ?? '' })
  const range = type
    ? db.transactions.where('[type+date]').between([type, dateStart], [type, dateEnd], true, true)
    : db.transactions.where('date').between(dateStart, dateEnd, true, true)
  const ordered = range.reverse()
  if (!category && !search && amountMin == null && amountMax == null) return ordered
  return ordered.filter(t => (amountMin == null || t.amount >= amountMin)
    && (amountMax == null || t.amount <= amountMax) && matches(t))
}

// Open the Dexie read scope before the first await. This lets liveQuery observe
// changes to rows even when no category names need to be fetched.
function readMatches<T>(filters: TransactionFilters, read: (entries: ReturnType<typeof filteredEntries>) => Promise<T>): Promise<T> {
  return db.transaction('r', db.transactions, db.categories, async () => {
    const names = new Map<string, string>()
    if (filters.search?.trim()) {
      for (const category of await db.categories.toArray()) names.set(category.id, category.name)
    }
    return read(filteredEntries(filters, names))
  })
}

async function netMatches(filters: TransactionFilters) {
  return db.transaction('r', db.transactions, db.categories, db.refundLinks, async () => {
    const { dateStart='', dateEnd='\uffff', search, type, category, amountMin, amountMax } = filters
    if (dateStart > dateEnd) return []
    const rows = await netRows(await getTransactionsByDateRange(dateStart,dateEnd))
    const names = new Map((await db.categories.toArray()).map(c => [c.id,c.name]))
    const match = transactionMatcher({ search,category,getCategoryName:id=>names.get(id) ?? '' })
    return rows.filter(t => (!type || t.type === type) && (amountMin == null || Math.abs(t.amount) >= amountMin)
      && (amountMax == null || Math.abs(t.amount) <= amountMax) && match(t))
  })
}

export function queryTransactions({ limit, offset = 0, ...filters }: TransactionQuery): Promise<Transaction[]> {
  if (filters.basis === 'net') return netMatches(filters).then(rows => rows.slice(offset, offset+limit))
  return readMatches(filters, async entries =>
    entries && limit > 0 ? entries.offset(Math.max(0, offset)).limit(limit).toArray() : [])
}

export function summarizeTransactions(filters: TransactionFilters) {
  if (filters.basis === 'net') return netMatches(filters).then(rows => {
    const totals = { count: rows.length, expense: 0, income: 0 }
    for (const row of rows) totals[row.type] += cents(row.amount)
    return totals
  })
  return readMatches(filters, async entries => {
    const totals = { count: 0, expense: 0, income: 0 }
    await entries?.each(tx => {
      totals.count++
      totals[tx.type] += cents(tx.amount)
    })
    return totals
  })
}
