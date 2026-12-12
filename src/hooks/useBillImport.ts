import type { ReviewLine, ReviewRow } from '@/utils/importReview'
import { commitDraft, findDraft, fingerprintFile, startDraft } from '@/db/repos/imports'
import type { ReviewSession } from '@/db/repos/imports'
import type { ImportBatch } from '@/db/types'
import { useState, useRef, type RefObject } from 'react'
import { useToast } from '@/components/ui/toast-context'
import { useBillTemplateLearning } from '@/hooks/useBillTemplateLearning'
import type { BillTemplate, ColumnMapping } from '@/db/types'
import { parseBillFile, SOURCE_LABELS } from '@/utils/import'
import type { ParseResult } from '@/utils/import'
import { classifyBillRows } from '@/utils/billClassifier'
import { getAllTemplates } from '@/bill-analyzer/templateMatcher'

export type ReviewDecision = { revision: number; lines: ReviewLine[] } | null

interface UseBillImportOptions {
  review: (draft: ReviewSession) => Promise<ReviewDecision>
  /** 隐藏文件选择器的 ref：由调用方创建并直接挂到 <input>，ref 不经返回对象传播（react-hooks/refs） */
  fileInputRef: RefObject<HTMLInputElement | null>
}

/**
 * 账单导入流程：文件选择 → 解析（含模板学习桥接）→ 分类 → 批量写入 → 结果详情。
 * 学习桥接：解析器请求学习时挂起 Promise，用户在 ColumnMappingDialog 确认后 resolve。
 */
export function useBillImport({ review, fileInputRef }: UseBillImportOptions) {
  const { showToast } = useToast()
  const learning = useBillTemplateLearning()
  const [isImporting, setIsImporting] = useState(false)
  const [importProgress, setImportProgress] = useState('')
  const [importResult, setImportResult] = useState<ImportBatch | null>(null)
  const resolveCallbackRef = useRef<((template: BillTemplate | null) => void) | null>(null)

  const handleImportClick = () => {
    fileInputRef.current?.click()
  }

  const reviewDraft = async (draft: ReviewSession) => {
    setImportProgress('等待核对')
    const decision = await review(draft)
    if (!decision) return
    setImportProgress('写入数据库...')
    const batch = await commitDraft(draft.id, decision.revision, decision.lines)
    setImportResult(batch)
    showToast(`${batch.sourceName} 导入完成，新增 ${batch.imported} 笔`, 'success')
  }

  const run = async (action: () => Promise<void>) => {
    setIsImporting(true)
    setImportProgress('解析文件...')
    try {
      await action()
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导入失败'
      if (!(err instanceof DOMException && err.name === 'AbortError')) showToast(msg, 'error')
    } finally {
      setIsImporting(false)
      setImportProgress('')
    }
  }

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || isImporting) return
    e.target.value = ''

    await run(async () => {
      const fileHash = await fingerprintFile(file)
      const previous = await findDraft(fileHash)
      if (previous) {
        const pages = previous.pageCount
          ? (await (await import('@/utils/documentImport')).readDocument(file, setImportProgress, true)).pages
          : undefined
        return reviewDraft({ ...previous, pages })
      }
      const documentFile = /\.(pdf|png|jpe?g)$/i.test(file.name)
      const documentDraft = documentFile
        ? await (await import('@/utils/documentImport')).readDocument(file, setImportProgress) : undefined
      const parseResult: ParseResult = documentDraft ? { source: /\.pdf$/i.test(file.name) ? 'PDF 账单' : '图片账单', rows: [], totalRows: 0 } : await parseBillFile(file, {
        onLearnRequest: async (ctx) => {
          learning.startLearning(file, ctx)
          return new Promise<BillTemplate | null>((resolve) => {
            resolveCallbackRef.current = resolve
          })
        },
      })

      if (parseResult.rows.length === 0 && !parseResult.issues?.length && !documentDraft) {
        showToast('文件中没有可导入的记录', 'info')
        return
      }

      // 查找匹配的模板
      let matchedTemplate: BillTemplate | undefined
      if (parseResult.templateId) {
        const templates = await getAllTemplates()
        matchedTemplate = templates.find(t => t.id === parseResult.templateId)
      }

      // 2. 分类映射
      setImportProgress(`本地分类中 (0/${parseResult.rows.length})`)
      const classifyResult = await classifyBillRows(parseResult.rows, {
        llmEnabled: false,
        template: matchedTemplate,
        onProgress: (p) => {
          const label = p.phase === 'llm_batch' ? 'AI 批量分类中' : '本地分类中'
          setImportProgress(`${label} (${p.current}/${p.total})`)
        },
      })

      if (classifyResult.transactions.length === 0 && !parseResult.issues?.length && !classifyResult.issues?.length && !documentDraft) {
        showToast('所有记录均被过滤，无可导入数据', 'info')
        return
      }

      // 3. 核对草稿（提交时重新查重）
      const rows: ReviewRow[] = classifyResult.transactions.map((tx, index) => ({
        transaction: tx, date: tx.date, type: tx.type, amount: String(tx.amount), note: tx.note || '',
        location: classifyResult.locations?.[index] || `第 ${index + 1} 行`, original: tx.rawInput || '', reason: '',
      }))
      rows.push(...parseResult.issues || [], ...classifyResult.issues || [])
      const source = SOURCE_LABELS[parseResult.source] || matchedTemplate?.name || parseResult.source
      const draft = await startDraft(fileHash, source, documentDraft || { rows })
      await reviewDraft(draft)
    })
  }

  // 学习回调：用户在 ColumnMappingDialog 中确认
  const handleLearningConfirm = async (name: string, mappings: ColumnMapping[]) => {
    const template = await learning.confirm(name, mappings)
    if (resolveCallbackRef.current) {
      resolveCallbackRef.current(template)
      resolveCallbackRef.current = null
    }
    learning.reset()
  }

  const handleLearningCancel = () => {
    if (resolveCallbackRef.current) {
      resolveCallbackRef.current(null)
      resolveCallbackRef.current = null
    }
    learning.cancel()
  }

  return {
    isImporting,
    importProgress,
    importResult,
    learning,
    openFilePicker: handleImportClick,
    resume: (draft: ReviewSession) => run(() => reviewDraft(draft)),
    onFileSelected: handleFileSelected,
    learningConfirm: handleLearningConfirm,
    learningCancel: handleLearningCancel,
    clearResult: () => setImportResult(null),
  }
}
