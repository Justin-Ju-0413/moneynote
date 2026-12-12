import { useState } from 'react'
import { useChat } from '@/hooks/useChat'
import { useTransactions } from '@/hooks/useTransactions'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { ChatMessageList } from '@/components/chat/ChatMessageList'
import { ChatInput } from '@/components/chat/ChatInput'
import { Link } from 'react-router-dom'
import { FileText, Plus } from 'lucide-react'
import { QuickEntryDialog } from '@/components/transaction/QuickEntryDialog'
import { useToday } from '@/hooks/useToday'
import { Button } from '@/components/ui/Button'
import { historyUrl, monthRange } from '@/utils/ledger'
import { formatAmount, formatAmountSigned, formatDate } from '@/utils/format'
import { CategoryIcon } from '@/components/ui/CategoryIcon'
import { useCategories } from '@/hooks/useCategories'
import type { Transaction } from '@/db/types'

export function HomePage() {
  const { messages, sending, sendMessage, confirmCard, cancelCard, clearMessages, aiEnabled } = useChat()
  const today = useToday()
  const [start, end] = monthRange(today)
  const { todayExpense, monthExpense, monthIncome, recentTransactions } = useTransactions(today)
  const { getInfo } = useCategories()
  const [quick, setQuick] = useState<{ repeat?: Transaction } | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  return (
    <div className="flex flex-col h-[calc(100dvh-5rem)] lg:h-[calc(100dvh-2rem)]">
      {/* 精简头部 + 收支摘要 */}
      <div className="px-5 pt-5 pb-3 md:px-8 lg:px-10">
        <div className="flex items-center justify-between">
          <h1 className="font-heading text-lg text-text">记账</h1>
          <div className="flex items-center gap-4">
            <Link to={'/stats?report=' + today.slice(0, 7)} className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-accent">
              <FileText size={15} />本月报告
            </Link>
            {messages.length > 0 && (
              <button onClick={() => setConfirmClear(true)} className="shrink-0 text-xs text-text-muted hover:text-accent">清空</button>
            )}
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 divide-x divide-primary-200 rounded-card bg-bg py-3 shadow-card blue-border">
          {[
            { label: '今日支出', value: todayExpense, link: historyUrl(today, today, 'expense') },
            { label: '本月支出', value: monthExpense, link: historyUrl(start, end, 'expense') },
            { label: '本月收入', value: monthIncome, link: historyUrl(start, end, 'income') },
          ].map(item => <Link key={item.label} to={item.link} className="min-w-0 px-2 text-center hover:bg-primary-50">
            <span className="text-xs text-text-muted">{item.label}</span>
            <span className={`mt-1 block break-all font-heading text-base tabular-nums md:text-xl ${item.label === '本月收入' ? 'text-income' : 'text-expense'}`}>{formatAmount(item.value)}</span>
          </Link>)}
        </div>
      </div>

      {/* 消息流 */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 md:px-8 lg:px-10">
        {!messages.length && recentTransactions.length > 0 ? (
          <section aria-label="最近交易" className="pt-3">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-medium text-heading">最近交易</h2>
              <Link to="/history" className="py-1 text-xs text-accent">全部明细 →</Link>
            </div>
            <div className="divide-y divide-primary-200/70">
              {recentTransactions.slice(0, 5).map(tx => <div className="flex items-center gap-3 py-3" key={tx.id}>
                <CategoryIcon category={tx.category} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{getInfo(tx.category).name}</p>
                  <p className="mt-0.5 text-xs text-text-muted">{formatDate(tx.date)}</p>
                </div>
                <span className={`text-sm font-medium tabular-nums ${tx.type === 'income' ? 'text-income' : 'text-expense'}`}>
                  {formatAmountSigned(tx.amount, tx.type)}
                </span>
                <Button size="sm" variant="secondary" onClick={() => setQuick({ repeat: tx })}>再记</Button>
              </div>)}
            </div>
          </section>
        ) : (
          <ChatMessageList messages={messages} sending={sending} onConfirm={confirmCard} onCancel={cancelCard} aiEnabled={aiEnabled} />
        )}
      </div>

      {/* 输入框 */}
      <div className="flex items-end gap-2 px-5 pb-3 md:px-8 lg:px-10">
        <Button variant="secondary" onClick={() => setQuick({})} className="flex h-[54px] shrink-0 items-center justify-center gap-1 !px-3" aria-label="快速记账">
          <Plus size={18} strokeWidth={2.25} /><span className="hidden sm:inline">快速记账</span><span className="text-xs sm:hidden">快记</span>
        </Button>
        <div className="min-w-0 flex-1"><ChatInput onSend={sendMessage} sending={sending} /></div>
      </div>
      {quick && <QuickEntryDialog today={today} repeat={quick.repeat} recent={recentTransactions} onClose={() => setQuick(null)} />}

      <ConfirmDialog
        open={confirmClear}
        title="清空对话"
        message="清空全部对话记录？"
        confirmText="清空"
        danger
        onConfirm={() => { clearMessages(); setConfirmClear(false) }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  )
}
