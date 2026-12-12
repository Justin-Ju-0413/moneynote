import { useRef, useState } from 'react'
import type { SavedDraft } from '@/db/types'
import { saveDraft, staleDraft } from '@/db/repos/imports'
import type { ReviewRow } from '@/utils/importReview'

// At most one write in flight. New keystrokes replace the queued snapshot, never an older revision.
export function useDraftRows(draft: SavedDraft) {
  const [rows, setRows] = useState(draft.rows)
  const [status, setStatus] = useState('已保存至本机')
  const revision = useRef(draft.revision)
  const latest = useRef(draft.rows)
  const pending = useRef<ReviewRow[] | null>(null)
  const writing = useRef<Promise<boolean> | null>(null)

  async function drain() {
    setStatus('保存中…')
    try {
      while (pending.current) {
        const snapshot = pending.current
        pending.current = null
        revision.current = await saveDraft(draft.id, revision.current, snapshot)
      }
      setStatus('已保存至本机')
      return true
    } catch (err) {
      pending.current = latest.current
      setStatus(err instanceof Error && err.message === staleDraft ? staleDraft : '保存失败，修改仍在本页。请检查本机剩余空间并重试。')
      return false
    } finally {
      writing.current = null
    }
  }

  function flush() {
    if (pending.current && !writing.current) writing.current = drain()
    return writing.current ?? Promise.resolve(true)
  }

  function update(change: (old: ReviewRow[]) => ReviewRow[]) {
    const next = change(latest.current)
    latest.current = next
    pending.current = next
    setRows(next)
    void flush()
  }

  async function savedRevision() {
    return await flush() ? revision.current : null
  }

  return { rows, update, status, savedRevision }
}
