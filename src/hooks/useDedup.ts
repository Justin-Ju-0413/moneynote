import { useCallback } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import type { DedupAction, DedupRecord, Transaction } from '@/db/types'
import { detectDuplicates, DEFAULT_DEDUP_STRATEGY } from '@/utils/dedup'
import { getAllTransactions } from '@/db/repos/transactions'

// 模糊去重审核 hook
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
    return { txMap, pendingRecords: pending.filter(r => txMap.has(r.entryAId) && txMap.has(r.entryBId)) }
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
    await ensureDefaultStrategy()
    const allTxs = await getAllTransactions()
    const records = detectDuplicates(allTxs)

    await db.transaction('rw', db.dedupRecords, async () => {
      // 清除旧的待审记录（已处理的保留留痕）
      await db.dedupRecords.where('status').equals('PENDING').delete()
      if (records.length > 0) {
        await db.dedupRecords.bulkAdd(records)
      }
    })

    return records.length
  }, [ensureDefaultStrategy])

  // 处理一个重复对：按动作删除/合并对应交易，并更新记录状态。返回被删除的交易以便撤销。
  const handleDuplicate = useCallback(async (record: DedupRecord, action: DedupAction): Promise<Transaction | null> => {
    if (record.id === undefined) return null

    const deleteId =
      action === 'DELETE_A' || action === 'MERGE_KEEP_B' ? record.entryAId
        : action === 'DELETE_B' || action === 'MERGE_KEEP_A' ? record.entryBId
          : null

    let deleted: Transaction | null = null
    if (deleteId !== null) {
      deleted = (await db.transactions.get(deleteId)) ?? null
      await db.transactions.delete(deleteId)
    }

    const status = action === 'IGNORE' ? 'IGNORED' : action.startsWith('MERGE') ? 'MERGED' : 'DELETED'
    await db.dedupRecords.update(record.id, {
      status,
      action,
      handleTime: Date.now(),
    })
    return deleted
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
