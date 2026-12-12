import { createContext, useContext } from 'react'
import type { Transaction } from '@/db/types'
import type { useReviewCount } from '@/hooks/useReviewCount'

interface LedgerContextValue {
  today: string
  month: string
  hidden: boolean
  enter: (tx?: Transaction) => void
  toggle: () => void
  counts: ReturnType<typeof useReviewCount>
}

export const LedgerContext = createContext<LedgerContextValue | null>(null)
export function useLedger() {
  const state = useContext(LedgerContext)
  if (!state) throw new Error('缺少账本上下文')
  return state
}
