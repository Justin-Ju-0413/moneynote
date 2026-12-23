import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { db } from '@/db'
import { clearAllData } from './maintenance'
import { createBackup, initAutoBackup, withAutoBackupPaused } from '@/utils/backup'

// backup.ts 在 transactions / budgets / refundLinks / reviewDecisions / monthClosures 上挂了
// deleting 钩子：数据变更 60 秒后自动备份。clearAllData 清空这些表时必须暂停自动备份，
// 否则 60 秒后会生成一份空库自动备份，并可能挤掉最旧的已有自动备份（与「已有备份仍将保留」矛盾）。
// 独立成文件：initAutoBackup 的钩子是模块级一次性安装，避免影响 maintenance.test.ts 的其他用例。

const DEBOUNCE_MS = 60_000
const now = Date.now()

afterEach(() => {
  vi.restoreAllMocks()
})

/** 只拦截 60 秒防抖计时器，其余（fake-indexeddb 调度等）照常放行 */
function installTimerSpy() {
  const scheduled = new Map<number, () => void>()
  const cleared = new Set<number>()
  let nextId = 1_000_000
  const realSetTimeout = globalThis.setTimeout
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
    if (ms === DEBOUNCE_MS) {
      const id = nextId++
      scheduled.set(id, fn)
      return id as unknown as ReturnType<typeof setTimeout>
    }
    return realSetTimeout(fn, ms)
  }) as typeof setTimeout)
  const realClearTimeout = globalThis.clearTimeout
  vi.spyOn(globalThis, 'clearTimeout').mockImplementation(((id: number) => {
    if (scheduled.has(id)) { cleared.add(id); scheduled.delete(id); return }
    realClearTimeout(id as unknown as ReturnType<typeof setTimeout>)
  }) as typeof clearTimeout)
  return { scheduled, cleared, realSetTimeout }
}

describe('clearAllData 与自动备份钩子', () => {
  it('清除时不排定自动备份、不挤掉已有自动备份；清除后新的写入恢复正常排定', async () => {
    await Promise.all([db.transactions.clear(), db.budgets.clear(), db.backups.clear(), db.settings.clear()])
    // 先放一份最近的自动备份，让 initAutoBackup 的启动补备逻辑不再触发
    await db.backups.add({ createdAt: now, kind: 'auto', payload: '{}' })
    const { scheduled, cleared, realSetTimeout } = installTimerSpy()

    await initAutoBackup()
    await db.transactions.add({ amount: 12, category: 'food', date: '2026-12-01', type: 'expense', createdAt: now, updatedAt: now })
    // 普通写入：钩子排定了 60 秒后的自动备份
    expect(scheduled.size).toBe(1)

    await clearAllData()

    // 清除前待触发的备份计时器被取消，清除过程也没有再排定新计时器
    expect(scheduled.size).toBe(0)
    expect(cleared.size).toBe(1)
    // 把任何漏网的计时器回调都触发一遍，也不会多出空备份
    for (const fn of scheduled.values()) fn()
    await new Promise((r) => realSetTimeout(r, 20))
    const backups = await db.backups.toArray()
    expect(backups).toHaveLength(1)
    expect(backups[0].payload).toBe('{}')

    // 暂停结束后，新的写入恢复自动备份排定
    await db.transactions.add({ amount: 30, category: 'food', date: '2026-12-02', type: 'expense', createdAt: now, updatedAt: now })
    expect(scheduled.size).toBe(1)
    // 触发回调：此时库里有 1 笔交易，自动备份应包含它
    for (const fn of scheduled.values()) fn()
    await vi.waitFor(async () => expect(await db.backups.where('kind').equals('auto').count()).toBe(2))
    const latest = await db.backups.where('kind').equals('auto').reverse().sortBy('createdAt')
    const payload = JSON.parse(latest[0].payload) as { tables: { transactions: unknown[] } }
    expect(payload.tables.transactions).toHaveLength(1)
  })

  it('withAutoBackupPaused：回调抛错时也会恢复自动备份', async () => {
    const { scheduled } = installTimerSpy()
    await db.transactions.add({ amount: 1, category: 'food', date: '2026-12-01', type: 'expense', createdAt: now, updatedAt: now })
    scheduled.clear()
    await expect(withAutoBackupPaused(async () => { throw new Error('boom') })).rejects.toThrow('boom')
    // 暂停计数已回退：之后的写入照常排定自动备份（不会卡在暂停状态）
    await db.transactions.add({ amount: 2, category: 'food', date: '2026-12-02', type: 'expense', createdAt: now, updatedAt: now })
    expect(scheduled.size).toBe(1)
    await expect(createBackup('manual')).resolves.toBeTypeOf('number')
  })
})
