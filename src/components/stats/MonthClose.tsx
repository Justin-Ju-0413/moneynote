import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { CheckCircle, RefreshCw, Download, ChevronRight } from 'lucide-react'
import dayjs from 'dayjs'
import { closeMonth, previewClosure } from '@/db/repos/closures'
import { useLedger } from '@/components/layout/ledger-context'
import { useToast } from '@/components/ui/toast-context'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { historyUrl, monthRange } from '@/utils/ledger'
import { downloadFile } from '@/utils/export'
import type { MonthClosure } from '@/db/types'

const money = (v:number) => (v<0?'−':'')+'¥'+(Math.abs(v)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const rows = [
  ['收入', (r:MonthClosure) => r.totals.income, ''],
  ['支出', (r:MonthClosure) => r.totals.expense, ''],
  ['其中已冲减退款', (r:MonthClosure) => r.totals.refund, ''],
  ['结余', (r:MonthClosure) => r.totals.income-r.totals.expense, ''],
  ['交易笔数', (r:MonthClosure) => r.totals.count, '笔'],
  ['待核对', (r:MonthClosure) => r.totals.pending, '项'],
] as const

export function MonthClose() {
  const {month,today} = useLedger()
  const {showToast} = useToast()
  const [version,setVersion] = useState(0)
  const [confirm,setConfirm] = useState('')
  const [busy,setBusy] = useState(false)
  const [limit,setLimit] = useState(20)
  const data = useLiveQuery(()=>previewClosure(month,today),[month,today])
  if (!data || data.draft.month!==month) return <div className="gutter py-6" role="status">正在检查本月流水与待处理事项…</div>
  const {latest,draft,versions,changes,budgetChanges,dirty,basis,notes}=data
  const archived=versions.find(v=>v.version===version)
  const display=archived || draft
  const pending=draft.totals.pending
  const label=latest ? '重新月结' : '确认月结'
  const ready=!pending && (!latest || dirty)
  const selected=dayjs(month+'-01').format('M 月')
  const state=archived ? '第 '+archived.version+' 版' : dirty ? '待重新月结' : latest ? '已月结' : '月结预览'
  const changeNote = budgetChanges.length
    ? '上次月结后调整了 '+budgetChanges.length+' 项预算'+(changes.length?'，另有 '+changes.length+' 笔流水发生变动。':'。')
    : changes.length===1 ? '上次月结后'+changes[0].kind+'了 1 笔'+(changes[0].entry.type==='expense'?'支出':'收入')+'。'
    : '上次月结后有 '+changes.length+' 笔流水发生变动。'
  const download=()=>downloadFile(display.text,'MoneyNote-'+month+(archived?'-v'+version:'-当前')+'.txt','text/plain;charset=utf-8')
  async function save() {
    if (busy) return
    setBusy(true)
    try {
      const result=await closeMonth(month,today,confirm)
      showToast('已保存 '+month+' 月报 · 第 '+result.version+' 版')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '保存失败，请重新核对','error')
    } finally {setBusy(false);setConfirm('')}
  }
  return <section className="gutter closure">
    <div className="flex flex-wrap items-center gap-3 sm:gap-5 mb-4">
      <h2>{selected}月结</h2>
      <span className={'inline-flex gap-1 items-center font-medium '+(dirty && !archived?'text-warning':'text-accent')}>
        {dirty && !archived && <RefreshCw size={18}/>}{state}
      </span>
      {!!latest && <select className="bg-bg ml-auto text-accent max-w-full py-2" aria-label="历史版本" value={version}
        onChange={e=>setVersion(Number(e.target.value))}>
        <option value={0}>历史版本</option>
        {versions.map(v=><option key={v.version} value={v.version}>第 {v.version} 版 · {dayjs(v.createdAt).format('MM-DD HH:mm')}</option>)}
      </select>}
    </div>
    {archived ? <div>
      <p>保存于 {dayjs(archived.createdAt).format('YYYY-MM-DD HH:mm:ss')}</p>
      <pre className="whitespace-pre-wrap my-5 leading-8 text-text-secondary font-sans break-words">{archived.text}</pre>
    </div> : <>
      <p className="text-text-secondary">{dirty ? changeNote :
        latest ? '上次月结于 '+dayjs(latest.createdAt).format('YYYY-MM-DD HH:mm') : '核对后将保存当前月报。仍可补录和修正流水。'}</p>
      <table className="closure-grid">
        <thead><tr><th>项目</th>{latest && <th>上次月结</th>}<th>当前账本</th>{latest && <th>变化</th>}</tr></thead>
        <tbody>{rows.filter(([name])=>name!=='其中已冲减退款' || draft.totals.refund || latest?.totals.refund).map(([name,get,unit])=>{
          const format=(n:number)=>unit ? n+' '+unit : money(n)
          const value=get(draft)
          const delta=value-(latest ? get(latest) : value)
          return <tr key={name}><th>{name}</th>
            {latest && <td>{format(get(latest))}</td>}
            <td className="font-semibold">{format(value)}</td>
            {latest && <td className={delta?'text-warning':'text-text-muted'}>{delta ? (delta>0?'+':'')+format(delta) : '—'}</td>}
          </tr>
        })}
        {budgetChanges.map(({category,before,after}) => <tr key={'budget:'+category}>
          <th>{category==='total' ? '总预算' : (draft.categories[category] ?? latest?.categories[category] ?? category)+'预算'}</th>
          <td>{before ? money(before) : '未设置'}</td>
          <td className="font-semibold">{after ? money(after) : '未设置'}</td>
          <td className="text-warning">{after > before ? '+' : ''}{money(after-before)}</td>
        </tr>)}
        </tbody>
      </table>
      {!!changes.length && <div className="mb-2">
        <h3 className="font-semibold text-lg mb-4">变动明细</h3>
        {changes.slice(0,limit).map(({entry,prior,kind})=>{
          const before=prior && (prior.type==='expense' ? -prior.amount : prior.amount)
          const value=entry.type==='expense' ? -entry.amount : entry.amount
          const content=<>
            <span className="truncate">{notes.get(entry.id) || '#'+entry.id}</span>
            <span className="truncate">{(kind==='移除'?latest?.categories:draft.categories)?.[entry.category] ?? entry.category}</span>
            <span>{entry.date.slice(5)}</span><span>{kind}</span>
            <span className="text-right">{kind==='修改' && before!==undefined && before!==value ? money(before)+' → ' : ''}{money(value)}</span>
          </>
          return kind==='移除' ? <div className="change-line" key={entry.id}>{content}</div> :
            <Link key={entry.id} className="change-line" to={historyUrl(entry.date,entry.date)+'&edit='+entry.id}>{content}<ChevronRight size={16}/></Link>
        })}
        {changes.length>limit && <Button variant="ghost" onClick={()=>setLimit(n=>n+20)}>更多变动</Button>}
      </div>}
      <details className="py-2 border-b border-primary-200">
        <summary className="cursor-pointer text-accent">分类、预算与月报全文</summary>
        <p className="text-text-muted text-sm mt-3">首次月结采用保存时的每月预算，历史月份重新月结沿用已保存的预算。</p>
        <pre className="font-sans text-sm leading-7 mt-2 whitespace-pre-wrap break-words">{draft.text}</pre>
      </details>
      <Link className="inline-block text-accent text-sm py-2" to={historyUrl(...monthRange(month+'-01'))}>查看整月明细 →</Link>
    </>}
    <footer className="flex flex-wrap gap-5 justify-between items-center">
      {archived ? <button className="text-accent" onClick={()=>setVersion(0)}>返回当前账本</button> :
        <div>{pending ? <Link className="text-warning font-medium" to={'/review?month='+month}>还有 {pending} 项待核对，前往处理 →</Link> :
          <p className="flex gap-2 items-center text-income"><CheckCircle size={18}/>已完成核对</p>}
          <p className="text-sm text-text-muted mt-2">{pending?'请先处理或明确忽略本月疑点。':'重新月结后，仍可查看上次月报。'}</p>
        </div>}
      <div className="flex gap-3">
        <Button variant="secondary" onClick={download} className="inline-flex items-center gap-2"><Download size={16}/>导出月报</Button>
        {!archived && <Button disabled={!ready || busy} onClick={()=>setConfirm(basis)}>{latest && !dirty ? '已保存' : label}</Button>}
      </div>
    </footer>
    <ConfirmDialog open={!!confirm} title={label} confirmText="保存此版本" message={'将保存 '+month+' 第 '+draft.version+' 版，共 '+draft.totals.count+' 笔，结余 '+ money(draft.totals.income-draft.totals.expense)+'。历史版本会保留。'}
      onConfirm={save} onCancel={()=>{if(!busy)setConfirm('')}}/>
  </section>
}
