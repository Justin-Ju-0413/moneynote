import { useState } from 'react'
import dayjs from 'dayjs'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import type { ImportBatch } from '@/db/types'
import { previewUndo, undoBatch, type UndoPreview } from '@/db/repos/imports'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { useCategories } from '@/hooks/useCategories'
import { useToast } from '@/components/ui/toast-context'

const money = (cents: number) => '¥' + (cents / 100).toFixed(2)
const pageSize = 25

function TransactionDetail({ id, owner }: { id: number; owner: string }) {
  const { getInfo } = useCategories()
  const tx = useLiveQuery(async () => (await db.transactions.get(id)) ?? null, [id])
  if (tx === undefined) return null
  if (tx?.importBatchId !== owner) return <p>原交易已不存在</p>
  return <div className="rounded-button bg-primary-50 p-3 text-sm">
    <p>{tx.date} · {getInfo(tx.category).name} · {tx.type === 'expense' ? '支出' : '收入'} ¥{tx.amount.toFixed(2)}</p>
    <p className="break-words">{tx.note}</p>
    {tx.updatedAt !== tx.createdAt && <p className="text-xs text-accent">入账后有修改</p>}
  </div>
}

function Receipt({ batch }: { batch: ImportBatch }) {
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const [opened, setOpened] = useState<number>()
  const rows = batch.receipt.filter(row => !filter || row.status === filter ||
    (filter === '异常' && row.status !== '新增') || (filter === '已撤销' && row.undone))
  const start = page * pageSize
  return <details className="space-y-2">
    <summary className="cursor-pointer py-2 font-medium">逐行回执（用户跳过 {batch.userSkipped} 笔）</summary>
    <select className="w-full rounded-button border border-primary-200 bg-bg p-2" aria-label="筛选回执" value={filter}
      onChange={e => { setFilter(e.target.value); setPage(0); setOpened(undefined) }}>
      <option value="">全部处理结果</option>
      {['异常','新增','重复跳过','规则过滤','用户跳过','已撤销'].map(v => <option key={v}>{v}</option>)}
    </select>
    {rows.slice(start, start + pageSize).map((row, i) => <div key={start + i} className="border-b border-primary-200 py-1">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <p>{row.location} · {row.undone ? '已撤销' : row.status}</p>
        {row.transactionId && !row.undone && <Button size="sm" variant="ghost"
          onClick={() => setOpened(opened === row.transactionId ? undefined : row.transactionId)}>查看交易 #{row.transactionId}</Button>}
      </div>
      {row.transactionId && opened === row.transactionId && !row.undone && <TransactionDetail id={row.transactionId} owner={batch.id} />}
    </div>)}
    {!rows.length && <p className="text-text-muted">没有符合条件的记录</p>}
    {rows.length > pageSize && <div className="flex items-center justify-between">
      <Button size="sm" variant="ghost" disabled={!page} onClick={() => setPage(page - 1)}>上一页</Button>
      {page + 1} / {Math.ceil(rows.length / pageSize)}
      <Button size="sm" variant="ghost" disabled={start + pageSize >= rows.length} onClick={() => setPage(page + 1)}>下一页</Button>
    </div>}
  </details>
}

export function ImportResultDialog({ result, onClose, history = false }: {
  result: ImportBatch; onClose: () => void; history?: boolean
}) {
  const { getInfo } = useCategories()
  const { showToast } = useToast()
  const [preview, setPreview] = useState<UndoPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const counts = new Map<string, number>()
  for (const row of result.receipt) {
    if (row.category) counts.set(row.category, (counts.get(row.category) ?? 0) + 1)
  }

  async function undo(confirm: boolean) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      if (confirm && preview) {
        await undoBatch(preview)
        showToast(`已撤销 ${preview.removable.length} 笔，保留 ${preview.changed} 笔修改`, 'success')
        onClose()
      } else setPreview(await previewUndo(result.id))
    } catch (error) {
      setPreview(null)
      setMessage(error instanceof Error ? error.message : '请稍后重试')
    } finally { setBusy(false) }
  }

  return <Dialog open onClose={() => { if (!busy) onClose() }} title={preview ? '撤销预览' : history ? '导入回执' : '导入结果'}>
    <div className="space-y-4 text-sm">
      <div>
        <p className="break-all font-medium text-heading">{result.sourceName} · 共 {result.receipt.length} 笔</p>
        <p className="mt-1 text-xs text-text-muted">{dayjs(result.createdAt).format('YYYY-MM-DD HH:mm:ss')}</p>
      </div>
      {preview ? <>
        <div className="space-y-2 rounded-card border border-warning/60 p-4">
          <p className="text-base font-semibold">可撤销 {preview.removable.length} 笔</p>
          <p>保留已修改 {preview.changed} 笔 · 已删除 {preview.missing} 笔</p>
          <p>收入减少 {money(preview.incomeCents)} · 支出减少 {money(preview.expenseCents)}</p>
        </div>
        <p>仅删除本批新增、未改动且没有关联退款的交易。确认后无法直接恢复，导入回执会保留。</p>
        <div className="flex gap-2">
          <Button className="flex-1" variant="secondary" disabled={busy} onClick={() => setPreview(null)}>返回回执</Button>
          <Button className="flex-1" variant="danger" disabled={busy || !preview.removable.length} onClick={() => undo(true)}>确认撤销</Button>
        </div>
      </> : <>
        <div className="grid grid-cols-2 gap-2">
          {[['新增', result.imported], ['跳过重复', result.skipped], ['规则过滤', result.filtered], ['用户跳过', result.userSkipped],
            ['导入收入', money(result.incomeCents)], ['导入支出', money(result.expenseCents)]].map(([label, value]) =>
            <div key={label} className="min-w-0 rounded-button bg-primary-50/70 p-3">
              <p className="text-xs text-text-muted">{label}</p>
              <p className="break-all font-heading text-lg text-heading">{value}{typeof value === 'number' && ' 笔'}</p>
            </div>)}
        </div>
        {!!counts.size && <p className="text-xs text-text-secondary">{[...counts].sort((a, b) => b[1] - a[1])
          .map(([id, count]) => getInfo(id).name + ' ' + count + ' 笔').join(' · ')}</p>}
        {result.undo && <p className="rounded-button bg-primary-50 p-3">已撤销 {result.undo.removed} 笔 · 保留已修改 {result.undo.changed} 笔 · 已删除 {result.undo.missing} 笔<br />
          {dayjs(result.undo.at).format('YYYY-MM-DD HH:mm')}</p>}
        <Receipt batch={result} />
        {message && <p role="alert" className="text-danger">{message}</p>}
        <div className="flex gap-2">
          {!result.undo && result.imported > 0 && <Button variant="danger" className="flex-1" disabled={busy} onClick={() => undo(false)}>撤销这批导入</Button>}
          <Button className="flex-1" disabled={busy} onClick={onClose}>关闭</Button>
        </div>
      </>}
    </div>
  </Dialog>
}
