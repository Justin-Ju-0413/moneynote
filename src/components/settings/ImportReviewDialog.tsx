import { useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { useCategories } from '@/hooks/useCategories'
import { useDraftRows } from '@/hooks/useDraftRows'
import type { ReviewDecision } from '@/hooks/useBillImport'
import { asTransaction, dateKey, existingForRows, fallbackCategory, reviewLines } from '@/utils/importReview'
import type { ReviewLine, ReviewRow } from '@/utils/importReview'
import type { ReviewSession } from '@/db/repos/imports'
import type { LLMConfig } from '@/llm/types'
import { ReviewPages } from './ReviewPages'

const reasons: Record<string, string> = { unknown_direction: '收支方向不明确', invalid_date: '日期无效',
  invalid_amount: '金额无效', document: '请对照原页确认', empty: '此页未识别到交易，可补录或跳过',
  category: '请选择对应分类', similar: '相似交易', invalid: '请检查日期、收支方向和金额（最多两位小数）' }
const pageSize = 20
const inputStyle = 'rounded-button border border-primary-200 bg-bg px-2 py-2 text-sm min-w-0 w-full'

export function ImportReviewDialog({ draft, config, onFinish }: {
  draft: ReviewSession; config?: LLMConfig; onFinish: (decision: ReviewDecision) => void
}) {
  const { rows, update, status, savedRevision } = useDraftRows(draft)
  const { byId, expenseCategories, incomeCategories } = useCategories()
  const [showAll, setShowAll] = useState(false)
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const lastFocused = useRef<string | undefined>(undefined)
  const rowCards = useRef(new Map<string, HTMLElement>())
  const dates = dateKey(rows)
  const existing = useLiveQuery(async () => ({ dates, rows: await existingForRows(dates) }), [dates])
  const lines = useMemo(() => reviewLines(rows, existing?.rows ?? []), [rows, existing])
  function reason(line: ReviewLine) {
    if (byId.size && line.transaction && byId.get(line.transaction.category)?.type !== line.transaction.type) return 'category'
    return line.status === '待核对' ? line.row.reason || (line.comparison ? 'similar' : 'invalid') : ''
  }
  const pending = lines.filter(line => reason(line))
  const ready = lines.filter(line => line.transaction && !reason(line))
  const total = (type: string) => (ready.reduce((sum, line) => sum + (line.transaction!.type === type
    ? Math.round(line.transaction!.amount * 100) : 0), 0) / 100).toFixed(2)
  const options = [...new Set(pending.map(reason))]
  const activeFilter = options.includes(filter) ? filter : ''
  const visible = showAll ? lines : pending.filter(line => !activeFilter || reason(line) === activeFilter)
  const last = Math.max(0, Math.ceil(visible.length / pageSize) - 1)
  const current = Math.min(page, last)
  const savingFailed = status !== '已保存至本机' && status !== '保存中…'

  function edit(row: ReviewRow, patch: Partial<ReviewRow>) {
    const resetRule = patch.note !== undefined || patch.category !== undefined || patch.type !== undefined
    update(old => old.map(item => item.rowId === row.rowId
      ? { ...item, decision: undefined, ...(resetRule ? { rememberCategory: false } : {}), ...patch } : item))
  }

  async function finish(commit: boolean) {
    if (busy) return
    setBusy(true)
    const revision = await savedRevision()
    if (revision !== null) onFinish(commit ? { revision, lines } : null)
    else {
      setLeaving(!commit)
      setBusy(false)
    }
  }

  function jumpTo(index: number) {
    const id = visible[index]?.row.rowId
    if (!id) return
    setPage(Math.floor(index / pageSize))
    requestAnimationFrame(() => {
      const target = rowCards.current.get(id)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'center' })
    })
  }

  function nextPending() {
    const focused = visible.findIndex(line => line.row.rowId === lastFocused.current)
    jumpTo(focused < 0 ? current * pageSize : (focused + 1) % visible.length)
  }

  return <Dialog open onClose={() => void finish(false)} title="核对账单">
    <div className="space-y-4 text-sm">
      <div className="space-y-1 rounded-card border border-primary-200 p-3">
        <p className="font-heading text-heading">预计新增 {ready.length} 笔 · 收入 ¥{total('income')} · 支出 ¥{total('expense')}</p>
        <p>待核对 {pending.length} 笔 · 重复 {lines.filter(l => l.status === '重复跳过').length} 笔 · 过滤 {lines.filter(l => l.status === '规则过滤').length} 笔</p>
        <div className="mt-2 h-1.5 rounded-full bg-primary-100"><div className="h-full rounded-full bg-primary-500"
          style={{ width: (1 - pending.length / Math.max(1, rows.length)) * 100 + '%' }} /></div>
      </div>
      <ReviewPages draft={draft} config={config} busy={busy} setBusy={setBusy} update={update} />
      <div className="flex flex-wrap items-center gap-2">
        <label className="mr-auto"><input type="checkbox" checked={showAll}
          onChange={e => { setShowAll(e.target.checked); setPage(0) }} /> 显示全部流水</label>
        {!showAll && pending.length > 0 && <>
          <select aria-label="筛选异常" value={activeFilter} className="max-w-full rounded-button bg-primary-50 px-2 py-2 text-xs"
            onChange={e => { setFilter(e.target.value); setPage(0) }}>
            <option value="">所有异常</option>
            {options.map(key => <option key={key} value={key}>{key === 'empty' ? '空白页' : reasons[key] || key}</option>)}
          </select>
        </>}
      </div>
      {!showAll && !pending.length && <p className="py-2 text-text-muted">没有待核对的流水。确认后将按以上汇总入账。</p>}
      {visible.slice(current * pageSize, (current + 1) * pageSize).map(line => {
        const { row, comparison } = line
        const issue = reason(line)
        const label = issue ? '待核对' : line.status
        return <section key={row.rowId} tabIndex={-1}
          ref={node => {
            if (!row.rowId) return
            if (node) rowCards.current.set(row.rowId, node)
            else rowCards.current.delete(row.rowId)
          }}
          onFocus={() => { lastFocused.current = row.rowId }}
          className="space-y-2 rounded-card border border-primary-200 p-3 focus:outline-primary-400">
          <p className="font-medium">{row.location} · {label} {reasons[issue] || issue || (row.filtered ? row.reason : '')}</p>
          {row.original && <p className="break-words text-xs text-text-muted">{row.original}</p>}
          {comparison && <p className="break-words text-xs text-accent">相似记录：{comparison.date} · {comparison.note} · ¥{comparison.amount}</p>}
          {!row.filtered && <fieldset disabled={busy} className="grid min-w-0 grid-cols-2 gap-2">
            <input aria-label="交易日期" className={inputStyle} type="date" value={row.date} onChange={e => edit(row, { date: e.target.value })} />
            <input aria-label="交易金额" className={inputStyle} type="number" placeholder="金额" step=".01" value={row.amount} onChange={e => edit(row, { amount: e.target.value })} />
            <select aria-label="收支方向" className={inputStyle} value={row.type}
              onChange={e => edit(row, { type: e.target.value, category: fallbackCategory(e.target.value) })}>
              <option value="">选择方向</option><option value="expense">支出</option><option value="income">收入</option>
            </select>
            <select aria-label="交易分类" className={inputStyle} disabled={!row.type}
              value={byId.get(row.category || '')?.type === row.type ? row.category : ''}
              onChange={e => edit(row, { category: e.target.value })}>
              <option disabled value="">选择分类</option>
              {(row.type === 'income' ? incomeCategories : expenseCategories).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input aria-label="交易说明" placeholder="交易说明" className={inputStyle + ' col-span-2'} value={row.note} onChange={e => edit(row, { note: e.target.value })} />
            {row.note.trim() && row.type && row.category && line.status !== '重复跳过' && row.decision !== 'skip' &&
              <label className="col-span-2 flex items-center gap-2 py-1 text-xs text-text-secondary">
                <input type="checkbox" checked={row.rememberCategory === true}
                  onChange={e => edit(row, { rememberCategory: e.target.checked, decision: row.decision })} />
                入账时在本机记住此备注的分类
              </label>}
            <Button size="sm" disabled={!asTransaction(row) || line.status === '重复跳过'} onClick={() => edit(row, { decision: 'keep' })}>保留为新交易</Button>
            <Button size="sm" variant="secondary" onClick={() => edit(row, { decision: row.decision === 'skip' ? undefined : 'skip' })}>
              {row.decision === 'skip' ? '恢复此行' : '跳过此行'}</Button>
          </fieldset>}
        </section>
      })}
      <div className="sticky bottom-0 space-y-2 border-t border-primary-200 bg-bg pt-2">
        {last > 0 && <div className="flex items-center justify-between">
          <Button variant="ghost" size="sm" disabled={!current} onClick={() => jumpTo((current - 1) * pageSize)}>上一页</Button>
          {current + 1} / {last + 1}
          <Button variant="ghost" size="sm" disabled={current === last} onClick={() => jumpTo((current + 1) * pageSize)}>下一页</Button>
        </div>}
        <div className="flex items-center justify-between">
          <p aria-live="polite" className={savingFailed ? 'text-danger' : 'text-xs text-text-muted'}>{status}</p>
          {!showAll && visible.length > 1 && <Button size="sm" variant="ghost" onClick={nextPending}>下一条异常</Button>}
        </div>
        {savingFailed && <Button size="sm" variant="secondary" onClick={() => void savedRevision()}>重试保存</Button>}
        {leaving && savingFailed && <Button size="sm" variant="danger" onClick={() => onFinish(null)}>放弃未保存修改并关闭</Button>}
        <div className="flex gap-2">
          <Button className="flex-1" variant="secondary" disabled={busy} onClick={() => finish(false)}>稍后继续</Button>
          <Button className="flex-1" disabled={existing?.dates !== dates || !byId.size || !!pending.length || busy || savingFailed}
            onClick={() => finish(true)}>确认入账</Button>
        </div>
      </div>
    </div>
  </Dialog>
}
