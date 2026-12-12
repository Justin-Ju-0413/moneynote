import type { DocumentPage, ImportDraft, ReviewRow } from './importReview'
import type { LLMConfig } from '@/llm/types'
import { llmChat } from '@/llm/client'

const base = import.meta.env.BASE_URL + 'recognition/'
const datePattern = /\b(\d{4})[-年/.](\d{1,2})[-月/.](\d{1,2})日?/
const moneyPattern = /(?:[¥￥]\s*|[+-]\s*)\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*\.\d{2}\b/g
export function pageRows(text: string, page: number, trustedText = false): ReviewRow[] {
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const starts = lines.map((line, i) => datePattern.test(line) ? i : -1).filter(i => i >= 0)
  const blocks = starts.length > 1 ? starts.map((start, i) => lines.slice(start, starts[i + 1]).join(' ')) : [lines.join(' ')]
  return blocks.map((original, index) => {
    const date = original.match(datePattern)
    const amounts = original.replace(datePattern, '').match(moneyPattern) || []
    const income = /收入|收款|退款|credit|received/i.test(original)
    const expense = /支出|付款|支付成功|debit|paid/i.test(original)
    const signed = amounts.length === 1 ? amounts[0].trim() : ''
    const type = income !== expense ? (income ? 'income' : 'expense') : (/^\+/.test(signed) ? 'income' : /^-/.test(signed) ? 'expense' : '')
    return { location: `第 ${page} 页 · ${index + 1}`, original, reason: trustedText && date && signed && type ? '' : date || amounts.length ? 'document' : 'empty',
      date: date ? `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}` : '',
      amount: signed.replace(/[¥￥,+\s-]/g, ''), type, note: date && signed ? original.replace(datePattern, '').replace(moneyPattern, '')
        .replace(/\d[\d -]{5,}\d/g, '…').replace(/\s+/g, ' ').trim().slice(0, 48) : '' }
  })
}

async function ocrWorker() {
  const { createWorker } = await import('tesseract.js')
  return createWorker(['chi_sim', 'eng'], 1, {
    workerPath: base + 'worker.min.js', corePath: base, langPath: base, workerBlobURL: false,
  })
}
export async function retryPage(page: DocumentPage) {
  const worker = await ocrWorker()
  try { return pageRows((await worker.recognize(page.image)).data.text, page.number) }
  finally { await worker.terminate() }
}

export async function readDocument(file: File, progress: (message: string) => void, imagesOnly = false): Promise<ImportDraft> {
  if (file.size > 32 * 1024 * 1024) throw new Error('请将文件拆分为每份 32 MB 以内再导入')
  const pages: DocumentPage[] = []
  const rows: ReviewRow[] = []
  let worker: Awaited<ReturnType<typeof ocrWorker>> | undefined
  async function addPage(image: string, number: number, text: string) {
    pages.push({ number, image })
    if (imagesOnly) return
    const trustedText = !!text.trim()
    if (!trustedText) {
      progress(`正在本机识别第 ${number} 页`)
      try {
        worker ??= await ocrWorker()
        text = (await worker.recognize(image)).data.text
      } catch { text = '' } // The original page remains available for a manual entry or retry.
    }
    rows.push(...pageRows(text, number, trustedText))
  }
  try {
    if (file.name.toLowerCase().endsWith('.pdf')) {
      const pdfjs = await import('pdfjs-dist')
      pdfjs.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs'
      const task = pdfjs.getDocument({ data: await file.arrayBuffer() })
      try {
        const pdf = await task.promise
        if (pdf.numPages > 80) throw new Error('请将 PDF 分成每份至多 80 页再导入')
        for (let number = 1; number <= pdf.numPages; number++) {
          progress(`正在读取 PDF 第 ${number}/${pdf.numPages} 页`)
          const page = await pdf.getPage(number)
          const text = imagesOnly ? { items: [] } : await page.getTextContent()
          const plain = text.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('')
          const original = page.getViewport({ scale: 1 })
          const viewport = page.getViewport({ scale: Math.min(2, 1800 / Math.max(original.width, original.height)) })
          const canvas = document.createElement('canvas')
          canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height)
          await page.render({ canvas, viewport }).promise
          await addPage(canvas.toDataURL('image/jpeg', .85), number, /\d/.test(plain) ? plain : '')
          canvas.width = canvas.height = 0
          page.cleanup()
        }
      } finally { await task.destroy() }
    } else {
      const image = await createImageBitmap(file)
      try {
        const scale = Math.min(1, 2400 / Math.max(image.width, image.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(image.width * scale))
        canvas.height = Math.max(1, Math.round(image.height * scale))
        const context = canvas.getContext('2d')!
        context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height)
        context.drawImage(image, 0, 0, canvas.width, canvas.height)
        await addPage(canvas.toDataURL('image/jpeg', .9), 1, '')
      } finally { image.close() }
    }
    return { rows, pages }
  } finally { await worker?.terminate() }
}

export async function recognizeWithModel(config: LLMConfig, pages: DocumentPage[]): Promise<ReviewRow[]> {
  const rows: ReviewRow[] = []
  for (const page of pages) {
    const result = await llmChat(config, { maxTokens: 3000, messages: [
      { role: 'system', content: 'Extract ledger entries from the supplied page. Return only a JSON array of objects with date (YYYY-MM-DD), amount (positive), type (income or expense), note. Leave uncertain fields empty.' },
      { role: 'user', content: [{ type: 'image_url', image_url: { url: page.image } }] },
    ] })
    const entries: unknown = JSON.parse((result.content || '').replace(/^\s*```(?:json)?|```\s*$/g, ''))
    if (!Array.isArray(entries) || !entries.length) throw new Error('未返回候选流水')
    for (const [index, entry] of entries.entries()) {
      if (!entry || typeof entry !== 'object') throw new Error('识别结果格式错误')
      const field = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value) : ''
      const label = entries.length === 1 ? 'AI' : `AI ${index + 1}`
      rows.push({ location: `第 ${page.number} 页 · ${label}`, original: field(entry.note), reason: 'document',
        date: field(entry.date), type: field(entry.type), amount: field(entry.amount), note: field(entry.note) })
    }
  }
  return rows
}
