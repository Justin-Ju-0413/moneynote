import { NavLink } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { NAV_TABS } from '@/utils/constants'
import { useLedger } from './ledger-context'

export function BottomNav() {
  const { enter, counts, month } = useLedger()
  const link = (i: number) => {
    const tab = NAV_TABS[i]
    return <NavLink key={tab.to} end to={tab.to === '/review' ? '/review?month='+month : tab.to} className="mobile-tab">
      <tab.icon size={23} strokeWidth={1.85} />
      {tab.label}
      {tab.to === '/review' && counts.total > 0 && <span className="absolute top-1 right-[26%] size-2 rounded-full bg-amber-500" />}
    </NavLink>
  }
  return <nav aria-label="底部导航" className="lg:hidden bottom-nav safe-area-bottom">
    {link(0)}{link(1)}
    <button aria-label="快速记账" className="mobile-tab" onClick={() => enter()}>
      <span className="-mt-2 flex size-9 items-center justify-center rounded-full bg-primary-600 text-on-primary"><Plus size={24} /></span>记一笔
    </button>
    {link(2)}{link(3)}
  </nav>
}
