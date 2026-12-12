import { useRef, useState, type ReactNode } from 'react'
import { FileUp } from 'lucide-react'
import { useBillImport, type ReviewDecision } from '@/hooks/useBillImport'
import type { ReviewSession } from '@/db/repos/imports'
import { useLLMSettings } from '@/hooks/useLLMSettings'
import { ImportReviewDialog } from './ImportReviewDialog'
import { ImportResultDialog } from './ImportResultDialog'
import { ColumnMappingDialog } from '@/components/input/ColumnMappingDialog'

export function ImportFlow({ children }: { children?: (flow: ReturnType<typeof useBillImport>) => ReactNode }) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { config } = useLLMSettings()
  const [review, setReview] = useState<{ draft: ReviewSession; finish: (value: ReviewDecision) => void } | null>(null)
  const flow = useBillImport({ fileInputRef, review: draft => new Promise(finish => setReview({ draft, finish })) })
  return <>
    <input ref={fileInputRef} type="file" hidden aria-label="选择账单文件" accept=".csv,.xlsx,.pdf,.png,.jpg,.jpeg" onChange={flow.onFileSelected} />
    {children ? children(flow) : <button className="import-button" aria-label="导入账单" disabled={flow.isImporting} onClick={flow.openFilePicker}>
      <FileUp size={18} />导入<span className="hidden sm:inline">账单</span>
    </button>}
    {flow.isImporting && !review && <div role="status" className="fixed z-30 bottom-24 left-1/2 -translate-x-1/2 rounded-button bg-code-bg px-4 py-3 text-sm text-code-text">{flow.importProgress}</div>}
    {review && <ImportReviewDialog draft={review.draft} config={config ?? undefined} onFinish={result => { review.finish(result); setReview(null) }} />}
    {flow.importResult && <ImportResultDialog result={flow.importResult} onClose={flow.clearResult} />}
    <ColumnMappingDialog open={flow.learning.state.phase === 'confirming'}
      context={flow.learning.state.phase === 'confirming' ? flow.learning.state.context : null}
      onConfirm={flow.learningConfirm} onCancel={flow.learningCancel} />
  </>
}
