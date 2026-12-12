import { useState } from 'react'
import dayjs from 'dayjs'
import { useLiveQuery } from 'dexie-react-hooks'
import { FileClock, FilePenLine } from 'lucide-react'
import { db } from '@/db'
import type { SavedDraft } from '@/db/types'
import { discardDraft, listBatches } from '@/db/repos/imports'
import { existingForRows, reviewLines } from '@/utils/importReview'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/toast-context'
import { ImportResultDialog } from './ImportResultDialog'

const size = 5

export function DraftItem({ draft, busy, resume, discard }: {
  draft: SavedDraft; busy: boolean; resume: () => void; discard: () => void
}) {
  const pending = useLiveQuery(async () => {
    const existing = await existingForRows(draft.rows)
    return reviewLines(draft.rows, existing).filter(l => l.status === '待核对').length
  }, [draft.id, draft.revision])
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t border-primary-200 py-3">
    <div className="min-w-0">
      <p className="break-all text-sm font-medium text-heading">{draft.sourceName}</p>
      <p className="mt-1 text-xs text-text-muted">{dayjs(draft.updatedAt).format('MM-DD HH:mm')} · {draft.rows.length} 笔 · {
        pending === undefined ? '检查中' : pending ? pending + ' 笔待核对' : '等待确认'}</p>
    </div>
    <div className="flex gap-1">
      <Button size="sm" variant="ghost" disabled={busy} onClick={discard}>丢弃草稿</Button>
      <Button size="sm" disabled={busy} onClick={resume}>继续核对</Button>
    </div>
  </div>
}

function Pager({ page, count, change }: { page: number; count: number; change: (page: number) => void }) {
  if (count <= size) return null
  return <div className="flex items-center justify-between text-xs text-text-muted">
    <Button size="sm" variant="ghost" disabled={!page} onClick={() => change(page - 1)}>上一页</Button>
    {page + 1} / {Math.ceil(count / size)}
    <Button size="sm" variant="ghost" disabled={(page + 1) * size >= count} onClick={() => change(page + 1)}>下一页</Button>
  </div>
}

export function ImportManager({ busy, onResume, historyOnly }: { busy: boolean; historyOnly?: boolean; onResume: (draft: SavedDraft) => void }) {
  const { showToast } = useToast()
  const [target, setTarget] = useState<SavedDraft | null>(null)
  const [opened, setOpened] = useState('')
  const [draftPage, setDraftPage] = useState(0)
  const [historyPage, setHistoryPage] = useState(0)
  const draftCount = useLiveQuery(() => db.importDrafts.count(), []) ?? 0
  const count = useLiveQuery(() => db.importBatches.count(), []) ?? 0
  const current = Math.min(draftPage, Math.max(0, Math.ceil(draftCount / size) - 1))
  const history = Math.min(historyPage, Math.max(0, Math.ceil(count / size) - 1))
  const drafts = useLiveQuery(() => db.importDrafts.orderBy('updatedAt').reverse().offset(current * size).limit(size).toArray(), [current])
  const batches = useLiveQuery(() => listBatches(history * size, size), [history])
  const selected = useLiveQuery(() => opened ? db.importBatches.get(opened) : undefined, [opened])

  async function discard() {
    if (!target) return
    try {
      await discardDraft(target)
      showToast('草稿已丢弃，账本未改动', 'success')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法丢弃草稿', 'error')
    } finally { setTarget(null) }
  }

  if (historyOnly && !count) return <p className="text-text-muted py-6">暂无导入记录</p>
  if (!draftCount && !count) return null
  return <Card>
    {!historyOnly && draftCount > 0 && <div className="mb-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-heading"><FilePenLine size={16} />导入草稿 · {draftCount}</h3>
      <p className="mb-3 mt-1 text-xs text-text-muted">仅保存在本机，不随备份导出。核对完成并确认后才入账。</p>
      {drafts?.map(draft => <DraftItem key={draft.id} draft={draft} busy={busy}
        resume={() => onResume(draft)} discard={() => setTarget(draft)} />)}
      <Pager page={current} count={draftCount} change={setDraftPage} />
    </div>}
    {count > 0 && <>
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-heading"><FileClock size={16} />导入历史 · {count}</h3>
      {batches?.map(batch => <div key={batch.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-primary-200 py-3">
        <div className="min-w-0">
          <p className="break-all text-sm font-medium text-heading">{batch.sourceName} · {batch.undo ? '已撤销 ' + batch.undo.removed + ' 笔' : '新增 ' + batch.imported + ' 笔'}</p>
          <p className="mt-1 text-xs text-text-muted">{dayjs(batch.createdAt).format('YYYY-MM-DD HH:mm')} · 共 {batch.receipt.length} 笔</p>
        </div>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => setOpened(batch.id)}>查看回执</Button>
      </div>)}
      <Pager page={history} count={count} change={setHistoryPage} />
    </>}
    {opened && selected?.id === opened && <ImportResultDialog key={opened} result={selected} history onClose={() => setOpened('')} />}
    <ConfirmDialog open={!!target} title="丢弃导入草稿" message={`将删除「${target?.sourceName}」的核对进度。已入账的记录不受影响。`}
      confirmText="确认丢弃" danger onConfirm={discard} onCancel={() => setTarget(null)} />
  </Card>
}
