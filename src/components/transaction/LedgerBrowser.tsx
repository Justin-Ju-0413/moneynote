import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import { useLedger } from '@/components/layout/ledger-context'
import { Search, SlidersHorizontal } from 'lucide-react'
import dayjs from 'dayjs'
import { Chip } from '@/components/ui/Chip'
import { EmptyState } from '@/components/ui/EmptyState'
import { useCategories } from '@/hooks/useCategories'
import { useToday } from '@/hooks/useToday'
import { monthRange, yuan } from '@/utils/ledger'
import { queryTransactions, summarizeTransactions, type TransactionFilters } from '@/db/repos/transactions'
import type { Transaction } from '@/db/types'
import { TransactionList } from './TransactionList'

const PAGE_SIZE = 50
const blank = { search: '', min: '', max: '' }
const inputClass = 'min-w-0 w-full rounded-input border border-primary-300/60 bg-bg px-3 py-2 text-sm text-text'

function LedgerResults({ filters, active, onEdit }: {
  filters: TransactionFilters; active: boolean; onEdit: (tx: Transaction) => void
}) {
  const [limit, setLimit] = useState(PAGE_SIZE)
  const sentinel = useRef<HTMLDivElement>(null)
  const rows = useLiveQuery(() => queryTransactions({ ...filters, limit }), [filters, limit])
  const summary = useLiveQuery(() => active ? summarizeTransactions(filters) : null, [active, filters])
  const {counts} = useLedger()
  const annotations = useLiveQuery(async () => {
    if (!rows?.length) return
    const ids = rows.map(t=>t.id!)
    const batchIds = [...new Set(rows.flatMap(t=>t.importBatchId ? [t.importBatchId] : []))]
    const [links,batches] = await Promise.all([
      db.refundLinks.where('refundId').anyOf(ids).or('expenseId').anyOf(ids).toArray(),
      db.importBatches.bulkGet(batchIds),
    ])
    return { linked: new Set(links.flatMap(l => [l.refundId,l.expenseId])),
      sources: new Map(batches.map(b => [b?.id,b?.sourceName])) }
  },[rows])
  const markers = useMemo(()=>{
    const pending = new Set(counts.items.flatMap(i=>i.rows.map(t=>t.id)))
    return new Map((rows ?? []).map(t => [t.id!,{
      source: t.importBatchId ? annotations?.sources.get(t.importBatchId) ?? '账单导入' : '日常记账',
      linked: !!annotations?.linked.has(t.id!), pending: pending.has(t.id),
    }]))
  },[annotations,counts.items,rows])
  const more = rows?.length === limit && (!summary || summary.count > limit)
  useEffect(() => {
    const el = sentinel.current
    if (!el || !more) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setLimit(n => n + PAGE_SIZE)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [more, limit])

  if (!rows) return <p className="text-sm text-text-muted">查询中…</p>
  if (active && !rows.length) return <EmptyState title="没有匹配的记录" description="请调整关键词或清除筛选条件" />
  return <div className="space-y-2">
    {summary && <p aria-label="筛选汇总" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium tabular-nums">
      <span>匹配 {summary.count} 笔</span>
      <span className="text-expense">支出 {yuan(summary.expense)}</span>
      <span className="text-income">收入 {yuan(summary.income)}</span>
    </p>}
    <div className="hidden md:flex items-center gap-3 px-1 py-2 border-b border-primary-200 text-sm font-medium text-text-secondary">
      <span className="flex-1 pl-11">交易说明</span><span className="w-[16%]">分类</span><span className="w-[18%]">交易时间</span>
      <span className="w-[12%]">来源</span><span className="w-[15%] text-right">金额</span><span className="w-[15px]" />
    </div>
    <TransactionList transactions={rows} markers={markers} onItemClick={onEdit} footer={<div ref={sentinel} className="h-4" />} />
  </div>
}

export function LedgerBrowser({ onEdit, onDedup, pending }: {
  onEdit: (tx: Transaction) => void; onDedup: () => void; pending: number
}) {
  const [params, setParams] = useSearchParams()
  const today = useToday()
  const { expenseCategories, incomeCategories } = useCategories()
  const net = params.get('basis') === 'net'
  const tab = params.get('type')
  const type = tab === 'income' || tab === 'expense' ? tab : undefined
  const category = params.get('category') || ''
  const start = params.get('start') || ''
  const end = params.get('end') || ''
  const categories = type === 'income' ? incomeCategories : type === 'expense' ? expenseCategories : [...expenseCategories, ...incomeCategories]
  const [input, setInput] = useState(blank)
  const [applied, setApplied] = useState(blank)
  const [advanced, setAdvanced] = useState(false)
  const active = !!(type || category || start || end || input.search || input.min || input.max)
  const presets: [string, string, string][] = [
    ['今天', today, today], ['本月', ...monthRange(today)],
    ['上月', ...monthRange(dayjs(today).subtract(1, 'month').format('YYYY-MM-DD'))],
  ]

  // Keep free text and amounts out of the URL and cancel stale input when clearing filters.
  useEffect(() => {
    const timer = setTimeout(() => setApplied(input), 250)
    return () => clearTimeout(timer)
  }, [input])

  function change(patch: Record<string, string>) {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace: true, preventScrollReset: true })
  }

  function reset() {
    setInput(blank)
    setApplied(blank)
    setAdvanced(false)
    setParams({}, { replace: true, preventScrollReset: true })
  }

  const filters = useMemo<TransactionFilters>(() => ({
    basis: net ? 'net' : 'raw', type, category: category || undefined, dateStart: start || undefined, dateEnd: end || undefined,
    search: applied.search.trim(), amountMin: applied.min ? Number(applied.min) : undefined,
    amountMax: applied.max ? Number(applied.max) : undefined,
  }), [net, type, category, start, end, applied])

  const error = start && end && start > end ? '起始日期不能晚于结束日期'
    : Number(input.min) < 0 || Number(input.max) < 0 ? '筛选金额不能为负数'
      : input.min && input.max && Number(input.min) > Number(input.max) ? '最小金额不能大于最大金额' : ''

  return <>
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-input border border-primary-300/60 bg-bg px-3 py-2.5 focus-within:border-primary-500">
          <Search aria-hidden size={17} className="shrink-0 text-text-muted" />
          <input type="search" aria-label="搜索明细" placeholder="搜索备注、分类或金额" value={input.search}
            onChange={e => setInput({ ...input, search: e.target.value })} className="w-full min-w-0 bg-transparent text-sm outline-none" />
        </label>
        <button aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}
          className="flex min-h-10 items-center gap-1 rounded-button border border-primary-300/60 px-3 text-xs text-accent">
          <SlidersHorizontal size={15} />筛选
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {(['', 'expense', 'income'] as const).map(value =>
          <Chip key={value} active={(type || '') === value} onClick={() => change({ type: value, category: '' })}>
            {value === 'expense' ? '支出' : value === 'income' ? '收入' : '收支'}
          </Chip>)}
        <span className="mx-0.5 h-4 w-px bg-primary-200" />
        {presets.map(([name, from, to]) => {
          const selected = start === from && end === to
          return <Chip key={name} active={selected} onClick={() => change({ start: selected ? '' : from, end: selected ? '' : to })}>{name}</Chip>
        })}
      </div>
      <div className="flex gap-1.5 overflow-x-auto scrollbar-hide">
        <Chip active={!category} onClick={() => change({ category: '' })}>全部分类</Chip>
        {categories.map(c => <Chip key={c.id} active={category === c.id}
          onClick={() => change({ category: category === c.id ? '' : c.id })}>{c.name}</Chip>)}
      </div>
      {advanced && <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <input className={inputClass} type="date" aria-label="起始日期" value={start} onChange={e => change({ start: e.target.value })} />
        <input className={inputClass} type="date" aria-label="结束日期" value={end} onChange={e => change({ end: e.target.value })} />
        <input className={inputClass} type="number" step=".01" min="0" aria-label="最小金额" placeholder="金额 ≥" value={input.min} onChange={e => setInput({ ...input, min: e.target.value })} />
        <input className={inputClass} type="number" step=".01" min="0" aria-label="最大金额" placeholder="金额 ≤" value={input.max} onChange={e => setInput({ ...input, max: e.target.value })} />
      </div>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
        {start || end ? <span>{start || '不限'} 至 {end || '不限'}</span> : null}
        {!advanced && (input.min || input.max) && <span>¥{input.min || '0'} 至 {input.max || '不限'}</span>}
        {active && <button onClick={reset} className="min-h-8 font-medium text-accent">清除筛选</button>}
        <button className="text-accent font-medium" onClick={() => change({ basis: net ? '' : 'net' })}>
          {net ? '净收支 · 切换原始流水' : '原始流水 · 切换净收支'}
        </button>
        <button onClick={onDedup} className="ml-auto min-h-8 rounded-full border border-primary-300/60 px-3">
          查重审核{pending > 0 && ' · ' + pending}
        </button>
      </div>
    </div>
    {error ? <p role="alert" className="text-sm text-danger">{error}</p>
      : <LedgerResults key={JSON.stringify(filters)} filters={filters}
          active={!!(net || type || category || start || end || filters.search || applied.min || applied.max)} onEdit={onEdit} />}
  </>
}
