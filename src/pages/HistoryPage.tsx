import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import { useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { PageHeader } from '@/components/layout/PageHeader'
import { LedgerBrowser } from '@/components/transaction/LedgerBrowser'
import { EditDialog } from '@/components/transaction/EditDialog'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { useDedup } from '@/hooks/useDedup'
import { useToast } from '@/components/ui/toast-context'
import { restoreEntry } from '@/db/repos/commands'
import { recordLearning } from '@/nlp/learningRules'
import { formatAmountSigned } from '@/utils/format'
import { updateTransaction, deleteTransaction } from '@/db/repos/transactions'
import * as log from '@/utils/log'
import type { Transaction, DedupRecord } from '@/db/types'

export function HistoryPage() {
  const [editTransaction, setEditTransaction] = useState<Transaction | null>(null)
  const [params, setParams] = useSearchParams()
  const openId = Number(params.get('edit'))
  const selected = useLiveQuery(() => openId ? db.transactions.get(openId) : undefined, [openId])
  const [loaded, setLoaded] = useState(0)
  if (selected?.id === openId && loaded !== openId) {
    setEditTransaction(selected)
    setLoaded(openId)
  }
  const [showDedup, setShowDedup] = useState(params.has('dedup'))
  const [merge,setMerge] = useState<{ record: DedupRecord; action:'MERGE_KEEP_A'|'MERGE_KEEP_B'; message:string }>()
  const [dedupBusy, setDedupBusy] = useState(false)
  const { showToast } = useToast()
  const { pendingRecords, txMap, detect, handleDuplicate } = useDedup()

  const undo = (tx: Transaction) => ({ label: '撤销', onClick: async () => {
    try { await restoreEntry(tx) } catch { showToast('记录已变化，无法恢复', 'error') }
  } })

  const handleDetect = async () => {
    setDedupBusy(true)
    try {
    const count = await detect()
    showToast(count > 0 ? `发现 ${count} 组疑似重复` : '未发现疑似重复', count > 0 ? 'success' : 'info')
    } catch { showToast('检测失败，请重试','error') }
    finally { setDedupBusy(false) }
  }

  const handleDedupAction = async (record: DedupRecord, action: 'MERGE_KEEP_A' | 'MERGE_KEEP_B' | 'IGNORE') => {
    let deleted
    try { deleted = await handleDuplicate(record, action) }
    catch { showToast('记录已变化或无法合并，请重新检测', 'error'); return }
    showToast(
      action === 'IGNORE' ? '已忽略' : '已合并',
      'success',
      deleted ? undo(deleted) : undefined,
    )
  }

  const handleSave = async (id: number, data: Partial<Transaction>) => {
    const old = editTransaction
    await updateTransaction(id, data, old!)
    // 学习：用户改分类（category 变化且有效）沉淀为 manual 规则（失败仅告警，不得阻断保存）
    if (old && data.category && data.category !== old.category) {
      const merchant = (data.note ?? old.note ?? '') || old.rawInput || ''
      if (merchant.trim()) {
        try {
          await recordLearning(merchant, data.category, 'manual', 1)
        } catch (err) {
          log.warn('学习规则写入失败（改分类）', err)
        }
      }
    }
    showToast('已更新')
  }

  const handleDelete = async (id: number) => {
    const tx = editTransaction
    await deleteTransaction(id, tx!)
    showToast('已删除', 'success', tx ? undo(tx) : undefined)
    setEditTransaction(null)
  }

  return (
    <div>
      <PageHeader title="明细" subtitle="全部交易记录" />
      <div className="px-5 space-y-4 md:px-8 md:space-y-5 lg:px-10 lg:space-y-6">
        <LedgerBrowser onEdit={tx => { void db.transactions.get(tx.id!).then(row => setEditTransaction(row ?? null)) }} onDedup={() => setShowDedup(true)} pending={pendingRecords.length} />
      </div>

      <EditDialog
        transaction={editTransaction}
        open={!!editTransaction}
        onClose={() => {
          setEditTransaction(null)
          if (openId) { const next = new URLSearchParams(params); next.delete('edit'); setParams(next, { replace: true }) }
        }}
        onSave={handleSave}
        onDelete={handleDelete}
      />

      {/* 查重审核弹窗 */}
      <Dialog open={showDedup} onClose={() => setShowDedup(false)} title="查重审核">
        <div className="space-y-3">
          {pendingRecords.length === 0 ? (
            <p className="text-xs text-text-muted text-center py-6">
              {dedupBusy ? '检测中…' : '暂无疑似重复流水，可点击下方重新检测'}
            </p>
          ) : (
            pendingRecords.map((r) => {
              const a = txMap.get(r.entryAId)
              const b = txMap.get(r.entryBId)
              if (!a || !b) return null
              return (
                <div key={r.id} className="rounded-card border border-primary-200/40 p-3 space-y-2">
                  <p className="text-[11px] text-text-muted">相似度 {Math.round(r.similarity * 100)}%</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-button border border-primary-200/30 p-2">
                      <p className="text-[10px] text-text-muted font-mono">{a.date}</p>
                      <p className="text-[11px] text-text truncate">{a.note || '(无备注)'}</p>
                      <p className="text-xs font-heading tabular-nums text-text mt-0.5">{formatAmountSigned(a.amount, a.type)}</p>
                    </div>
                    <div className="rounded-button border border-primary-200/30 p-2">
                      <p className="text-[10px] text-text-muted font-mono">{b.date}</p>
                      <p className="text-[11px] text-text truncate">{b.note || '(无备注)'}</p>
                      <p className="text-xs font-heading tabular-nums text-text mt-0.5">{formatAmountSigned(b.amount, b.type)}</p>
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => setMerge({record:r, action:'MERGE_KEEP_A', message:'保留 A，删除 B「'+(b.note||b.category)+'」，移除 '+formatAmountSigned(b.amount,b.type)})} className="flex-1">保留A删B</Button>
                    <Button size="sm" variant="secondary" onClick={() => setMerge({record:r,action:'MERGE_KEEP_B',message:'保留 B，删除 A「'+(a.note||a.category)+'」，移除 '+formatAmountSigned(a.amount,a.type)})} className="flex-1">保留B删A</Button>
                    <Button size="sm" variant="ghost" onClick={() => handleDedupAction(r, 'IGNORE')} className="flex-1">忽略</Button>
                  </div>
                </div>
              )
            })
          )}

          <div className="flex gap-2 pt-2">
            <Button variant="secondary" onClick={handleDetect} disabled={dedupBusy} className="flex-1">
              {dedupBusy ? '检测中...' : '重新检测'}
            </Button>
            <Button variant="ghost" onClick={() => setShowDedup(false)} className="flex-1">关闭</Button>
          </div>
        </div>
      </Dialog>
      <ConfirmDialog open={!!merge} title="预览合并" message={merge?.message ?? ''} danger confirmText="确认合并"
        onCancel={()=>setMerge(undefined)} onConfirm={()=>{if(merge) void handleDedupAction(merge.record,merge.action); setMerge(undefined)}} />
    </div>
  )
}
