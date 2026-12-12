import { addTransaction } from './transactions'
import { db } from '@/db'
import type { Transaction } from '@/db/types'
import { parseMoney } from '@/utils/ledger'

export interface QuickEntry {
  amount: string
  category: string
  type: Transaction['type']
  date: string
  note: string
}

export function entryFromTransaction(tx: Transaction, today: string): QuickEntry {
  return { type: tx.type, amount: String(tx.amount), note: tx.note ?? '', category: tx.category, date: today }
}

export function saveQuickEntry(entry: QuickEntry) {
  const amount = parseMoney(entry.amount)
  if (!amount) throw new Error('金额必须大于零，最多保留两位小数')
  return addTransaction({ amount, type: entry.type, category: entry.category, note: entry.note.trim(), date: entry.date })
}

export function saveMonthlyBudget(category: string, text: string) {
  const amount = parseMoney(text)
  if (amount === null) throw new Error('请输入非负金额，最多保留两位小数')
  return db.transaction('rw', db.budgets, db.categories, async () => {
    if (category !== 'total' && (await db.categories.get(category))?.type !== 'expense') {
      throw new Error('请选择有效的支出分类')
    }
    const existing = await db.budgets.where('[category+period]').equals([category, 'monthly']).first()
    const now = Date.now()
    if (existing) await db.budgets.update(existing.id!, { amount, updatedAt: now })
    else if (amount > 0) await db.budgets.add({ category, period: 'monthly', amount, createdAt: now, updatedAt: now })
  })
}
