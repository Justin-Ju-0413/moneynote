import { useState, type ReactNode } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { EyeOff, Settings } from 'lucide-react'
import { useLiveQuery } from 'dexie-react-hooks'
import { NAV_TABS } from '@/utils/constants'
import { getRecentTransactions } from '@/db/repos/transactions'
import type { Transaction } from '@/db/types'
import { QuickEntryDialog } from '@/components/transaction/QuickEntryDialog'
import { useToday } from '@/hooks/useToday'
import { LedgerContext } from './ledger-context'
import { BottomNav } from './BottomNav'
import { useReviewCount } from '@/hooks/useReviewCount'

export function AppShell({ children }: { children: ReactNode }) {
  const today = useToday()
  const location = useLocation()
  const params = new URLSearchParams(location.search)
  const selected = params.get('month') ?? params.get('start')?.slice(0,7) ?? params.get('report')
  const month = selected && /^\d{4}-(0[1-9]|1[0-2])$/.test(selected) ? selected : today.slice(0,7)
  const [quick, setQuick] = useState<{ repeat?: Transaction } | null>(null)
  const [hidden, setHidden] = useState(() => localStorage.getItem('hideAmounts') === 'true')
  const recent = useLiveQuery(() => getRecentTransactions(10), [])
  const counts = useReviewCount(month)
  const toggle = () => {
    localStorage.setItem('hideAmounts', String(!hidden))
    setHidden(!hidden)
  }
  const enter = (repeat?: Transaction) => setQuick({ repeat })
  const context = { today, month, hidden, toggle, enter, counts }
  return <LedgerContext.Provider value={context}>
    <div className="min-h-dvh" data-private={hidden}>
      <aside className="rail hidden lg:flex">
        <div className="flex items-center gap-3 font-bold text-[22px] tracking-tight px-3 pt-2 pb-9"><img alt="" src="/favicon.svg" width={32} height={32} />MoneyNote</div>
        <nav aria-label="主导航" className="flex-1 space-y-1">
          {NAV_TABS.map(t => <NavLink end key={t.to} className="nav-row" to={t.to === '/review' && selected ? t.to+'?month='+month : t.to}>
            <t.icon size={20} strokeWidth={1.8} />{t.label}
            {t.to === '/review' && counts.total > 0 && <span className="ml-auto text-warning">{counts.total}</span>}
          </NavLink>)}
        </nav>
        <NavLink className="nav-row" to="/settings"><Settings size={20} />设置</NavLink>
      </aside>
      <main className="main-area"><div className="mx-auto max-w-[1440px]">{hidden && location.pathname !== '/' && location.pathname !== '/settings'
          ? <section className="mx-auto max-w-md text-center pt-[18vh] px-4">
              <EyeOff size={36} className="mx-auto text-text-muted" />
              <h1 className="text-xl font-semibold my-5">金额已隐藏</h1>
              <button className="bg-primary-600 text-on-primary rounded-button px-5 py-3" onClick={toggle}>显示金额并继续</button>
            </section> : children}</div></main>
      <BottomNav />
      {quick && <QuickEntryDialog today={today} repeat={quick.repeat} recent={hidden ? [] : recent ?? []} onClose={() => setQuick(null)} />}
    </div>
  </LedgerContext.Provider>
}
