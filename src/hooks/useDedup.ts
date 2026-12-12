import Dexie from 'dexie'
import { changedMessage, entryFields, removeEntries, writeTables } from '@/db/repos/commands'
import { contentKey } from '@/utils/hash'
import { useCallback } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import type { DedupAction, DedupRecord, Transaction } from '@/db/types'
import { detectDuplicates, DEFAULT_DEDUP_STRATEGY } from '@/utils/dedup'
import { getAllTransactions } from '@/db/repos/transactions'

// 模糊去重审核 hook
function signature(a: Transaction, b: Transaction) {
  return contentKey([a,b].sort((x,y) => x.id! - y.id!).map(entryFields))
}

export function useDedup() {
  // The history page only needs entries with unresolved matches. A complete scan
  // is reserved for the explicit "重新检测" action below.
  const review = useLiveQuery(() => db.transaction('r', db.dedupRecords, db.transactions, async () => {
    const pending = await db.dedupRecords.where('status').equals('PENDING').reverse().sortBy('detectTime')
    const ids = [...new Set(pending.flatMap(r => [r.entryAId, r.entryBId]))]
    const txMap = new Map<number, Transaction>()
    if (ids.length) {
      const rows = await db.transactions.bulkGet(ids)
      rows.forEach((tx, i) => { if (tx) txMap.set(ids[i], tx) })
    }
    return { txMap, pendingRecords: pending.filter(r => txMap.has(r.entryAId) && txMap.has(r.entryBId) && txMap.get(r.entryAId)?.type === txMap.get(r.entryBId)?.type) }
  }), [])

  // 确保默认策略存在
  const ensureDefaultStrategy = useCallback(async () => {
    const existing = await db.dedupStrategies.get('default')
    if (!existing) {
      await db.dedupStrategies.put({ ...DEFAULT_DEDUP_STRATEGY, createdAt: Date.now(), updatedAt: Date.now() })
    }
    return existing ?? DEFAULT_DEDUP_STRATEGY
  }, [])

  // 运行查重：清掉旧 PENDING，写入新检测到的重复对
  const detect = useCallback(async (): Promise<number> => {
    const strategy = await ensureDefaultStrategy()
    return db.transaction('rw', db.transactions, db.dedupRecords, async () => {
      const all = await getAllTransactions()
      const map = new Map(all.map(t => [t.id, t]))
      const ignored = new Set((await db.dedupRecords.where('status').equals('IGNORED').toArray()).map(r => r.snapshot))
      const found = detectDuplicates(all, strategy)
      const records = (await Dexie.waitFor(Promise.all(found.map(async r => ({
        ...r, snapshot: await signature(map.get(r.entryAId)!, map.get(r.entryBId)!),
      }))))).filter(r => !ignored.has(r.snapshot))
      await db.dedupRecords.where('status').equals('PENDING').delete()
      if (records.length) await db.dedupRecords.bulkAdd(records)
      return records.length
    })
  }, [ensureDefaultStrategy])

  // 处理一个重复对：按动作删除/合并对应交易，并更新记录状态。返回被删除的交易以便撤销。
  const handleDuplicate = useCallback(async (record: DedupRecord, action: DedupAction): Promise<Transaction | null> => {
    if (record.id === undefined) return null

    const deleteId =
      action === 'DELETE_A' || action === 'MERGE_KEEP_B' ? record.entryAId
        : action === 'DELETE_B' || action === 'MERGE_KEEP_A' ? record.entryBId
          : null

    return db.transaction('rw', writeTables(), async () => {
      const current = await db.dedupRecords.get(record.id!)
      if (!current || current.status !== 'PENDING' || current.snapshot !== record.snapshot ||
        current.entryAId !== record.entryAId || current.entryBId !== record.entryBId) throw new Error(changedMessage)
      const [a,b] = await db.transactions.bulkGet([current.entryAId, current.entryBId])
      if (!a || !b || a.type !== b.type || current.snapshot !== await Dexie.waitFor(signature(a,b))) throw new Error(changedMessage)
      if (deleteId !== null) await removeEntries([deleteId], current.id)
      const status = action === 'IGNORE' ? 'IGNORED' : action.startsWith('MERGE') ? 'MERGED' : 'DELETED'
      await db.dedupRecords.update(record.id!, { status, action, handleTime: Date.now() })
      return deleteId === null ? null : deleteId === a.id ? a : b
    })
  }, [])

  const clearPending = useCallback(async () => {
    await db.dedupRecords.where('status').equals('PENDING').delete()
  }, [])

  return {
    pendingRecords: review?.pendingRecords ?? [],
    txMap: review?.txMap ?? new Map<number, Transaction>(),
    detect,
    handleDuplicate,
    clearPending,
  }
}
