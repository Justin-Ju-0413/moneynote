import type { Transaction, BillTemplate } from '@/db/types'
import type { RawBillRow, RowIssue } from './import'
import { SOURCE_LABELS } from './import'
import type { LLMConfig } from '@/llm/types'
import { classifyWithChain } from '@/nlp/matchChain'
import { recordLearning } from '@/nlp/learningRules'
import { callLLMBatch } from '@/llm/service'
import { promptVersionKey } from '@/llm/promptVersion'
import { runPool, LLM_CONCURRENCY } from '@/utils/pool'
import { db } from '@/db'
import * as log from '@/utils/log'

export type ImportTransaction = Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'>

export interface ClassifyResult {
  issues?: RowIssue[]
  locations?: string[]
  transactions: ImportTransaction[]
  skippedCount: number
  skipReasons: Record<string, number>
  llmUsedCount: number
  llmFailedCount: number
  cacheHitCount: number
  learningCount: number
  llmErrorDetail?: string
}

export type ClassifyProgress = {
  phase: 'classifying' | 'llm_batch'
  current: number
  total: number
}

const BATCH_SIZE = 10
const CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000 // 90 天

// ── 缓存辅助函数 ──

async function lookupCache(merchant: string): Promise<{ category: string; confidence: number } | null> {
  try {
    const entry = await db.classificationCache.get(promptVersionKey(merchant, 'batch'))
    if (entry && Date.now() - entry.updatedAt < CACHE_TTL_MS) {
      return { category: entry.category, confidence: entry.confidence }
    }
  } catch (err) { log.warn('分类缓存读取失败,降级为未命中', err) }
  return null
}

async function writeCache(merchant: string, category: string, confidence: number): Promise<void> {
  try {
    await db.classificationCache.put({ merchant: promptVersionKey(merchant, 'batch'), category, confidence, updatedAt: Date.now() })
  } catch (err) { log.warn('分类缓存写入失败', err) }
}

// ── 主入口：三阶段分类 ──

export async function classifyBillRows(
  rows: RawBillRow[],
  options: { llmEnabled: boolean; llmConfig?: LLMConfig; onProgress?: (p: ClassifyProgress) => void; template?: BillTemplate }
): Promise<ClassifyResult> {
  const transactions: ImportTransaction[] = []
  const issues: RowIssue[] = []
  const locations: string[] = []
  const skipReasons: Record<string, number> = {}
  let skippedCount = 0
  let llmUsedCount = 0
  let llmFailedCount = 0
  let cacheHitCount = 0
  let learningCount = 0
  let llmErrorDetail: string | undefined

  // ── 阶段 1: 本地分类（支付宝映射 + 关键词匹配）──
  // 记录需要 LLM 分类的项：{ index, classifyText }
  const needsLLM: Array<{ index: number; classifyText: string }> = []

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]

    if (options.onProgress) {
      options.onProgress({ phase: 'classifying', current: i + 1, total: rows.length })
    }

    // 过滤检查
    const skip = shouldSkipRow(row, options.template)
    if (skip && skip !== 'refund') {
      issues.push({ location: row.location || `第 ${i + 1} 行`, original: Object.values(row.fields).join(' · '), reason: skip || '字段无效', filtered: !!skip, date: row.fields['交易时间'] || '', amount: row.fields['金额'] || '', type: '', note: row.fields['商品说明'] || '' })
      skippedCount++
      skipReasons[skip] = (skipReasons[skip] || 0) + 1
      continue
    }

    // 字段映射
    const tx = mapRowToTransaction(row, options.template)
    if (!tx) {
      issues.push({ location: row.location || `第 ${i + 1} 行`, original: Object.values(row.fields).join(' · '), reason: skip || '字段无效', filtered: !!skip, date: row.fields['交易时间'] || '', amount: row.fields['金额'] || '', type: '', note: row.fields['商品说明'] || '' })
      skippedCount++
      skipReasons['invalid'] = (skipReasons['invalid'] || 0) + 1
      continue
    }

    const classifyText = buildClassifyText(row, options.template)

    // 第一级：模板 sourceCategoryMap（来源方自带分类标签 → 内部分类，数据驱动，C6 单一真源）
    // 通用化：columnIndex → columnMappings 查 normalizedHeader → row.fields[header]（修复原死代码按列索引取值恒 undefined）
    const scm = options.template?.sourceCategoryMap
    if (scm && tx.category === 'other') {
      const header = options.template?.columnMappings.find((m) => m.columnIndex === scm.columnIndex)?.normalizedHeader
      const catVal = header ? row.fields[header] : ''
      if (catVal && scm.mapping[catVal]) {
        tx.category = scm.mapping[catVal]
      }
    }

    // 第二级：匹配链（学习规则 → 关键词自定义+内置；低置信度 → 标记需要 LLM）
    // 注：rule 命中恒为 high（matchChain 契约），confidence 非 low 即采用，无需再判 rule
    if (tx.category === 'other') {
      const chainResult = await classifyWithChain(classifyText, tx.type)
      if (chainResult.confidence !== 'low') {
        tx.category = chainResult.category
      } else {
        needsLLM.push({ index: transactions.length, classifyText })
      }
    }

    locations.push(row.location || `第 ${i + 1} 行`)
    transactions.push(tx)
  }

  // ── 阶段 2: 批量 LLM 分类（含缓存查询）──
  if (needsLLM.length > 0 && options.llmEnabled && options.llmConfig) {
    // 2a: 查缓存，将命中的直接应用
    const uncachedItems: Array<{ index: number; classifyText: string }> = []

    for (const item of needsLLM) {
      const cached = await lookupCache(item.classifyText)
      if (cached && cached.confidence >= 0.7) {
        transactions[item.index].category = cached.category
        cacheHitCount++
      } else {
        uncachedItems.push(item)
      }
    }

    // 2b: 未命中缓存的 → 按 BATCH_SIZE 分组批量调用 LLM（C2-a 并发池，结果按下标回写）
    if (uncachedItems.length > 0) {
      if (options.onProgress) {
        options.onProgress({ phase: 'llm_batch', current: 0, total: uncachedItems.length })
      }

      const batches: Array<{ items: Array<{ index: number; classifyText: string }> }> = []
      for (let batchStart = 0; batchStart < uncachedItems.length; batchStart += BATCH_SIZE) {
        batches.push({ items: uncachedItems.slice(batchStart, batchStart + BATCH_SIZE) })
      }

      let done = 0
      await runPool(batches, LLM_CONCURRENCY, async (batch) => {
        const texts = batch.items.map(b => b.classifyText)

        try {
          const batchResult = await callLLMBatch(options.llmConfig!, texts)

          if (batchResult.error) {
            llmErrorDetail = batchResult.error
            llmFailedCount += batch.items.length
          } else {
            for (let j = 0; j < batch.items.length; j++) {
              const r = batchResult.results[j]
              const item = batch.items[j]
              if (r && r.confidence >= 0.7) {
                transactions[item.index].category = r.category
                llmUsedCount++
                // 写入缓存
                await writeCache(item.classifyText, r.category, r.confidence)
                // LLM 高置信度结果沉淀为学习规则（失败仅告警，不得让整批计为失败）
                try {
                  await recordLearning(item.classifyText, r.category, 'llm', r.confidence)
                  learningCount++
                } catch (err) {
                  log.warn('学习规则写入失败（账单导入）', err)
                }
              } else {
                llmFailedCount++
              }
            }
          }
        } catch {
          llmFailedCount += batch.items.length
        }

        done++
        if (options.onProgress) {
          options.onProgress({
            phase: 'llm_batch',
            current: Math.min(done * BATCH_SIZE, uncachedItems.length),
            total: uncachedItems.length,
          })
        }
      })
    }
  }

  return { locations, issues, transactions, skippedCount, skipReasons, llmUsedCount, llmFailedCount, cacheHitCount, learningCount, llmErrorDetail }
}

// 过滤规则（有模板时已由 parser 过滤，仅做兜底）
function shouldSkipRow(row: RawBillRow, template?: BillTemplate): string | null {
  // 模板驱动解析已在 parseWithTemplate 中应用 filterRules，这里仅做兜底
  if (template) return null

  if (row.source === 'pingan') return shouldSkipPingAnRow(row)

  const fields = row.fields
  const direction = fields['收/支'] || ''
  const status = fields['当前状态'] || fields['交易状态'] || ''
  const txType = fields['交易类型'] || fields['交易分类'] || ''

  // 内部转账
  if (direction === '/') return 'internal_transfer'
  if (direction === '不计收支') return 'internal_transfer'

  // 交易失败/关闭
  if (status === '交易关闭') return 'closed'
  if (status === '还款失败') return 'failed'

  // 退款
  if (txType.includes('退款')) return 'refund'
  if (fields['商品说明']?.startsWith('退款-') || fields['商品']?.startsWith('退款-')) return 'refund'

  return null
}

// 平安银行过滤规则
function shouldSkipPingAnRow(row: RawBillRow): string | null {
  const summary = row.fields['摘要'] || ''
  const amountStr = row.fields['金额'] || ''
  const amount = parseFloat(amountStr)

  // 退货/退款交易
  if (summary.includes('退货交易')) return 'refund'

  // 基金申购/赎回（非日常消费）
  if (summary.includes('基金支付申购') || summary.includes('基金申购') || summary.includes('基金赎回')) return 'investment'

  // 极小金额利息（通常为几分钱）
  if ((summary.includes('结息') || summary.includes('支付利息')) && !isNaN(amount) && amount < 1) return 'interest'

  return null
}

// 字段映射
function mapRowToTransaction(row: RawBillRow, template?: BillTemplate): ImportTransaction | null {
  const fields = row.fields

  // 日期/时间
  const dateTimeStr = fields['交易时间'] || ''
  const [datePart, timePart] = dateTimeStr.split(' ')
  if (!datePart) return null

  const date = datePart.length === 10 ? datePart : datePart.replace(/\//g, '-')
  const time = timePart ? timePart.slice(0, 5) : undefined

  // 金额
  const rawAmount = fields['金额'] || fields['金额(元)'] || ''
  const amount = parseFloat(rawAmount.replace(/[¥￥,]/g, ''))
  if (isNaN(amount) || amount <= 0) return null

  // 收支类型
  const direction = fields['收/支'] || ''
  const type: 'expense' | 'income' = direction === '收入' ? 'income' : 'expense'

  // 备注：有模板时按角色列提取，无模板走 fallback 链
  let note: string
  if (template) {
    const noteMapping = template.columnMappings.find(m => m.role === 'note')
    const cpMapping = template.columnMappings.find(m => m.role === 'counterparty')
    const noteVal = noteMapping ? fields[noteMapping.normalizedHeader] || '' : ''
    const cpVal = cpMapping ? fields[cpMapping.normalizedHeader] || '' : ''
    note = noteVal || cpVal || fields['商品说明'] || fields['商品'] || fields['备注'] || fields['交易对方'] || fields['交易对手户名'] || ''
  } else {
    note = fields['商品说明'] || fields['商品'] || fields['备注'] || fields['交易对方'] || fields['交易对手户名'] || ''
  }

  // rawInput
  const sourceName = SOURCE_LABELS[row.source] || row.source
  const rawInput = `${date} ${type === 'expense' ? '支出' : '收入'} ¥${amount} ${note} [${sourceName}]`

  return {
    amount,
    category: 'other',
    date,
    time,
    note: note === '/' ? undefined : note,
    type,
    rawInput,
  }
}

// 构建分类文本（用于 matchCategory 和 LLM）
function buildClassifyText(row: RawBillRow, template?: BillTemplate): string {
  // 有模板时按 buildClassifyTextFrom 指定的列拼接
  if (template?.buildClassifyTextFrom && template.buildClassifyTextFrom.length > 0) {
    const parts: string[] = []
    for (const colIdx of template.buildClassifyTextFrom) {
      const mapping = template.columnMappings.find(m => m.columnIndex === colIdx)
      if (mapping) {
        const val = row.fields[mapping.normalizedHeader] || ''
        if (val && val !== '/') parts.push(val)
      }
    }
    if (parts.length > 0) return parts.join(' ')
  }

  if (row.source === 'pingan') {
    const parts: string[] = []
    const note = row.fields['备注']
    if (note && note !== '/') {
      // 清洗支付渠道前缀，提取纯商户名
      const cleaned = note
        .replace(/^财付通\(银联云闪付\)-/, '')
        .replace(/^支付宝（中国）网络技术有限公司-/, '')
        .replace(/^支付宝\(中国\)网络技术有限公司-/, '')
      parts.push(cleaned)
    }
    const cp = row.fields['交易对手户名']
    if (cp && cp !== '/') parts.push(cp)
    return parts.join(' ').trim()
  }

  const product = row.fields['商品说明'] || row.fields['商品'] || ''
  const counterparty = row.fields['交易对方'] || ''
  return `${product} ${counterparty}`.trim()
}
