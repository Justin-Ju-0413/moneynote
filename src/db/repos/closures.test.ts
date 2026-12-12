import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { db } from '@/db'
import { previewClosure, closeMonth } from './closures'
import { createBackup, restoreBackupPayload } from '@/utils/backup'
import { deleteTransaction, updateTransaction } from './transactions'
import { linkRefund } from './refunds'
import { saveMonthlyBudget } from './daily'
import { decide, deferDraft } from './review'
import type { Transaction } from '@/db/types'

const month='2026-11'
const today='2026-12-13'
const entry:Transaction={id:1,date:'2026-11-03',category:'education',amount:100,type:'expense',note:'私密说明',updatedAt:1,createdAt:1}
const preview=()=>previewClosure(month,today)
const save=async()=>closeMonth(month,today,(await preview()).basis)

beforeEach(async()=>{
  await Promise.all([db.transactions,db.monthClosures,db.refundLinks,db.reviewDecisions,db.importDrafts,db.budgets].map(t=>t.clear()))
  await db.transactions.add(entry)
})

it('同一份预览不能重复月结，补录、修改和删除生成差异，后续预算不影响历史',async()=>{
  await db.budgets.add({category:'total',period:'monthly',amount:320,createdAt:1,updatedAt:1})
  const basis=(await preview()).basis
  const results=await Promise.allSettled([closeMonth(month,today,basis),closeMonth(month,today,basis)])
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1)
  const first=(await preview()).latest!
  expect(first.totals.expense).toBe(10000)
  expect(JSON.stringify(first)).not.toContain('私密说明')
  await db.budgets.toCollection().modify({amount:50})
  expect((await preview()).dirty).toBe(false)
  await db.transactions.add({...entry,id:2,amount:28,date:'2026-11-30'})
  const amended=await preview()
  expect(amended.dirty).toBe(true)
  expect(amended.changes.map(c=>c.kind)).toEqual(['补录'])
  expect(amended.draft.budgets.total).toBe(32000)
  await updateTransaction(1,{amount:80})
  await expect(closeMonth(month,today,amended.basis)).rejects.toThrow('重新预览')
  expect((await preview()).changes.map(c=>c.kind)).toContain('修改')
  await deleteTransaction(1)
  expect((await preview()).changes.map(c=>c.kind)).toContain('移除')
  const v2=await save()
  expect(v2.version).toBe(2)
  expect((await preview()).versions).toEqual([v2,first])
  expect((await preview()).dirty).toBe(false)
})

it('只修改当月总预算或分类限额也可重新月结，旧版本冻结且过期预览不能提交', async () => {
  const current = today.slice(0, 7)
  const read = () => previewClosure(current, today)
  await saveMonthlyBudget('total', '320')
  const first = await closeMonth(current, today, (await read()).basis)
  await saveMonthlyBudget('total', '320.01')
  const modified = await read()
  expect(modified.dirty).toBe(true)
  expect(modified.changes).toHaveLength(0)
  await saveMonthlyBudget('food', '100')
  await expect(closeMonth(current, today, modified.basis)).rejects.toThrow('重新预览')
  const second = await closeMonth(current, today, (await read()).basis)
  expect(second.version).toBe(2)
  expect(second.budgets).toEqual({ total: 32001, food: 10000 })
  expect((await read()).versions).toEqual([second, first])
  expect((await read()).dirty).toBe(false)
  await saveMonthlyBudget('food', '0')
  expect((await read()).dirty).toBe(true)
  const historical = await previewClosure(current, '2027-01-01')
  expect(historical.dirty).toBe(false)
  expect(historical.draft.budgets).toEqual(second.budgets)
})

it('跨月退款只改变退款月，未决事项阻止月结，回执和快照可随备份迁移',async()=>{
  await save()
  const r:Transaction={...entry,id:2,date:'2026-12-09',amount:30,type:'income',category:'refund'}
  await db.transactions.add(r)
  const dec=()=>previewClosure('2026-12',today)
  await expect(closeMonth('2026-12',today,(await dec()).basis)).rejects.toThrow('待核对')
  await linkRefund(r,entry,10000)
  const snapshot=await closeMonth('2026-12',today,(await dec()).basis)
  expect(snapshot.totals).toMatchObject({expense:-3000,refund:3000,income:0})
  expect((await preview()).dirty).toBe(false)
  const payload=(await db.backups.get(await createBackup()))!.payload
  await db.monthClosures.clear()
  await restoreBackupPayload(payload)
  expect((await dec()).latest).toEqual(snapshot)
  const malformed=JSON.parse(payload)
  malformed.tables.monthClosures[0].entries[0].amount++
  await expect(restoreBackupPayload(JSON.stringify(malformed))).rejects.toThrow('月结')
  expect(await db.monthClosures.count()).toBe(2)
  delete malformed.tables.monthClosures
  await restoreBackupPayload(JSON.stringify(malformed))
  expect(await db.monthClosures.count()).toBe(0)
})

it('同金额同方向明确保留后可以结账，重复标记不改变收支',async()=>{
  await db.transactions.add({...entry,id:2})
  expect((await preview()).draft.totals.pending).toBe(1)
  await decide({key:'duplicate:1,2',kind:'duplicate',source:'本地规则',reason:'',suggestionIds:[],rows:[entry,{...entry,id:2}]},'keep')
  expect((await save()).totals.expense).toBe(20000)
})

it('草稿按月排除，更新后重新出现，不会删除草稿',async()=>{
  const d={id:'two',pageCount:0,fileHash:'ab',sourceName:'双月账单',revision:1,updatedAt:1,rows:['2026-11-30','2026-12-01'].map(date=>({
    date,type:'expense',amount:'32',location:'第 2 行',note:'午餐',original:'',reason:''
  }))}
  await db.importDrafts.add(d)
  expect((await preview()).draft.totals.pending).toBe(1)
  await deferDraft(d,month)
  expect((await preview()).draft.totals.pending).toBe(0)
  expect((await previewClosure('2026-12',today)).draft.totals.pending).toBe(1)
  await db.importDrafts.update(d.id,{revision:2})
  expect((await preview()).draft.totals.pending).toBe(1)
})
