import Dexie from 'dexie'
import dayjs from 'dayjs'
import {db} from '@/db'
import type { MonthClosure } from '@/db/types'
import { contentKey } from '@/utils/hash'
import { cents, monthRange, yuan } from '@/utils/ledger'
import { monthlyReport } from '@/utils/monthReport'
import { entryFields } from './commands'
import { reviewMonth, reviewTables } from './review'
import { getTransactionsByDateRange } from './transactions'
import { netRange, netRows } from './refunds'
import { computeRangeStats } from './stats'

function tables() {
  return [...reviewTables(), db.budgets, db.monthClosures]
}

// Capture the source rows and their accounting interpretation in one IndexedDB snapshot.
// Sign the original fields, but store no raw descriptions in reports.
async function prepare(month:string,today:string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('月份无效')
  const start = month + '-01'
  const last = dayjs(start).subtract(1,'month').format('YYYY-MM-DD')
  const [raw, prior, queue, limits, cats, versions] = await Promise.all([
    getTransactionsByDateRange(...monthRange(start)), netRange(...monthRange(last)), reviewMonth(month),
    db.budgets.toArray(), db.categories.toArray(), db.monthClosures.where('month').equals(month).reverse().toArray(),
  ])
  const latest = versions[0] as MonthClosure | undefined
  const projected = await netRows(raw)
  const stats = computeRangeStats(projected)
  const categories = Object.fromEntries(cats.map(c => [c.id,c.name]))
  const budgets = latest && !today.startsWith(month) ? latest.budgets :
    Object.fromEntries(limits.map(b => [b.category,cents(b.amount)]))
  // Compare effective limits in cents. An unset limit and a disabled limit are equivalent.
  const budgetChanges = latest && today.startsWith(month)
    ? [...new Set([...Object.keys(latest.budgets), ...Object.keys(budgets)])].flatMap(category => {
        const before = latest.budgets[category] ?? 0
        const after = budgets[category] ?? 0
        return before === after ? [] : [{ category, before, after }]
      })
    : []
  const incoming = await db.refundLinks.bulkGet(raw.map(t=>t.id!))
  const entries = await Dexie.waitFor(Promise.all(projected.map(async(t,i)=>({
    id:t.id!,date:t.date,amount:cents(t.amount),type:t.type,category:t.category,
    signature:await contentKey([entryFields(raw[i]),incoming[i]?.expenseId,t.category,t.type,t.amount]),
  }))))
  const signature = await Dexie.waitFor(contentKey(entries.map(t=>[t.id,t.signature])))
  const pending = queue.issues.length + queue.drafts.length
  const totals = { expense:cents(stats.totalExpense), income:cents(stats.totalIncome), count:raw.length, pending,
    refund:entries.reduce((sum,e)=>sum+Math.max(0,-e.amount),0) }
  const report = monthlyReport({month,today,stats,previous:computeRangeStats(prior),budget:(budgets.total ?? 0)/100,
    categoryName:id=>categories[id] ?? id})
  const text = [report.text,'已冲减退款 '+yuan(totals.refund),'待核对 '+pending+' 项',
    ...Object.entries(budgets).filter(([,v])=>v>0).map(([key,v])=>{
      const spent=key==='total' ? totals.expense : cents(stats.byCategory[key] ?? 0)
      return (key==='total'?'总':categories[key] ?? key)+'预算 '+yuan(v)+' · 已用 '+yuan(spent)+' · 剩余 '+yuan(v-spent)
    }),
  ].join('\n')
  const draft: MonthClosure = {month,version:(latest?.version ?? 0)+1,createdAt:0,signature,text,totals,categories,budgets,entries}
  const basis = await Dexie.waitFor(contentKey([draft.signature,draft.version,draft.text,draft.categories,draft.budgets]))
  const before = new Map(latest?.entries.map(entry=>[entry.id,entry]))
  const changes = latest ? entries.flatMap(entry=>{
    const prior = before.get(entry.id)
    before.delete(entry.id)
    if (prior?.signature === entry.signature) return []
    return [{entry,prior,kind:prior?'修改':'补录'}]
  }) : []
  for (const prior of before.values()) changes.push({entry:prior,prior,kind:'移除'})
  return { draft, basis, latest, versions, changes, budgetChanges, notes:new Map(raw.map(t=>[t.id,t.note])),
    dirty: !!latest && (latest.signature !== signature || budgetChanges.length > 0) }
}

export function previewClosure(month:string,today:string) {
  return db.transaction('r',tables(),()=>prepare(month,today))
}

export function closeMonth(month:string,today:string,expectedBasis:string) {
  return db.transaction('rw',tables(),async()=>{
    const {draft,basis,latest,dirty}=await prepare(month,today)
    if (basis!==expectedBasis) throw new Error('账本或历史版本已变化，请重新预览。')
    if (draft.totals.pending) throw new Error('请先处理本月待核对事项。')
    if (latest && !dirty) throw new Error('本月已完成月结。')
    const snapshot = {...draft,createdAt:Date.now()}
    await db.monthClosures.add(snapshot)
    return snapshot
  })
}
