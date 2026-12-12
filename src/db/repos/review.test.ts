import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { db } from '@/db'
import { decide, reviewMonth, reviewTables } from './review'
import { candidates, linkRefund, netRange, unlinkRefund } from './refunds'
import { computeRangeStats } from './stats'
import { deleteTransaction, queryTransactions, summarizeTransactions, updateTransaction } from './transactions'
import { createBackup, restoreBackupPayload } from '@/utils/backup'
import type { Transaction } from '@/db/types'

const original: Transaction = {id:1,type:'expense',amount:100,category:'education',date:'2026-11-26',note:'书店',createdAt:1,updatedAt:1}
const refund: Transaction = {...original,id:2,type:'income',amount:30,category:'refund',date:'2026-12-09',note:'书店退款'}
const issues = () => db.transaction('r',reviewTables(),()=>reviewMonth('2026-12'))

beforeEach(async()=>{
  await Promise.all([db.transactions.clear(),db.refundLinks.clear(),db.reviewDecisions.clear(),db.aiSuggestions.clear()])
  await db.transactions.bulkAdd([original,refund])
})

it('跨月部分退款按原分类冲减，现金流、统计、筛选和预算同源',async()=>{
  expect((await issues()).issues.map(i=>i.kind)).toEqual(['refund'])
  expect((await candidates(refund))[0].remaining).toBe(10000)
  await linkRefund(refund,original,10000)
  expect((await issues()).issues).toHaveLength(0)
  expect(computeRangeStats(await netRange('2026-11-01','2026-11-30')).totalExpense).toBe(100)
  expect(computeRangeStats(await netRange('2026-12-01','2026-12-31'))).toMatchObject({
    totalExpense:-30, totalIncome:0, netIncome:30, byCategory:{education:-30},
  })
  const filters = {dateStart:'2026-12-01',basis:'net' as const,category:'education',type:'expense' as const}
  expect(await summarizeTransactions(filters)).toEqual({count:1,expense:-3000,income:0})
  expect((await queryTransactions({...filters,limit:10}))[0].amount).toBe(-30)
  expect(await db.transactions.get(2)).toEqual(refund)
  await expect(deleteTransaction(1)).rejects.toThrow('解除退款')
  await expect(updateTransaction(2,{ amount:20 })).rejects.toThrow('解除退款')
  await unlinkRefund((await db.refundLinks.get(2))!)
  expect(await summarizeTransactions({dateStart:'2026-12-01',basis:'net'})).toMatchObject({expense:0,income:3000})
})

it('并发确认只成功一次，多次退款不超过原消费金额，旧备份清除残留关联', async()=>{
  const both=await Promise.allSettled([linkRefund(refund,original,10000),linkRefund(refund,original,10000)])
  expect(both.filter(r=>r.status==='fulfilled')).toHaveLength(1)
  const second={...refund,id:3,amount:70}
  const extra={...refund,id:4,amount:1}
  await db.transactions.bulkAdd([second,extra])
  await expect(linkRefund(second,original,10000)).rejects.toThrow('可退金额')
  await linkRefund(second,original,7000)
  await expect(linkRefund(extra,original,0)).rejects.toThrow('可退金额')
  const backup=(await db.backups.get(await createBackup()))!.payload
  await db.refundLinks.clear()
  await restoreBackupPayload(backup)
  expect(await db.refundLinks.count()).toBe(2)
  const old=JSON.parse(backup)
  old.tables.refundLinks[0].amountCents++
  await expect(restoreBackupPayload(JSON.stringify(old))).rejects.toThrow('无效退款')
  expect(await db.refundLinks.count()).toBe(2)
  delete old.tables.refundLinks
  await restoreBackupPayload(JSON.stringify(old))
  expect(await db.refundLinks.count()).toBe(0)
})

it('相同问题保留后不再出现，变更后拒绝旧决定，再核对才允许合并', async()=>{
  await db.transactions.bulkAdd([3,4].map(id=>({...original,id,date:'2026-12-09',amount:30})))
  const first=(await issues()).issues.find(i=>i.kind==='duplicate')!
  expect(first.rows.map(t=>t.id)).toEqual([3,4])
  await decide(first,'keep')
  expect((await issues()).issues.some(i=>i.kind==='duplicate')).toBe(false)
  await updateTransaction(4,{note:'另一家书店'})
  await expect(decide(first,'merge',3)).rejects.toThrow('变化')
  const next=(await issues()).issues.find(i=>i.kind==='duplicate')!
  expect((await decide(next,'merge',3))?.id).toBe(4)
  expect(await db.transactions.count()).toBe(3)
})

it('一万笔虚构流水可按月份检查、搜索、分页和完整汇总',async()=>{
  await db.transactions.clear()
  const rows=Array.from({length:10000},(_,i)=>({...original,id:i+1,amount:(i+1)/100,note:'模拟'+i,date:'2026-12-10'}))
  await db.transactions.bulkAdd(rows)
  expect((await issues()).issues).toHaveLength(0)
  const filters={dateStart:'2026-12-01',dateEnd:'2026-12-31',basis:'net' as const}
  expect(await summarizeTransactions(filters)).toEqual({count:10000,expense:50005000,income:0})
  expect((await queryTransactions({...filters,limit:50,offset:9950})).at(-1)?.id).toBe(1)
  expect((await queryTransactions({...filters,limit:50,search:'模拟9999'}))[0].amount).toBe(100)
},30000)
