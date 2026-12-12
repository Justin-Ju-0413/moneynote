import { ChevronRight } from 'lucide-react'
import type { Transaction } from '@/db/types'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { useCategories } from '@/hooks/useCategories'
import { formatAmount, formatAmountSigned } from '@/utils/format'

export interface RowMarker { source: string; linked: boolean; pending: boolean }
export const TRANSACTION_ITEM_HEIGHT = 64
export function TransactionItem({ transaction: tx, marker, onClick }: { transaction: Transaction; marker?: RowMarker; onClick?: () => void }) {
  const { getInfo } = useCategories()
  const category = getInfo(tx.category)
  return <button onClick={onClick} type="button" style={{height: TRANSACTION_ITEM_HEIGHT}}
    className="ledger-item w-full flex items-center gap-3 border-b border-primary-200 px-1 text-left text-sm">
    <CategoryIcon category={tx.category} size="sm" />
    <span className="flex-1 min-w-0">
      <span className="block truncate font-medium">{tx.note || category.name}</span>
      <span className="block truncate text-xs text-text-muted">
        <span className="md:hidden">{category.name} · {marker?.source} {tx.time} </span>
        {marker?.linked && <span className="ledger-tag">已关联退款 </span>}
        {marker?.pending && <span className="ledger-tag pending-tag">待核对</span>}
      </span>
    </span>
    <span className="hidden md:block w-[16%] text-text-muted truncate">{category.name}</span>
    <span className="hidden md:block w-[18%] text-text-muted">{tx.date} {tx.time}</span>
    <span className="hidden md:block w-[12%] text-text-muted truncate">{marker?.source}</span>
    <span className={'font-semibold text-right tabular-nums md:w-[15%] '+(tx.type === 'income' ? 'text-income' : 'text-expense')}>{tx.amount < 0 ? '退款 +'+formatAmount(Math.abs(tx.amount)) : formatAmountSigned(tx.amount, tx.type)}</span>
    <ChevronRight size={15} className="text-text-muted" />
  </button>
}
