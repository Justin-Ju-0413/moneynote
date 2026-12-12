import dayjs from 'dayjs'
import { db } from '@/db'
import { cents } from '@/utils/ledger'
import type { RefundLink, Transaction } from '@/db/types'
import { changedMessage, invalidateTargets, requireCurrent, writeTables } from './commands'


export function isRefund(tx: Transaction) {
  return tx.type === 'income' && (tx.category === 'refund' || /退款|退货|退回|refund/i.test(tx.note ?? ''))
}

// Project in memory only. A linked return is a negative expense on the refund date.
export async function netRows(rows: Transaction[]) {
  const incoming = rows.filter(tx => tx.type === 'income' && tx.id != null)
  if (!incoming.length) return rows
  const links = await db.refundLinks.bulkGet(incoming.map(tx => tx.id!))
  const matched = links.filter((l): l is RefundLink => !!l)
  if (!matched.length) return rows
  const originals = await db.transactions.bulkGet(matched.map(l => l.expenseId))
  const categories = new Map(matched.map((l, i) => [l.refundId, originals[i]?.category]))
  return rows.map(t => {
    const category = categories.get(t.id!)
    return category ? { ...t, type: 'expense' as const, category, amount: -t.amount } : t
  })
}

export async function netRange(start: string, end: string) {
  return netRows(await db.transactions.where('date').between(start,end,true,true).reverse().toArray())
}

export function candidates(refund: Transaction, search = '') {
  return db.transaction('r', db.transactions, db.refundLinks, async () => {
    const from = search ? '' : dayjs(refund.date).subtract(90,'day').format('YYYY-MM-DD')
    const expenses = await db.transactions.where('[type+date]').between(['expense',from],['expense',refund.date],true,true).reverse().toArray()
    const used = new Map<number, number>()
    for (const link of await db.refundLinks.toArray()) {
      if (link.refundId !== refund.id) used.set(link.expenseId, (used.get(link.expenseId) ?? 0) + link.amountCents)
    }
    const merchant = (refund.note ?? '').replace(/退款|退货|退回|refund|\s|-/gi,'').toLowerCase()
    return expenses.flatMap(tx => {
      const remaining = cents(tx.amount) - (used.get(tx.id!) ?? 0)
      const note = (tx.note || '').toLowerCase()
      if (remaining < cents(refund.amount) || (search && ![note,tx.date,String(tx.amount)].some(x => x.includes(search.toLowerCase())))) return []
      const score = (merchant && note.includes(merchant) ? 4 : 0) + (remaining === cents(refund.amount) ? 2 : 0)
      return [{ tx, remaining, score }]
    }).sort((a,b) => b.score-a.score || b.tx.date.localeCompare(a.tx.date))
  })
}

export function linkRefund(refund: Transaction, expense: Transaction, remaining: number) {
  return db.transaction('rw', writeTables(), async () => {
    const r = await requireCurrent(refund)
    const x = await requireCurrent(expense)
    if (!isRefund(r) || x.type !== 'expense' || x.date > r.date || await db.refundLinks.get(r.id!)) throw new Error(changedMessage)
    const linked = await db.refundLinks.where('expenseId').equals(x.id!).toArray()
    const available = cents(x.amount) - linked.reduce((n,l) => n+l.amountCents,0)
    if (cents(r.amount) > available || available !== remaining) throw new Error('可退金额已变化，请重新核对。')
    await db.refundLinks.add({ refundId: r.id!, expenseId: x.id!, amountCents: cents(r.amount), createdAt: Date.now() })
    await invalidateTargets([r.id!])
  })
}

export function unlinkRefund(link: RefundLink) {
  return db.transaction('rw', db.refundLinks, db.reviewDecisions, async () => {
    const current = await db.refundLinks.get(link.refundId)
    if (!current || current.expenseId !== link.expenseId || current.createdAt !== link.createdAt) throw new Error(changedMessage)
    await db.refundLinks.delete(link.refundId)
    await db.reviewDecisions.delete('refund:'+link.refundId)
  })
}
