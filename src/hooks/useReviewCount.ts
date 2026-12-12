import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { db } from '@/db'
import { reviewMonth, reviewTables } from '@/db/repos/review'

export function useReviewCount(month: string) {
  const [revision, setRevision] = useState(0)
  const result = useLiveQuery(() => db.transaction('r',reviewTables(),async () =>
    ({ month, revision, ...await reviewMonth(month) })),[month,revision])
  const ready = result?.month === month && result.revision === revision
  const items = ready ? result.issues : []
  const files = ready ? result.drafts : []
  const duplicates = items.filter(i => i.kind === 'duplicate').length
  const refunds = items.filter(i => i.kind === 'refund').length
  return { items, files, ready, refresh: () => setRevision(n => n+1), drafts: files.length, duplicates, refunds,
    suggestions: items.length - duplicates - refunds, total: files.length + items.length }
}
