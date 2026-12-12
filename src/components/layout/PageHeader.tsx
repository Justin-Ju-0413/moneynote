import { CalendarDays, ChevronDown, Eye, EyeOff, Plus, Settings } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import dayjs from 'dayjs'
import { useLedger } from './ledger-context'
import { ImportFlow } from '@/components/settings/ImportFlow'

export function VisibilityButton() {
  const { hidden, toggle } = useLedger()
  return <button className="inline-flex items-center justify-center size-9 text-text-muted hover:text-accent"
    onClick={toggle} aria-label={hidden ? '显示金额' : '隐藏金额'} aria-pressed={hidden}>
    {hidden ? <EyeOff size={19} /> : <Eye size={19} />}
  </button>
}

export function PageHeader({ title, subtitle, period = false }: { title: string; subtitle?: string; period?: boolean }) {
  const { month, enter } = useLedger()
  const [params, setParams] = useSearchParams()
  return <header className="page-heading">
    <img className="size-6 lg:hidden" src="/favicon.svg" alt="" />
    <h1 className="font-semibold text-[21px] sm:text-[28px] tracking-tight">{title}</h1>
    {period && <label className="month-selector">
      <CalendarDays size={18} className="hidden sm:block" />{dayjs(month + '-01').format('YYYY年M月')}<ChevronDown size={16} />
      <input type="month" aria-label="选择月份" value={month} onChange={event => {
        if (event.target.value) {
          const next = new URLSearchParams(params)
          next.set('month', event.target.value)
          next.delete('item')
          setParams(next)
        }
      }} />
    </label>}
    {subtitle && <p className="hidden xl:block text-sm text-text-muted">{subtitle}</p>}
    <div className="ml-auto flex items-center gap-2 sm:gap-4">
      {title !== '总览' && <VisibilityButton />}
      {period && <ImportFlow />}
      <button className="primary-entry hidden lg:inline-flex" aria-label="快速记账" onClick={() => enter()}><Plus size={18} />记一笔</button>
      {title !== '设置' && <Link to="/settings" aria-label="设置" className="lg:hidden p-1"><Settings size={21} /></Link>}
    </div>
  </header>
}
