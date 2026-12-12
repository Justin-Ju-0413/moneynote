import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'

export function useReviewCount(month: string) {
  const result = useLiveQuery(async () => {
    const [drafts, duplicates, suggestions] = await Promise.all([
      db.importDrafts.count(), db.dedupRecords.where('status').equals('PENDING').count(),
      db.aiSuggestions.where('status').equals('pending').and(s => s.type !== 'summary').count(),
    ])
    return { drafts, duplicates, suggestions, total: drafts + duplicates + suggestions }
  }, [month])
  return result ?? { drafts: 0, duplicates: 0, suggestions: 0, total: 0 }
}
