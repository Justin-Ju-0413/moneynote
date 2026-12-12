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
    expect(next.verno).toBe(16)
    for (const [table, row] of Object.entries(records)) expect(await next.table(table).toArray()).toEqual([row])
    expect(await next.importBatches.count()).toBe(0)
    expect(await next.importDrafts.count()).toBe(0)
  } finally { next.close() }
})

it('v15 迁移后保留原有批次、草稿和主键，不自动关联历史退款', async () => {
  await Dexie.delete('MoneyNoteDB')
  const old = new Dexie('MoneyNoteDB')
  old.version(15).stores({transactions:'++id, date, category, type, note, [type+date], [date+amount+note]',
    importDrafts:'id, &fileHash, updatedAt', importBatches:'id, createdAt'})
  await old.table('transactions').add({id:111,type:'income',amount:30,category:'refund',date:'2026-07-02',importBatchId:'old'})
  await old.table('importDrafts').add({id:'draft',fileHash:'test',revision:3,updatedAt:2})
  await old.table('importBatches').add({id:'old',createdAt:1})
  old.close()
  const next = new AppDB()
  try {
    await next.open()
    expect((await next.transactions.get(111))?.importBatchId).toBe('old')
    expect((await next.importDrafts.get('draft'))?.revision).toBe(3)
    expect((await next.importBatches.get('old'))?.createdAt).toBe(1)
    for (const table of [next.refundLinks,next.reviewDecisions,next.monthClosures]) expect(await table.count()).toBe(0)
  } finally {next.close()}
})
