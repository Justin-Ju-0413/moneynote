import { useState } from 'react'
import { Search, Undo2 } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import dayjs from 'dayjs'
import { db } from '@/db'
import { useCategories } from '@/hooks/useCategories'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/toast-context'
import type { Transaction } from '@/db/types'
import { candidates, linkRefund, unlinkRefund } from '@/db/repos/refunds'
import { cents } from '@/utils/ledger'
import { formatAmount } from '@/utils/format'

export function RefundMatch({ refund, onDismiss, onDone }: { refund: Transaction; onDismiss: () => Promise<void>; onDone: () => void }) {
  const { getInfo } = useCategories()
  const { showToast } = useToast()
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [id, setId] = useState<number>()
  const [limit, setLimit] = useState(2)
  const result = useLiveQuery(async () => ({ search, options: await candidates(refund,search.trim()) }),[refund.id,refund.updatedAt,search])
  const options = result?.search === search ? result.options : []
  const chosen = id ? options.find(o => o.tx.id === id) : options[0]
  const month = dayjs(refund.date).format('M 月')
  async function save(attach: boolean) {
    if (busy) return
    setBusy(true)
    try {
      if (attach && chosen) {
        await linkRefund(refund,chosen.tx,chosen.remaining)
        showToast('已关联退款，原始流水已保留')
      } else if (!attach) await onDismiss()
      onDone()
    } catch (e) {
      showToast(e instanceof Error ? e.message : '操作失败','error')
    } finally { setBusy(false) }
  }
  return <section className="refund-view">
    <div className="flex items-center gap-4 border-b border-primary-200 pb-6">
      <div className="rounded-full p-4 bg-income/10 text-income"><Undo2 size={26}/></div>
      <div className="min-w-0 break-words"><strong>{refund.note || '退款'}</strong>
        <div className="text-3xl font-semibold text-income my-1">+{formatAmount(refund.amount)}</div>
        <p className="text-sm text-text-muted">{refund.date} · {refund.importBatchId ? '账单导入' : '日常记账'}</p>
      </div>
    </div>
    <div className="flex items-center justify-between mb-3 mt-6">
      <h3 className="font-semibold">选择原消费</h3>
      <button className="inline-flex items-center gap-2 text-accent text-sm" onClick={() => {setExpanded(!expanded); setSearch(''); setId(undefined)}}>
        <Search size={16}/>{expanded ? '近 90 天' : '搜索明细'}
      </button>
    </div>
    {expanded && <input aria-label="搜索原消费" className="review-search" placeholder="搜索全部历史备注、日期或金额"
      value={search} onChange={e=>{setSearch(e.target.value);setId(undefined);setLimit(2)}} />}
    {options.slice(0,limit).map(({tx,remaining}) => <label key={tx.id} className="expense-choice">
      <input type="radio" name="original" checked={chosen?.tx.id === tx.id} onChange={()=>setId(tx.id)} />
      <span className="min-w-0 flex-1">
        <span className="flex gap-2 justify-between"><strong className="truncate">{tx.note || getInfo(tx.category).name}</strong>−{formatAmount(tx.amount)}</span>
        <span className="text-text-muted text-sm">{tx.date} · {getInfo(tx.category).name} · 可退 {formatAmount(remaining/100)}</span>
      </span>
    </label>)}
    {options.length > limit && <button className="my-2 min-h-9 text-accent text-sm" onClick={()=>setLimit(n=>n+8)}>更多候选（{options.length-limit}）</button>}
    {!options.length && <p className="text-text-muted text-sm py-3">{result?.search === search ? '未找到可退金额足够的支出。可搜索更早的记录，或不关联并保留为收入。' : '正在查找…'}</p>}
    {chosen && <div className="py-5 space-y-3 border-t border-primary-200">
      <h3 className="font-semibold">关联后</h3>
      <p className="flex justify-between">{month}{getInfo(chosen.tx.category).name}支出<strong className="text-income">减少 {formatAmount(refund.amount)}</strong></p>
      {chosen.tx.date.slice(0,7) !== refund.date.slice(0,7) && <p className="flex justify-between">{dayjs(chosen.tx.date).format('YYYY 年 M 月')}支出<span>不变</span></p>}
      <p className="flex justify-between">原消费剩余可退<span>{formatAmount((chosen.remaining-cents(refund.amount))/100)}</span></p>
      <p className="text-text-muted text-sm">两条原始流水都会保留。已关联退款不再计入收入。</p>
    </div>}
    <div className="decision-buttons"><Button variant="secondary" disabled={busy} onClick={()=>save(false)}>不关联</Button>
      <Button disabled={busy || !chosen} onClick={()=>save(true)}>确认关联</Button></div>
  </section>
}

export function RefundLinks({ tx }: { tx: Transaction }) {
  const [target,setTarget] = useState<number>()
  const {showToast} = useToast()
  const data = useLiveQuery(async () => {
    const links = await db.refundLinks.where('expenseId').equals(tx.id!).or('refundId').equals(tx.id!).toArray()
    const rows = await db.transactions.bulkGet(links.map(l => tx.id === l.refundId ? l.expenseId : l.refundId))
    return links.map((link,i) => ({link,other:rows[i]}))
  },[tx.id])
  const selected = data?.find(d=>d.link.refundId === target)
  if (!data?.length) return null
  return <div className="space-y-2 text-sm text-text-secondary">
    <p>已关联退款。请先解除关联再编辑或删除。</p>
    {data.map(({link,other})=><div key={link.refundId} className="flex justify-between items-center gap-2">
      <span className="truncate">{other?.date} · {other?.note} · {formatAmount(link.amountCents/100)}</span>
      <Button size="sm" variant="secondary" className="shrink-0" onClick={()=>setTarget(link.refundId)}>解除关联</Button>
    </div>)}
    <ConfirmDialog open={!!selected} title="解除退款关联" message="保留原始流水，退款将重新计入收入。" confirmText="确认解除" onCancel={()=>setTarget(undefined)}
      onConfirm={async()=>{ if (selected) try { await unlinkRefund(selected.link); showToast('已解除关联') }
        catch {showToast('关联已变化，请重新核对','error')} finally {setTarget(undefined)} }} />
  </div>
}
