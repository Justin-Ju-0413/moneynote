import { netRange } from '@/db/repos/refunds'
import { useLiveQuery } from 'dexie-react-hooks'
import dayjs from 'dayjs'
import { db } from '@/db'
import { getRecentTransactions, addTransaction,
  updateTransaction, deleteTransaction } from '@/db/repos/transactions'
import { computeRangeStats } from '@/db/repos/stats'
import { monthRange } from '@/utils/ledger'

export function useTransactions(today = dayjs().format('YYYY-MM-DD')) {
  // Read the summary and recent entries together so a save cannot update just one of them.
  const snapshot = useLiveQuery(() => db.transaction('r', db.transactions, db.refundLinks, async () => {
    const [recentTransactions, current] = await Promise.all([
      getRecentTransactions(10),
      netRange(...monthRange(today)),
    ])
    const totals = computeRangeStats(current)
    return {
      recentTransactions,
      todayExpense: totals.byDate[today] ?? 0,
      monthExpense: totals.totalExpense,
      monthIncome: totals.totalIncome,
    }
  }), [today])

  return {
    addTransaction, updateTransaction, deleteTransaction,
    ...(snapshot ?? { recentTransactions: [], todayExpense: 0, monthExpense: 0, monthIncome: 0 }),
  }
}
