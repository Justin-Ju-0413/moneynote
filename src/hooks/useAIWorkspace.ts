import { netRows } from '@/db/repos/refunds'
import { computeRangeStats } from '@/db/repos/stats'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import dayjs from 'dayjs'
import { db } from '@/db'
import { useLLMSettings } from './useLLMSettings'
import { heuristicSuggestions, runLLMAudit } from '@/llm/service'
import { partialJsonStringField } from '@/llm/sse'
import { runPool, LLM_CONCURRENCY } from '@/utils/pool'
import { getAllTransactions, getTransactionsByDateRange } from '@/db/repos/transactions'
import { applyReviewed, auditKey, readAudit, stageSuggestions } from '@/db/repos/audit'
import { monthRange } from '@/utils/ledger'
import type { AuditTask, AiSuggestion } from '@/llm/types'

export function useAIWorkspace() {
  const { config, saveConfig } = useLLMSettings()
  const locked = useRef(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null)
  const [streamingSummary, setStreamingSummary] = useState<string | null>(null)
  const [forceRefresh, setForceRefresh] = useState(false)
  const [selectedMonth, setSelectedMonth] = useState(() => dayjs().format('YYYY-MM'))
  const online = !!(config?.enabled && config.apiKey && config.endpoint && config.model)

  useEffect(() => {
    const cutoff = dayjs().subtract(7, 'day').valueOf()
    void db.aiSuggestions.where('status').anyOf(['accepted', 'dismissed'])
      .and(s => s.createdAt < cutoff).delete().catch(() => {})
    void db.auditCache.where('createdAt').below(cutoff).delete().catch(() => {})
  }, [])

  const cleanupProcessed = useCallback(async () => {
    await db.aiSuggestions.where('status').anyOf(['accepted', 'dismissed']).delete()
  }, [])

  const pendingSuggestions = useLiveQuery(
    () => db.aiSuggestions.where('status').equals('pending').reverse().sortBy('createdAt'), [],
  ) ?? []

  const runTask = useCallback(async (task: AuditTask) => {
    if (!config || locked.current) return
    locked.current = true
    setRunning(true)
    setError(null)
    setNotice('')
    try {
      if (task === 'analyzeMonth' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)) {
        throw new Error('请选择摘要月份')
      }
      const rawRows = task === 'analyzeMonth'
        ? await getTransactionsByDateRange(...monthRange(selectedMonth + '-01')) : await getAllTransactions()
      const txs = task === 'analyzeMonth' ? await netRows(rawRows) : rawRows
      if (txs.length === 0) throw new Error('没有可分析的流水')
      const key = online ? await auditKey(config, task, txs) : undefined
      const cached = key && !forceRefresh ? await readAudit(key, task, txs.length) : null
      let suggestions: AiSuggestion[] = []
      let localBatches = 0
      let rejected = 0
      let lastError: string | undefined
      if (cached) suggestions = cached
      else if (!online) suggestions = heuristicSuggestions(txs, task)
      else {
        const size = config.batchSize ?? 30
        const chunks = Array.from({ length: Math.ceil(txs.length / size) },
          (_, i) => txs.slice(i * size, (i + 1) * size))
        const parts: AiSuggestion[][] = []
        let done = 0
        setProgress({ current: 0, total: chunks.length })
        // One stream per visible preview. Never splice unrelated monthly batches together.
        const stream = task === 'analyzeMonth' && chunks.length === 1
        if (stream) setStreamingSummary('')
        await runPool(chunks, LLM_CONCURRENCY, async (chunk, i) => {
          if ((await db.settings.get('llm.enabled'))?.value !== true) throw new Error('在线 AI 已关闭，任务已停止')
          let acc = ''
          if (lastError) {
            parts[i] = heuristicSuggestions(chunk, task)
            localBatches++
          } else {
            const result = await runLLMAudit(config, chunk, task, {
              onProgress: stream ? delta => {
                acc += delta
                setStreamingSummary([partialJsonStringField(acc, 'result'), partialJsonStringField(acc, 'reason')]
                  .filter(Boolean).join('\n'))
              } : undefined,
            })
            if (result.fallbackUsed) localBatches++
            if (result.error) lastError = result.error
            rejected += result.rejected
            parts[i] = result.suggestions
          }
          if (task === 'analyzeMonth' && chunks.length > 1) {
            for (const item of parts[i]) item.reason = `第 ${i + 1}/${chunks.length} 批 · ${chunk.length} 笔。${item.reason}`
          }
          setProgress({ current: ++done, total: chunks.length })
        })
        if ((await db.settings.get('llm.enabled'))?.value !== true) throw new Error('在线 AI 已关闭，任务已停止')
        suggestions = parts.flat()
      }
      const saveKey = cached || localBatches || rejected ? undefined : key
      if (!cached && task === 'analyzeMonth') {
        const totals = computeRangeStats(txs)
        suggestions = suggestions.map(s => ({ ...s, result: '全月净支出 ¥'+totals.totalExpense.toFixed(2)+' · 收入 ¥'+totals.totalIncome.toFixed(2)+'\n'+s.result }))
      }
      const { added, repeated } = await stageSuggestions(task, rawRows, suggestions, saveKey)
      const source = cached ? '命中缓存，未调用模型' : !online ? '仅使用本地规则' :
        localBatches ? `${localBatches} 批已改用本地规则` : '在线分析完成'
      const outcome = added ? `新增 ${added} 条建议，请在下方审核。` : repeated
        ? '没有新建议，已跳过相同结果。' : '未发现可用建议。'
      setNotice(`${source} · ${outcome}`)
      if (lastError || rejected) setError([lastError, rejected ? `已过滤 ${rejected} 条无效建议` : ''].filter(Boolean).join(' · '))
    } catch (err) {
      setError(err instanceof Error ? err.message : '运行失败')
    } finally {
      locked.current = false
      setRunning(false)
      setProgress(null)
      setStreamingSummary(null)
    }
  }, [config, forceRefresh, online, selectedMonth])

  const dismissSuggestion = useCallback(async (id: number) => {
    await db.aiSuggestions.where('id').equals(id).and(s => s.status === 'pending').modify({ status: 'dismissed' })
  }, [])

  const clearAll = useCallback(async () => {
    await db.transaction('rw', db.aiSuggestions, db.auditCache, async () => {
      await db.aiSuggestions.clear()
      await db.auditCache.clear()
    })
    setError(null)
    setNotice('')
  }, [])

  return {
    pendingSuggestions, running, error, notice, progress, streamingSummary, forceRefresh, setForceRefresh,
    selectedMonth, setSelectedMonth, runTask, applySuggestion: applyReviewed, dismissSuggestion, clearAll,
    cleanupProcessed, ready: !!config, hasApiKey: online, saveConfig, privacyMode: config?.privacyMode ?? true,
  }
}
