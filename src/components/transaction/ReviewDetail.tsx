import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db } from '@/db'
import { decide, type Issue } from '@/db/repos/review'
import { restoreEntry } from '@/db/repos/commands'
import { historyUrl } from '@/utils/ledger'
import { formatAmount, formatAmountSigned } from '@/utils/format'
import { useCategories } from '@/hooks/useCategories'
import { useToast } from '@/components/ui/toast-context'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { RefundMatch } from './RefundMatch'
import type { Transaction } from '@/db/types'

function Source({ tx }: { tx: Transaction }) {
  const batch = useLiveQuery(()=> tx.importBatchId ? db.importBatches.get(tx.importBatchId) : undefined,[tx.importBatchId])
  const line = batch?.receipt.find(item=>item.transactionId===tx.id)
  return <>{batch && line ? batch.sourceName+' · '+line.location : tx.importBatchId ? '导入记录' : '日常记账'}</>
}

export function ReviewDetail({issue, done}:{issue:Issue;done:()=>void}) {
  const [first,second] = issue.rows
  const [keep, setKeep] = useState(first.id)
  const [remember,setRemember] = useState(false)
  const [preview,setPreview] = useState(false)
  const [busy,setBusy] = useState(false)
  const { showToast } = useToast()
  const { getInfo } = useCategories()
  const dismiss = async () => { await decide(issue,issue.kind==='duplicate' ? 'keep' : 'dismiss') }
  if (issue.kind === 'refund') return <RefundMatch refund={first} onDismiss={dismiss} onDone={done}/>
  const label = (t:Transaction) => t.note || getInfo(t.category).name
  const [kept, removed] = keep === first.id ? [first,second] : [second,first]
  const change = '本月'+(first.type==='income' ? '收入' : '支出')+'减少'
  async function submit(apply: boolean) {
    if (busy) return
    setBusy(true)
    try {
      const tx = apply ? await decide(issue,second ? 'merge' : 'category',keep,remember) : await dismiss()
      showToast(apply ? '已完成核对' : '已保留原记录','success',tx ? {label:'撤销',onClick:async()=>{
        try { await restoreEntry(tx) } catch { showToast('账本已变化，无法撤销','error') }
      }} : undefined)
      done()
    } catch (e) { showToast(e instanceof Error ? e.message : '操作失败','error') }
    finally { setPreview(false); setBusy(false) }
  }
  return <>
    <p className="text-text-secondary mb-5">{issue.reason}</p>
    {second ? <>
      <table className="compare">
        <thead><tr><th/>{issue.rows.map(t=><th key={t.id}><label><input type="radio" name="keep" checked={keep===t.id} onChange={()=>setKeep(t.id)} /> 保留这笔</label></th>)}</tr></thead>
        <tbody>{['日期','金额','备注','分类','来源'].map((field,i)=><tr key={field}><th>{field}</th>
          {issue.rows.map(t=><td key={t.id}><span>{[t.date+' '+(t.time||''),formatAmountSigned(t.amount,t.type),t.note||'无备注',
            getInfo(t.category).name,<Source key={t.id} tx={t}/>][i]}</span></td>)}
        </tr>)}</tbody>
      </table>
      <p className="mt-6 text-lg font-semibold">合并后，{change} <span className="text-income">{formatAmount(first.amount)}</span></p>
      <p className="text-sm text-text-muted mt-2 mb-8 break-all">保留「{label(kept)}」，移除「{label(removed)}」。</p>
      <div className="decision-buttons">
        <Button disabled={busy} variant="secondary" onClick={()=>submit(false)}>两笔都保留</Button>
        <Button disabled={busy} onClick={()=>setPreview(true)}>预览合并</Button>
      </div>
      <ConfirmDialog open={preview} title="确认合并重复交易" danger message={'保留 #'+kept.id+' '+label(kept)+'，删除 #'+removed.id+' '+label(removed)+'。'+change+' '+formatAmount(first.amount)+'。'}
        confirmText="确认合并" onConfirm={()=>submit(true)} onCancel={()=>setPreview(false)}/>
    </> : <>
      <h3 className="font-medium text-xl break-all">{label(first)} · {formatAmountSigned(first.amount,first.type)}</h3>
      <p className="mt-2 text-sm text-text-muted">{first.date} · <Source tx={first}/></p>
      <p className="my-6">{getInfo(first.category).name}{issue.category && ' → '+getInfo(issue.category).name}</p>
      {issue.category && <label className="text-sm flex gap-2"><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>记住此商户分类</label>}
      <Link className="my-4 inline-block text-accent" to={historyUrl(first.date,first.date)+'&edit='+first.id}>编辑原记录 →</Link>
      <div className="decision-buttons">
        <Button variant="secondary" disabled={busy} onClick={()=>submit(false)}>{issue.category ? '保留原分类' : '确认正常'}</Button>
        {issue.category && <Button disabled={busy} onClick={()=>submit(true)}>应用分类</Button>}
      </div>
    </>}
  </>
}
