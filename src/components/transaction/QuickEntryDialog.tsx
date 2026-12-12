import { useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Dialog } from '@/components/ui/Dialog'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { useToast } from '@/components/ui/toast-context'
import { useCategories } from '@/hooks/useCategories'
import { entryFromTransaction, saveQuickEntry, type QuickEntry } from '@/db/repos/daily'
import { parseMoney } from '@/utils/ledger'
import { formatAmountSigned } from '@/utils/format'
import type { Transaction } from '@/db/types'

interface Props {
  today: string
  recent: Transaction[]
  repeat?: Transaction
  onClose: () => void
}

const field = 'w-full min-w-0 rounded-input border border-primary-300/70 bg-bg px-3 py-2.5 text-sm text-text'

export function QuickEntryDialog({ today, recent, repeat, onClose }: Props) {
  const { expenseCategories, incomeCategories, getInfo } = useCategories()
  const { showToast } = useToast()
  const [entry, setEntry] = useState<QuickEntry>(() => repeat ? entryFromTransaction(repeat, today) :
    { type: 'expense', category: 'other', amount: '', date: today, note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const amountRef = useRef<HTMLInputElement>(null)
  const categories = entry.type === 'income' ? incomeCategories : expenseCategories
  const choices = recent.filter((tx, i) => recent.findIndex(item =>
    item.category === tx.category && item.type === tx.type && item.note === tx.note) === i).slice(0, 3)
  const amount = parseMoney(entry.amount)
  const valid = !!amount && !!entry.date && categories.some(c => c.id === entry.category)

  function edit(patch: Partial<QuickEntry>) {
    setError('')
    setEntry(old => ({ ...old, ...patch }))
  }

  async function save() {
    if (!valid || !amount || saving.current) return
    saving.current = true
    setBusy(true)
    try {
      await saveQuickEntry(entry)
      showToast('已入账 ' + formatAmountSigned(amount, entry.type), 'success')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败，请重试')
      setBusy(false)
      saving.current = false
    }
  }

  return <Dialog open title="快速记账" onClose={() => { if (!saving.current) onClose() }}>
    <form onSubmit={e => { e.preventDefault(); void save() }}>
      <fieldset className="min-w-0 space-y-4" disabled={busy}>
        <div className="flex rounded-button bg-primary-100/60 p-1">
          {(['expense', 'income'] as const).map(type => <button key={type} type="button" aria-pressed={entry.type === type}
            className={`flex-1 rounded-lg py-2 text-sm font-medium ${entry.type === type ? 'bg-primary-600 text-on-primary' : 'text-text-muted'}`}
            onClick={() => { if (entry.type !== type) edit({ type, category: type === 'income' ? 'income_other' : 'other' }) }}>
            {type === 'expense' ? '支出' : '收入'}
          </button>)}
        </div>
        <label className="flex items-center gap-3 border-b border-primary-300 pb-2 text-3xl font-heading text-heading">
          ¥<input aria-label="记账金额" placeholder="0.00" type="text" inputMode="decimal" className="min-w-0 flex-1 bg-transparent outline-none tabular-nums"
            value={entry.amount} onChange={e => edit({ amount: e.target.value })} ref={amountRef} />
        </label>
        {entry.amount && !amount && <p role="alert" className="text-xs text-danger">金额必须大于零，最多保留两位小数</p>}
        <div className="grid grid-cols-4 gap-1.5">
          {categories.map(c => <button key={c.id} type="button" aria-label={c.name} aria-pressed={entry.category === c.id}
            className={`flex min-w-0 flex-col items-center gap-1 rounded-button border p-2 text-xs ${entry.category === c.id
              ? 'border-primary-400 bg-primary-100 text-accent' : 'border-transparent text-text-secondary hover:bg-primary-50'}`}
            onClick={() => edit({ category: c.id })}>
            <CategoryIcon category={c.id} size="sm" /><span className="w-full truncate">{c.name}</span>
          </button>)}
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_10rem]">
          <input className={field} aria-label="记账备注" placeholder="备注（选填）" value={entry.note} onChange={e => edit({ note: e.target.value })} />
          <input className={field} aria-label="记账日期" type="date" value={entry.date} onChange={e => edit({ date: e.target.value })} />
        </div>
        {choices.length > 0 && <div>
          <p className="mb-1 flex items-center gap-1.5 text-xs text-text-muted"><RotateCcw size={13} />再记一笔 · 日期默认今天</p>
          {choices.map(tx => <button key={tx.id} type="button" onClick={() => {
            edit(entryFromTransaction(tx, today))
            amountRef.current?.select()
          }} className="flex w-full items-center gap-2 py-2 text-left text-sm hover:text-accent">
            <CategoryIcon category={tx.category} size="sm" />
            <span className="flex-1 truncate">{tx.note || getInfo(tx.category).name}</span>
            <span className="shrink-0 font-medium tabular-nums">{formatAmountSigned(tx.amount, tx.type)}</span>
          </button>)}
        </div>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="sticky bottom-0 flex gap-2 bg-bg pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>取消</Button>
          <Button type="submit" className="flex-1" disabled={!valid}>{busy ? '保存中…' : '确认入账'}</Button>
        </div>
      </fieldset>
    </form>
  </Dialog>
}
