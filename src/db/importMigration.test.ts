import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { AppDB } from './schema'

it('从 v14 升级保留原交易、预算、分类、设置、学习规则和备份，不给旧流水添加批次', async () => {
  const old = new Dexie('MoneyNoteDB')
  old.version(14).stores({
    transactions: '++id, date, category, type, note, [type+date], [date+amount+note]',
    budgets: '++id, [category+period]', settings: 'key', categories: 'id, sortOrder',
    learningRules: '++id, merchant, updatedAt', backups: '++id, createdAt, kind',
  })
  const records = {
    transactions: { id: 10, type: 'expense', note: '迁移前', category: 'food', date: '2026-08-01', amount: 32, createdAt: 1, updatedAt: 1 },
    budgets: { id: 1, category: 'food', period: 'monthly', amount: 1000 },
    settings: { key: 'theme', value: 'dark' },
    categories: { id: 'food', name: '餐饮', sortOrder: 1 },
    learningRules: { id: 3, merchant: '食堂', category: 'food', updatedAt: 1 },
    backups: { id: 5, createdAt: 1, kind: 'manual', payload: '{}' },
  }
  for (const [table, row] of Object.entries(records)) await old.table(table).add(row)
  old.close()
  const next = new AppDB()
  try {
    await next.open()
    expect(next.verno).toBe(15)
    for (const [table, row] of Object.entries(records)) expect(await next.table(table).toArray()).toEqual([row])
    expect(await next.importBatches.count()).toBe(0)
    expect(await next.importDrafts.count()).toBe(0)
  } finally { next.close() }
})
