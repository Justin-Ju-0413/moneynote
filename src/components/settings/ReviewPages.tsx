import { useState } from 'react'
import type { LLMConfig } from '@/llm/types'
import { fallbackCategory, type DocumentPage, type ReviewRow } from '@/utils/importReview'
import { fingerprintFile, type ReviewSession } from '@/db/repos/imports'
import { Button } from '@/components/ui/Button'

export function ReviewPages({ draft, config, busy, setBusy, update }: {
  draft: ReviewSession
  config?: LLMConfig
  busy: boolean
  setBusy: (value: boolean) => void
  update: (change: (rows: ReviewRow[]) => ReviewRow[]) => void
}) {
  const [pages, setPages] = useState(draft.pages)
  const [selected, setSelected] = useState<number[]>([])
  const [message, setMessage] = useState('')

  async function run(work: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try { await work() }
    catch { setMessage('识别未完成，原结果已保留，可继续手动核对。') }
    finally { setBusy(false) }
  }

  async function attach(file: File) {
    if (await fingerprintFile(file) !== draft.fileHash) {
      setMessage('文件与草稿不匹配，请选择最初导入的文件。')
      return
    }
    const { readDocument } = await import('@/utils/documentImport')
    const result = await readDocument(file, setMessage, true)
    setPages(result.pages)
    setMessage('已载入原页，保留了你的核对进度。')
  }

  function append(found: ReviewRow[], page?: DocumentPage) {
    const incoming = found.map(row => ({ ...row, rowId: crypto.randomUUID(), category: fallbackCategory(row.type) }))
    update(old => {
      const kept = page ? old.filter(row => !(row.location.startsWith(`第 ${page.number} 页 ·`) &&
        row.reason === 'empty' && !row.decision && !row.amount && !row.note && !row.date && !row.type)) : old
      return [...kept, ...incoming]
    })
  }

  async function recognizeSelected() {
    if (!config?.enabled || !selected.length || !pages) return
    const chosen = pages.filter(p => selected.includes(p.number))
    setSelected([])
    const { recognizeWithModel } = await import('@/utils/documentImport')
    const suggestions = await recognizeWithModel(config, chosen)
    append(suggestions)
    setMessage('AI 候选已列入待核对，可与原页比较后保留或跳过。')
  }

  if (!draft.pageCount) return null
  return <div className="space-y-2 rounded-button bg-primary-50/60 p-3">
    <p className="text-xs text-text-muted">原图仅在本次打开时可见。在线识别仅发送你勾选并确认的页面。</p>
    {!pages && <label className="block">重新选择原文件查看原页
      <input aria-label="重新选择原文件" className="block w-full py-2" type="file" disabled={busy}
        accept=".pdf,.png,.jpg,.jpeg" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void run(() => attach(file))
        }} />
    </label>}
    {pages?.map(page => <details key={page.number} className="space-y-2">
      <summary className="cursor-pointer py-1">查看第 {page.number} 页原图</summary>
      <img src={page.image} alt={`第 ${page.number} 页`} className="w-full" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(async () => {
          const { retryPage } = await import('@/utils/documentImport')
          append(await retryPage(page), page)
          setMessage('本地识别已完成，原有修改已保留。')
        })}>重新识别此页</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => append([{
          location: `第 ${page.number} 页（手工）`, date: '', type: '', amount: '', note: '', original: '', reason: 'document',
        }])}>手工补一笔</Button>
      </div>
      {config?.enabled && <label className="block"><input type="checkbox" disabled={busy} checked={selected.includes(page.number)}
        onChange={e => setSelected(e.target.checked ? [...selected, page.number] : selected.filter(n => n !== page.number))} /> 选此页供在线识别</label>}
    </details>)}
    {config?.enabled && selected.length > 0 && <Button className="break-all" disabled={busy} onClick={() => run(recognizeSelected)}>
      确认将第 {selected.join('、')} 页发送至 {config.endpoint}（{config.model}）</Button>}
    {message && <p role="status">{message}</p>}
  </div>
}
