import { MonthClose } from '@/components/stats/MonthClose'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronRight, CircleAlert, Copy, RotateCw, Tags, Undo2 } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { useLedger } from '@/components/layout/ledger-context'
import { ImportFlow } from '@/components/settings/ImportFlow'
import { DraftItem, ImportManager } from '@/components/settings/ImportManager'
import { ReviewDetail } from '@/components/transaction/ReviewDetail'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { useToast } from '@/components/ui/toast-context'
import { useCategories } from '@/hooks/useCategories'
import { deferDraft } from '@/db/repos/review'
import { discardDraft } from '@/db/repos/imports'
import type { SavedDraft } from '@/db/types'
import { formatAmount } from '@/utils/format'

const kinds = {
  duplicate: { label:'疑似重复', icon:Copy },
  refund: { label:'退款匹配', icon:Undo2 },
  category: { label:'分类疑点', icon:Tags },
  anomaly: { label:'异常交易', icon:CircleAlert },
}

export default function ReviewPage() {
  const { counts, month } = useLedger()
  const { getInfo } = useCategories()
  const { showToast } = useToast()
  const [params,setParams] = useSearchParams()
  const [defer,setDefer] = useState<SavedDraft>()
  const [drop,setDrop] = useState<SavedDraft>()
  const [limit,setLimit] = useState(40)
  const kind = params.get('kind') ?? ''
  const tab = params.get('tab') || 'pending'
  const current = params.get('item')
  const filtered = counts.items.filter(item => !kind || item.kind === kind ||
    (kind === 'suggestion' && ['category','anomaly'].includes(item.kind)))
  const files = !kind || kind === 'draft' ? counts.files : []
  const selected = filtered.find(i=>i.key===current)
  const active = selected ?? filtered[0]
  const switchTab = (name:string) => setParams({month,tab:name})
  function select(item?: string) {
    const next = new URLSearchParams(params)
    if (item) next.set('item',item)
    else next.delete('item')
    setParams(next,{replace:!!current})
  }
  return <>
    <PageHeader title="核对" period />
    <nav className="review-tabs gutter" aria-label="核对视图">
      <button aria-pressed={tab==='pending'} onClick={()=>switchTab('pending')}>待核对 <span className="text-warning">{counts.total || ''}</span></button>
      <button aria-pressed={tab==='history'} onClick={()=>switchTab('history')}>导入历史</button>
      <button aria-pressed={tab==='close'} onClick={()=>switchTab('close')}>月结</button>
    </nav>
    {tab==='close' ? <MonthClose key={month} /> : tab==='history' ? <div className="gutter"><ImportManager historyOnly busy={false} onResume={()=>{}} /></div> :
    <div className="review-grid" data-open={!!selected}>
      <div className="review-list">
        <div className="flex justify-between items-center mb-4 gap-1">
          <select aria-label="筛选核对类型" className="min-w-0 font-medium bg-bg py-2" value={kind}
            onChange={e=>{setLimit(40);setParams({month,kind:e.target.value})}}>
            <option value="">全部类型</option><option value="draft">导入草稿</option>
            {Object.entries(kinds).map(([value,meta])=><option key={value} value={value}>{meta.label}</option>)}
            <option value="suggestion">分类与异常</option>
          </select>
          <button className="text-accent inline-flex items-center gap-1 text-sm" onClick={()=>{counts.refresh();showToast('已重新读取本月账本')}}><RotateCw size={15}/>重新检查</button>
        </div>
        {!!files.length && <ImportFlow>{flow => files.map(d=><div key={d.id}>
          <DraftItem draft={d} busy={flow.isImporting} resume={()=>flow.resume(d)} discard={()=>setDrop(d)} />
          <button className="text-xs text-accent mb-3" onClick={()=>setDefer(d)}>本月暂不计入</button>
        </div>)}</ImportFlow>}
        {!counts.ready && <p role="status">正在核对…</p>}
        {!filtered.length && !files.length && counts.ready && <EmptyState title="没有待处理事项" description="本月账单会随记账和导入自动检查" />}
        {filtered.slice(0,limit).map(item=>{
          const t = item.rows[0]
          const Icon = kinds[item.kind].icon
          return <button key={item.key} className="review-line" aria-pressed={active?.key===item.key} onClick={()=>select(item.key)}>
            <Icon size={21} strokeWidth={1.7} />
            <span className="flex-1 min-w-0 text-left"><strong className="truncate block">{t.note || getInfo(t.category).name}</strong>
              <span className="text-text-muted text-sm">{kinds[item.kind].label} · {t.date.slice(5)}</span></span>
            <strong className={t.type==='income'?'text-income':''}>{t.type==='income'?'+':''}{formatAmount(t.amount)}</strong>
            <ChevronRight size={16}/>
          </button>
        })}
        {filtered.length > limit && <button className="text-accent py-4" onClick={()=>setLimit(limit+40)}>查看更多</button>}
      </div>
      <div className="review-detail">
        {active ? <>
          <div className="flex items-center gap-3 mb-4">
            <button className="md:hidden" aria-label="返回核对列表" onClick={()=>select()}><ArrowLeft /></button>
            <h2 className="font-semibold text-xl md:text-2xl">{kinds[active.kind].label}</h2>
            <span className="text-text-muted text-sm">{active.source}</span>
            <span className="ml-auto text-text-muted">{filtered.indexOf(active)+1} / {filtered.length}</span>
          </div>
          <ReviewDetail key={active.key+':'+active.rows.map(t=>t.updatedAt).join()} issue={active} done={()=>select()} />
        </> : <EmptyState title={files.length ? '选择草稿继续核对' : '本月没有更多疑点'} description="账单核对在本机进行，只有确认后才会更改流水。" />}
      </div>
    </div>}
    <ConfirmDialog open={!!defer} title="本月暂不计入" message={'该草稿不参与 '+month+' 月结，仍可在设置的数据页继续核对。草稿更新后会重新检查。'}
      confirmText="确认暂不计入" onCancel={()=>setDefer(undefined)}
      onConfirm={async()=>{if(defer) try{await deferDraft(defer,month)} catch {showToast('草稿已变化，请重试','error')} finally {setDefer(undefined)}}} />
    <ConfirmDialog open={!!drop} title="丢弃导入草稿" message="只删除本机草稿，已入账的记录不受影响。" danger confirmText="确认丢弃"
      onCancel={()=>setDrop(undefined)} onConfirm={async()=>{if(drop) try{await discardDraft(drop)} catch {showToast('草稿已变化，请重试','error')} finally {setDrop(undefined)}}} />
  </>
}
