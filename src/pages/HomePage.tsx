import { netRows } from '@/db/repos/refunds'
import { lazy, Suspense, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowUpRight, ChevronRight, Copy, FileText, RotateCw, Tags, Undo2, X } from 'lucide-react'
import dayjs from 'dayjs'
import { db } from '@/db'
import { getTransactionsByDateRange } from '@/db/repos/transactions'
import { computeRangeStats } from '@/db/repos/stats'
import { useChat } from '@/hooks/useChat'
import { useCategories } from '@/hooks/useCategories'
import { useLedger } from '@/components/layout/ledger-context'
import { PageHeader, VisibilityButton } from '@/components/layout/PageHeader'
import { ChatInput } from '@/components/chat/ChatInput'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { budgetStatus, historyUrl, monthRange } from '@/utils/ledger'
import { formatDate, formatAmount as money } from '@/utils/format'

const ChatMessageList = lazy(() => import('@/components/chat/ChatMessageList').then(m => ({ default: m.ChatMessageList })))


function Conversation() {
  const chat = useChat()
  const [open, setOpen] = useState(false)
  const [clear, setClear] = useState(false)
  const { hidden } = useLedger()
  return <section className="conversation">
    {open && !hidden && <div className="chat-panel">
      <div className="flex items-center gap-4 text-sm">
        <Link to="/ai-workspace" className="text-accent font-medium">AI 助手 ↗</Link>
        <span className="text-text-muted text-xs">{chat.aiEnabled ? '在线模型' : '本地记账'}</span>
        <div className="flex-1" />
        {!!chat.messages.length && <button onClick={() => setClear(true)}>清空</button>}
        <button aria-label="收起对话" onClick={() => setOpen(false)}><X size={18} /></button>
      </div>
      <div className="max-h-[38dvh] overflow-y-auto">
        {chat.loadEarlier && <button className="text-sm text-accent py-3" onClick={chat.loadEarlier}>查看更早的对话</button>}
        <Suspense fallback={<p className="text-sm text-text-muted">正在加载对话…</p>}>
          <ChatMessageList messages={chat.messages} sending={chat.sending} onConfirm={chat.confirmCard}
            onCancel={chat.cancelCard} aiEnabled={chat.aiEnabled} />
        </Suspense>
      </div>
    </div>}
    {!hidden && <ChatInput onSend={text => { setOpen(true); void chat.sendMessage(text) }}
      sending={chat.sending} onHistory={() => setOpen(!open)} />}
    <ConfirmDialog open={clear} title="清空对话" message="清空全部对话记录？" confirmText="清空" danger
      onConfirm={() => { void chat.clearMessages(); setClear(false) }} onCancel={() => setClear(false)} />
  </section>
}

function Actions() {
  const { counts, month } = useLedger()
  const url = '/review?month=' + month
  const rows = [
    { name: '导入草稿', count: counts.drafts, icon: FileText, kind: 'draft' },
    { name: '疑似重复', count: counts.duplicates, icon: Copy, kind: 'duplicate' },
    { name: '退款匹配', count: counts.refunds, icon: Undo2, kind: 'refund' },
    { name: '分类与异常', count: counts.suggestions, icon: Tags, kind: 'suggestion' },
  ]
  return <section className="review-summary">
    <Link to={url} className="flex items-center gap-3 min-h-11">
      <h2>待核对</h2><strong className={counts.total ? 'text-warning' : 'text-text-muted'}>{counts.total}</strong>
      <span className="sm:hidden text-xs text-text-muted border-l border-primary-200 pl-3">{counts.total ? counts.drafts+' 份草稿 · '+(counts.total-counts.drafts)+' 项疑点' : '已全部处理'}</span>
      <ChevronRight size={18} className="ml-auto sm:ml-0 text-text-muted" />
    </Link>
    <div className="hidden sm:block">
      {rows.filter(row => row.count).map(r => <Link key={r.kind} to={url + '&kind=' + r.kind} className="action-row">
        <r.icon size={18} /><span className="flex-1">{r.name}</span>{r.count}
      </Link>)}
      {!counts.total && <p className="py-3 text-sm text-text-muted">没有待处理的账单或疑点</p>}
    </div>
  </section>
}

function OverviewChart({ byDate }: { byDate: Record<string, number> }) {
  const { month, today, hidden } = useLedger()
  const first = dayjs(month + '-01')
  const days = today.startsWith(month) ? Math.max(dayjs(today).date(), ...Object.keys(byDate).map(d => dayjs(d).date())) : first.daysInMonth()
  const data = Array.from({ length: days }, (_, i) => {
    const date = first.add(i, 'day').format('YYYY-MM-DD')
    return { date, value: byDate[date] ?? 0 }
  })
  const top = Math.max(1, ...data.map(d => Math.abs(d.value)))
  const max = Math.ceil(top / 10 ** Math.floor(Math.log10(top))) * 10 ** Math.floor(Math.log10(top))
  const ticks = new Set([0, Math.floor((days-1)/2), days-1])
  return <div className="overview-chart">
    <h2 className="hidden sm:block">每日支出</h2>
    {hidden || !Object.keys(byDate).length ? <p className="py-6 text-sm text-text-muted">{hidden ? '金额已隐藏' : '本月暂无支出'}</p> :
      <div className="chart-body">
        <div className="chart-scale">{[max, max/2, 0].map(n => <span key={n}>{n}</span>)}</div>
        <div className="chart-bars">{data.map(({ date, value }, i) => <Link key={date}
          className="bar" aria-label={date + ' 支出 ' + money(value)} to={historyUrl(date,date,'expense')}>
          <span className={value < 0 ? 'bg-income' : 'bg-primary-600'} style={{ height: Math.abs(value)/max*100+'%' }} />
          <b>{i+1}日 · {money(value)}</b>
          <small className={ticks.has(i) ? '' : days <= 16 && i % 3 === 0 && i < days-2 ? 'hidden sm:block' : 'hidden'}>{i+1}日</small>
        </Link>)}</div>
      </div>}
  </div>
}

export function HomePage() {
  const { today, month, enter, hidden } = useLedger()
  const { getInfo } = useCategories()
  const [start, end] = monthRange(month+'-01')
  const snapshot = useLiveQuery(() => db.transaction('r', db.transactions, db.refundLinks, db.budgets, async () => {
    const [txs, limit] = await Promise.all([getTransactionsByDateRange(start,end), db.budgets.where('[category+period]').equals(['total','monthly']).first()])
    return { month, stats: computeRangeStats(await netRows(txs)), recent: txs.slice(0,5), limit: limit?.amount ?? 0 }
  }), [month])
  const current = today.startsWith(month)
  const fmt = (amount: number) => hidden ? '••••' : money(amount)
  if (!snapshot || snapshot.month !== month) return <PageHeader title="总览" period />
  const { stats, recent, limit } = snapshot
  const budget = budgetStatus(limit, stats.totalExpense, today)
  return <>
    <PageHeader title="总览" period />
    <div className="gutter">
      <div className="overview">
        <section className="min-w-0">
          <div className="flex items-center gap-1"><h2>本月支出</h2><VisibilityButton /></div>
          <div className="overview-amounts">
            <Link aria-label={'本月支出 '+fmt(stats.totalExpense)} to={historyUrl(start,end,'expense')} className="total-expense">{fmt(stats.totalExpense)}</Link>
            <Link to={historyUrl(start,end,'income')}>本月收入<strong>{fmt(stats.totalIncome)}</strong></Link>
            <Link to={'/stats?report='+month}>本月结余<strong>{fmt(stats.netIncome)}</strong></Link>
          </div>
          <OverviewChart byDate={stats.byDate} />
        </section>
        <div className="overview-side">
          <Link to={current ? '/budget' : '/stats?report='+month} className="overview-budget">
            <h2 className="hidden sm:flex items-center gap-2">{current ? '本月预算' : '历史月报'}<ChevronRight size={18}/></h2>
            {current && limit > 0 ? <>
              <div className="flex items-center gap-2">
                <strong><span className="sm:hidden">预算</span>{budget.remaining < 0 ? '超出' : '剩余'}</strong>
                <strong className={'sm:text-[26px] '+(budget.remaining < 0 ? 'text-danger' : '')}>{fmt(Math.abs(budget.remaining)/100)}</strong>
                <span className="ml-auto text-xs text-text-muted sm:hidden">已用 {hidden ? '••' : Math.round(budget.percent)}% 〉</span>
              </div>
              <div className="progress"><div className={budget.remaining < 0 ? 'bg-danger' : budget.percent >= 80 ? 'bg-warning' : 'bg-primary-600'}
                style={{ width: (hidden ? 0 : Math.max(0,Math.min(100,budget.percent)))+'%' }} /></div>
              <div className="hidden sm:flex justify-between text-sm text-text-secondary"><span>已用 {hidden ? '••' : Math.round(budget.percent)}%</span>总额 {fmt(limit)}</div>
            </> : <span className="text-accent text-sm">{current ? '设置本月预算' : '查看所选月份报告'} →</span>}
          </Link>
          <Actions />
        </div>
      </div>
      <Conversation />
      <section className="recent">
        <div className="flex items-center gap-3 mb-3">
          <h2>最近交易</h2>
          {current && <Link to={historyUrl(today,today,'expense')} className="text-text-secondary text-xs sm:text-sm border-l pl-3 border-primary-200">今日支出 {fmt(stats.byDate[today] ?? 0)}</Link>}
          <Link to={historyUrl(start,end)} className="ml-auto flex items-center gap-1 text-accent text-xs sm:text-sm">全部明细<ArrowUpRight size={16} /></Link>
        </div>
        {recent.map(t => <div key={t.id} className="recent-row">
          <CategoryIcon size="sm" category={t.category} />
          <Link to={historyUrl(t.date,t.date)+'&edit='+t.id} className="min-w-0">
            <strong className="truncate font-medium">{hidden ? getInfo(t.category).name : t.note || getInfo(t.category).name}</strong>
            <span>{getInfo(t.category).name}</span>
            <span>{formatDate(t.date)} {t.time}</span>
          </Link>
          <strong className={t.type === 'income' ? 'text-income' : ''}>{hidden ? '••••' : (t.type === 'income' ? '+' : '−') + money(t.amount)}</strong>
          <button disabled={hidden} aria-label="再记" className="flex items-center gap-1.5 text-accent text-sm min-h-10" onClick={() => enter(t)}><RotateCw size={15}/><span className="hidden sm:inline">再记</span></button>
        </div>)}
        {!recent.length && <p className="py-5 text-sm text-text-muted">这个月还没有流水。记一笔或导入账单开始核对。</p>}
        <Link className="inline-flex items-center gap-2 my-4 text-sm text-accent" to={'/stats?report='+month}><FileText size={16}/>{current ? '本月报告' : '查看月报'}</Link>
        <Link className="ml-5 text-sm text-accent" to={'/review?tab=close&month='+month}>月结与历史版本</Link>
      </section>
    </div>
  </>
}
