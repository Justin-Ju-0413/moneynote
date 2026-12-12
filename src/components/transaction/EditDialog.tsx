import { RefundLinks } from './RefundMatch'
import { parseMoney } from '@/utils/ledger'
import { useState } from 'react'
import type { Transaction } from '@/db/types'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { useCategories } from '@/hooks/useCategories'

interface EditDialogProps {
  transaction: Transaction | null
  open: boolean
  onClose: () => void
  onSave: (id: number, data: Partial<Transaction>) => Promise<void>
  onDelete: (id: number) => Promise<void>
}

export function EditDialog({ transaction, open, onClose, onSave, onDelete }: EditDialogProps) {
  const { expenseCategories, incomeCategories } = useCategories()
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [category, setCategory] = useState('')
  const [date, setDate] = useState('')
  const [type, setType] = useState<'expense' | 'income'>('expense')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [syncKey, setSyncKey] = useState('')

  // 分类按当前编辑的 type 过滤(可切换):支出选支出分类、收入选收入分类
  const cats = type === 'income' ? incomeCategories : expenseCategories

  // transaction/open 变化时同步表单（render 期调整状态，避免 effect 级联渲染）
  const nextSyncKey = transaction ? `${transaction.id ?? 'new'}|${open}` : `|${open}`
  if (nextSyncKey !== syncKey) {
    setSyncKey(nextSyncKey)
    if (transaction && open) {
      setError('')
      setDeleting(false)
      setAmount(transaction.amount.toString())
      setNote(transaction.note || '')
      setCategory(transaction.category)
      setDate(transaction.date)
      setType(transaction.type)
    }
  }

  // 切收支类型:重置为该类型的第一个分类,避免 category 与 type 不匹配
  const handleTypeChange = (t: 'expense' | 'income') => {
    setType(t)
    const newCats = t === 'income' ? incomeCategories : expenseCategories
    setCategory(newCats[0]?.id ?? '')
  }

  const submit = async (remove = false) => {
    if (busy || !transaction) return
    if (remove && !deleting) { setDeleting(true); return }
    const value = parseMoney(amount)
    if (!remove && (!value || !date)) return setError('请填写有效日期和正数金额，最多两位小数')
    setBusy(true)
    try {
      if (remove) await onDelete(transaction.id!)
      else await onSave(transaction.id!, { amount: value!, note: note.trim(), category, date, type })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试')
    } finally { setBusy(false) }
  }

  return (
    <Dialog open={open} onClose={() => { if (!busy) onClose() }} title="编辑记录">
      <fieldset className="min-w-0 space-y-5" disabled={busy}>
        {/* 收支类型(可切换,切类型时分类集跟着切换) */}
        <div>
          <label className="text-[11px] text-text-muted mb-1.5 block">类型</label>
          <div className="flex gap-1.5 rounded-button bg-primary-50/60 p-1">
            {(['expense', 'income'] as const).map((t) => (
              <button
                key={t}
                className={`flex-1 px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                  type === t ? 'bg-primary-600 text-on-primary shadow-sm' : 'text-text-muted hover:text-accent'
                }`}
                onClick={() => handleTypeChange(t)}
              >
                {t === 'expense' ? '支出' : '收入'}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="text-[11px] text-text-muted mb-1.5 block">金额</label>
          <input
            type="text" aria-label="编辑金额" inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full px-3 py-2.5 rounded-input border border-primary-300/70 bg-bg text-sm outline-none text-text"
          />
        </div>

        <div>
          <label className="text-[11px] text-text-muted mb-1.5 block">备注</label>
          <input
            type="text" aria-label="编辑备注"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full px-3 py-2.5 rounded-input border border-primary-300/70 bg-bg text-sm outline-none text-text"
          />
        </div>

        <div>
          <label className="text-[11px] text-text-muted mb-1.5 block">日期</label>
          <input
            type="date" aria-label="编辑日期"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full px-3 py-2.5 rounded-input border border-primary-300/70 bg-bg text-sm outline-none text-text"
          />
        </div>

        <div>
          <label className="text-[11px] text-text-muted mb-2 block">分类</label>
          <div className="grid grid-cols-4 md:grid-cols-5 gap-2">
            {cats.map((c) => (
              <button
                key={c.id}
                className={`flex flex-col items-center gap-1 p-2 min-h-11 min-w-11 rounded-button transition-colors ${
                  category === c.id ? 'bg-primary-100/50 border border-primary-400' : 'border border-transparent hover:bg-primary-50/30'
                }`}
                onClick={() => setCategory(c.id)}
              >
                <CategoryIcon category={c.id} size="sm" />
                <span className="text-[10px] text-text-secondary">{c.name}</span>
              </button>
            ))}
          </div>
        </div>

        {transaction && <RefundLinks tx={transaction} />}
        {error && <p role="alert" className="text-danger text-sm">{error}</p>}
        {deleting && <p className="text-danger text-sm">确定删除这笔交易？</p>}
        <div className="flex gap-2 pt-2">
          <Button variant="danger" onClick={() => submit(true)} className="flex-1">{deleting ? '确认删除' : '删除'}</Button>
          <Button onClick={() => deleting ? setDeleting(false) : submit()} className="flex-1">{deleting ? '取消' : '保存'}</Button>
        </div>
      </fieldset>
    </Dialog>
  )
}
