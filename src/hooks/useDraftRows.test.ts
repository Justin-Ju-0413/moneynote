import 'fake-indexeddb/auto'
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { db } from '@/db'
import { startDraft } from '@/db/repos/imports'
import { useDraftRows } from './useDraftRows'

const base = { date: '', type: '', note: '', amount: '', reason: 'document', location: '第 1 页', original: '' }

it('rapid edits are serialized and leaving waits for the latest revision', async () => {
  const draft = await startDraft('file-1', '测试', { rows: [base] })
  const { result } = renderHook(() => useDraftRows(draft))
  await act(async () => {
    for (const ch of 'abc') result.current.update(old => old.map(row => ({ ...row, note: row.note + ch })))
    const revision = await result.current.savedRevision()
    expect(revision).toBeGreaterThan(draft.revision)
  })
  expect(result.current.status).toBe('已保存至本机')
  expect((await db.importDrafts.get(draft.id))?.rows[0].note).toBe('abc')
})

it('storage failure preserves local edits and retry commits the pending snapshot', async () => {
  const draft = await startDraft('file-2', '测试', { rows: [base] })
  const { result } = renderHook(() => useDraftRows(draft))
  const fail = vi.spyOn(db.importDrafts, 'update').mockRejectedValueOnce(new Error('quota'))
  try {
    act(() => result.current.update(rows => rows.map(row => ({ ...row, note: '待保存' }))))
    await waitFor(() => expect(result.current.status).toContain('保存失败'))
    expect(result.current.rows[0].note).toBe('待保存')
    expect((await db.importDrafts.get(draft.id))?.rows[0].note).toBe('')
  } finally { fail.mockRestore() }
  await act(async () => { expect(await result.current.savedRevision()).toBe(2) })
  expect((await db.importDrafts.get(draft.id))?.rows[0].note).toBe('待保存')
})
