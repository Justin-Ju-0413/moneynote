import dayjs from 'dayjs'
import type { Transaction } from '@/db/types'

/** All user-entered values must be representable as whole cents. */
export function parseMoney(text: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/^\./, '0.'))
  if (!match) return null
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) && Math.round(cents / 100 * 100) === cents ? cents / 100 : null
}

export function cents(amount: number) {
  return Math.round(amount * 100)
}

export function yuan(value: number) {
  return '¥' + (value / 100).toFixed(2).replace(/\.00$/, '')
}

export function budgetStatus(limit: number, spent: number, today: string) {
  const total = cents(limit)
  const used = cents(spent)
  const remaining = total - used
  const date = dayjs(today)
  const days = date.daysInMonth() - date.date() + 1
  const tier = total <= 0 ? 'unset' : remaining < 0 ? 'over' : remaining === 0 ? 'full' :
    used * 5 >= total * 4 ? 'warning' : 'normal'
  const percent = total > 0 ? used / total * 100 : 0
  return { tier, remaining, days, percent, daily: Math.floor(Math.max(0, remaining) / days) }
}

export function historyUrl(start: string, end: string, type?: Transaction['type'], category?: string) {
  const params = new URLSearchParams({ start, end })
  if (type) params.set('type', type)
  if (category) params.set('category', category)
  return '/history?' + params.toString()
}

export function monthRange(date: string): [string, string] {
  const d = dayjs(date)
  return [d.startOf('month').format('YYYY-MM-DD'), d.endOf('month').format('YYYY-MM-DD')]
}
