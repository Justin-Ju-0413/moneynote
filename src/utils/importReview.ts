import dayjs from 'dayjs'
import { db } from '@/db'
import type { ImportTransaction } from './billClassifier'
import type { RowIssue } from './import'

export interface ReviewRow extends RowIssue {
  rowId?: string
  sourceKey?: string
  category?: string
  rememberCategory?: boolean
  time?: string
  transaction?: ImportTransaction
  decision?: 'keep' | 'skip'
}
export interface DocumentPage {
  number: number
  image: string
}
export interface ImportDraft {
  rows: ReviewRow[]
  pages?: DocumentPage[]
}
export interface ReviewLine {
  row: ReviewRow
  status: '新增' | '重复跳过' | '规则过滤' | '用户跳过' | '待核对'
  transaction?: ImportTransaction
  comparison?: ImportTransaction
}

export function fallbackCategory(type: string) {
  return type === 'income' ? 'income_other' : 'other'
}

export function asTransaction(row: ReviewRow): ImportTransaction | undefined {
  const amount = Number(row.amount)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || dayjs(row.date).format('YYYY-MM-DD') !== row.date
    || !Number.isSafeInteger(Math.round(amount * 100)) || amount <= 0 || Math.round(amount * 100) / 100 !== amount
    || !['income', 'expense'].includes(row.type)) return
  return { sourceKey: row.sourceKey, amount, date: row.date, type: row.type as 'expense' | 'income',
    time: row.time ?? row.transaction?.time, note: row.note,
    category: row.category || row.transaction?.category || fallbackCategory(row.type) }
}
export function dateKey(rows: ReviewRow[]) {
  return [...new Set(rows.map(row => row.date).filter(Boolean))].sort().join('|')
}
export async function existingForRows(rows: ReviewRow[] | string) {
  const key = typeof rows === 'string' ? rows : dateKey(rows)
  const dates = key ? key.split('|') : []
  return db.transactions.where('date').anyOf(dates).toArray()
}
export function reviewLines(rows: ReviewRow[], existing: ImportTransaction[]): ReviewLine[] {
  const byAmount = new Map<string, ImportTransaction[]>()
  const key = (t: ImportTransaction) => JSON.stringify([t.date, t.amount, t.type])
  function remember(t: ImportTransaction) {
    const k = key(t)
    const bucket = byAmount.get(k)
    if (bucket) bucket.push(t)
    else byAmount.set(k, [t])
  }
  existing.forEach(remember)
  return rows.map(row => {
    if (row.filtered) return { row, status: '规则过滤' }
    if (row.decision === 'skip') return { row, status: '用户跳过' }
    const transaction = asTransaction(row)
    if (!transaction) return { row, status: '待核对' }
    const matches = byAmount.get(key(transaction)) || []
    const exact = row.sourceKey && matches.find(other => other.sourceKey === row.sourceKey &&
      (other.time ?? '') === (transaction.time ?? '') && (other.note ?? '') === (transaction.note ?? ''))
    if (exact) return { row, status: '重复跳过', comparison: exact }
    if ((matches.length || row.reason) && row.decision !== 'keep') {
      return { row, status: '待核对', comparison: matches[0] }
    }
    remember(transaction)
    return { row, status: '新增', transaction }
  })
}
