import type { Transaction } from '@/db/types'
import { parseMoney } from './ledger'

export interface FilterOptions {
  search?: string
  category?: string
  getCategoryName: (id: string) => string
}

export function transactionMatcher({ search, category, getCategoryName }: FilterOptions) {
  const q = search?.trim().toLowerCase() ?? ''
  // Monetary queries match exact amounts. A search for 12 must not match 120.
  const money = q.replace(/^[¥￥]\s*/, '')
  const amount = parseMoney(money)
  return (t: Transaction) => {
    if (category && category !== t.category) return false
    if (amount !== null) return Math.abs(t.amount) === amount
    return !q || !!t.note?.toLowerCase().includes(q) || getCategoryName(t.category).toLowerCase().includes(q)
  }
}

export function filterTransactions(txs: Transaction[], opts: FilterOptions): Transaction[] {
  if (!opts.search && !opts.category) return txs
  return txs.filter(transactionMatcher(opts))
}
