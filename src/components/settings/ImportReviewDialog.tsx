import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { asTransaction, existingForRows, reviewLines } from '@/utils/importReview'
import type { ImportDraft, ReviewLine, ReviewRow } from '@/utils/importReview'

const reasons: Record<string, string> = { unknown_direction: '收支方向不明确', invalid_date: '日期无效',
  invalid_amount: '金额无效', document: '请对照原页确认', empty: '此页未识别到交易，可补录或跳过' }

export function ImportReviewDialog({ draft, onFinish }: {
  draft: ImportDraft; onFinish: (lines: ReviewLine[] | null) => void
}) {
  const [rows, setRows] = useState(draft.rows)
  const [showAll, setShowAll] = useState(false)
  const existing = useLiveQuery(() => existingForRows(rows), [rows])
  const lines = useMemo(() => reviewLines(rows, existing || []), [rows, existing])
  const ready = lines.filter(line => line.transaction)
  const total = (type: string) => (ready.reduce((sum, line) => sum + (line.transaction!.type === type
    ? Math.round(line.transaction!.amount * 100) : 0), 0) / 100).toFixed(2)
  const pending = lines.filter(line => line.status === '待核对').length
  function edit(index: number, patch: Partial<ReviewRow>) {
    setRows(old => old.map((row, i) => i === index ? { ...row, decision: undefined, ...patch } : row))
  }
  return <Dialog open onClose={() => onFinish(null)} title="核对账单">
    <div className="space-y-4 text-sm">
      <p>预计新增 {ready.length} 笔 · 收入 ¥{total('income')} · 支出 ¥{total('expense')}</p>
      <p>待核对 {pending} 笔 · 重复 {lines.filter(l => l.status === '重复跳过').length} 笔 ·
        过滤 {lines.filter(l => l.status === '规则过滤').length} 笔</p>
      <label><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} /> 显示全部流水</label>
      {lines.map(({ row, status, comparison }, i) => (showAll || status === '待核对') && <section key={i} className="space-y-2 border-b border-primary-200 py-2">
        <p>{row.location} · {status} {reasons[row.reason] || row.reason}</p><p className="break-words text-text-muted">{row.original}</p>
        {comparison && <p>相似记录：{comparison.date} · {comparison.note} · ¥{comparison.amount}</p>}
        {!row.filtered && <div className="flex flex-wrap gap-2">
          <input aria-label="交易日期" type="date" value={row.date} onChange={e => edit(i, { date: e.target.value })} />
          <input className="w-24" aria-label="交易金额" type="number" step=".01" value={row.amount} onChange={e => edit(i, { amount: e.target.value })} />
          <select aria-label="收支方向" value={row.type} onChange={e => edit(i, { type: e.target.value })}><option value="">选择方向</option><option value="expense">支出</option><option value="income">收入</option></select>
          <input aria-label="交易说明" value={row.note} onChange={e => edit(i, { note: e.target.value })} />
          <Button disabled={!asTransaction(row) || status === '重复跳过'} onClick={() => edit(i, { decision: 'keep' })}>保留为新交易</Button>
          <Button variant="secondary" onClick={() => edit(i, { decision: 'skip' })}>跳过此行</Button>
        </div>}
      </section>)}
      <div className="flex gap-2"><Button variant="secondary" onClick={() => onFinish(null)}>取消</Button>
      <Button disabled={!existing || !!pending} onClick={() => onFinish(lines)}>确认入账</Button></div>
    </div>
  </Dialog>
}

