import { useState, useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import { getTransactionsByDateRange } from '@/db/repos/transactions'
import { computeRangeStats, compareExpenses } from '@/db/repos/stats'
import dayjs from 'dayjs'
import type { PeriodType } from '@/utils/constants'
import { monthRange } from '@/utils/ledger'

export function useStats(initialMonth?: string) {
  const [period, setPeriod] = useState<PeriodType>('month')
  const [currentDate, setCurrentDate] = useState(() =>
    initialMonth && initialMonth !== dayjs().format('YYYY-MM') && /^\d{4}-(0[1-9]|1[0-2])$/.test(initialMonth)
      ? dayjs(initialMonth + '-01') : dayjs())

  const dateRange = useMemo((): [string, string] => {
    switch (period) {
      case 'day':
        return [currentDate.format('YYYY-MM-DD'), currentDate.format('YYYY-MM-DD')]
      case 'month':
        return [currentDate.startOf('month').format('YYYY-MM-DD'), currentDate.endOf('month').format('YYYY-MM-DD')]
      case 'year':
        return [currentDate.startOf('year').format('YYYY-MM-DD'), currentDate.endOf('year').format('YYYY-MM-DD')]
    }
  }, [period, currentDate])

  // 分类排行与月报共享上一期的日期范围。
  const previousDateRange = useMemo((): [string, string] => {
    switch (period) {
      case 'day': {
        const d = currentDate.subtract(1, 'day')
        return [d.format('YYYY-MM-DD'), d.format('YYYY-MM-DD')]
      }
      case 'month': {
        const m = currentDate.subtract(1, 'month')
        return [m.startOf('month').format('YYYY-MM-DD'), m.endOf('month').format('YYYY-MM-DD')]
      }
      case 'year': {
        const y = currentDate.subtract(1, 'year')
        return [y.startOf('year').format('YYYY-MM-DD'), y.endOf('year').format('YYYY-MM-DD')]
      }
    }
  }, [period, currentDate])

  // Read all compared periods in a single snapshot. On a month change, don't mix
  // the new date label with an older result while the indexed reads are pending.
  const key = period + dateRange.join('/')
  const result = useLiveQuery(() => db.transaction('r', db.transactions, async () => {
    const [current, previous, lastYear] = await Promise.all([
      getTransactionsByDateRange(...dateRange),
      getTransactionsByDateRange(...previousDateRange),
      period === 'month' ? getTransactionsByDateRange(...monthRange(currentDate.subtract(1, 'year').format('YYYY-MM-DD'))) : [],
    ])
    const stats = computeRangeStats(current)
    const previousStats = computeRangeStats(previous)
    const monthCompare = period === 'month'
      ? compareExpenses(stats.totalExpense, previousStats.totalExpense, computeRangeStats(lastYear).totalExpense,
        previous.length > 0, lastYear.length > 0)
      : null
    return { key, stats, previousStats, monthCompare }
  }), [key])

  const selected = result?.key === key ? result : undefined
  const navigateDate = (direction: number) => {
    setCurrentDate(prev => {
      switch (period) {
        case 'day': return prev.add(direction, 'day')
        case 'month': return prev.add(direction, 'month')
        case 'year': return prev.add(direction, 'year')
      }
    })
  }

  const periodLabel = useMemo(() => {
    switch (period) {
      case 'day': return currentDate.format('M月D日')
      case 'month': return currentDate.format('YYYY年M月')
      case 'year': return currentDate.format('YYYY年')
    }
  }, [period, currentDate])

  return {
    period,
    setPeriod,
    currentDate,
    dateRange,
    stats: selected?.stats ?? computeRangeStats([]),
    previousByCategory: selected?.previousStats.byCategory ?? {},
    previousStats: selected?.previousStats,
    monthCompare: selected?.monthCompare ?? null,
    navigateDate,
    periodLabel,
  }
}
