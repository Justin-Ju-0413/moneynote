import { netRange } from '@/db/repos/refunds'
import { useState, useCallback, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import dayjs from 'dayjs'
import { db } from '@/db'
import { runChat } from '@/llm/service'
import { partialJsonStringField } from '@/llm/sse'
import type { ChatContext, ChatIntentResult } from '@/llm/chatPrompt'
import { parseInput } from '@/nlp'
import { matchLearningRule, recordLearning, recordRuleHit } from '@/nlp/learningRules'
import { validCategoriesFor } from '@/llm/types'
import { getRecentTransactions, updateTransaction, deleteTransaction, addTransaction } from '@/db/repos/transactions'
import { writeTables } from '@/db/repos/commands'
import { validEntry, monthRange } from '@/utils/ledger'
import { computeRangeStats } from '@/db/repos/stats'
import { getCategories } from '@/db/repos/categories'
import * as log from '@/utils/log'
import { useLLMSettings } from './useLLMSettings'
import type { ChatMessage, ChatCard, ParsedTransaction } from '@/db/types'
import type { LLMParseResult } from '@/llm/types'

// ── 流式预览 store:useChat 写入 AI 回复增量,ChatMessageList 订阅渲染打字机气泡 ──
// 模块级订阅源(useSyncExternalStore):流式文本是纯瞬态 UI 状态,不值得入库,
// 也不为此改 HomePage 的 props 传递链(并行子代理边界约束)。
let streamSnapshot = ''
const streamListeners = new Set<() => void>()

function publishStreamText(text: string): void {
  streamSnapshot = text
  for (const notify of streamListeners) notify()
}

function subscribeStream(notify: () => void): () => void {
  streamListeners.add(notify)
  return () => { streamListeners.delete(notify) }
}

/** 当前 AI 回复的流式预览文本;非流式/未开始/已结束时为 ''(消费方回退到「思考中…」气泡) */
export function useChatStreamText(): string {
  return useSyncExternalStore(
    subscribeStream,
    () => streamSnapshot,
    () => '',
  )
}

// ── 上下文构建:每次发送时拉最新数据,供 LLM 答查询/解析"刚才那笔" ──
// 走 [type+date] 复合索引的范围查询,避免 db.transactions.toArray() 全量加载
// (大库时每发一条消息都 O(全表),这是 ROADMAP 标注的全量聚合债)
async function buildContext(): Promise<ChatContext> {
  const now = dayjs()
  const today = now.format('YYYY-MM-DD')
  return db.transaction('r', db.transactions, db.refundLinks, db.categories, async () => {
    const [recentTransactions, cats, month, previous] = await Promise.all([
      getRecentTransactions(20), getCategories(), netRange(...monthRange(today)),
      netRange(...monthRange(now.subtract(1, 'month').format('YYYY-MM-DD'))),
    ])
    const stats = computeRangeStats(month)
    return { recentTransactions, monthExpense: stats.totalExpense, monthIncome: stats.totalIncome,
      lastMonthExpense: computeRangeStats(previous).totalExpense, todayExpense: stats.byDate[today] ?? 0,
      monthCategorySums: stats.byCategory, categoryMap: Object.fromEntries(cats.map(c => [c.id, c.name])) }
  })
}

// LLMParseResult -> ParsedTransaction(卡片展示与确认入库用)
function toParsed(t: LLMParseResult, rawInput: string): ParsedTransaction {
  const conf = t.confidence >= 0.7 ? 'high' : 'medium'
  return {
    amount: t.amount,
    amountConfidence: t.amount === null ? 'low' : conf,
    category: t.category,
    categoryConfidence: conf,
    date: t.date,
    time: t.time,
    note: t.note,
    rawInput,
    type: t.type,
    needsReview: t.amount === null,
  }
}

// 离线记账和常用收支查询都在本机完成。
async function localNlpFallback(content: string, context: ChatContext): Promise<ChatIntentResult> {
  if (/^(今天|今日|这个月|本月|上月|上个月).*?(花|支出|消费|收入|结余|剩余).*?(多少|几元|多少钱|[?？])/.test(content)) {
    const today = /^今/.test(content)
    const last = /^上/.test(content)
    if ((today || last) && /收入|结余|剩余/.test(content)) {
      return { intent: 'query', reply: '请在统计中选择对应日期查看收入和结余。' }
    }
    const value = today ? context.todayExpense : last ? context.lastMonthExpense : context.monthExpense
    const answer = (today ? '今日' : last ? '上月' : '本月')+'净支出 ¥'+value.toFixed(2)
    return { intent: 'query', reply: today || last ? answer :
      answer+'，收入 ¥'+context.monthIncome.toFixed(2)+'，结余 ¥'+(context.monthIncome-value).toFixed(2)+'。' }
  }
  const p = await parseInput(content)
  if (p.amount !== null) {
    return {
      intent: 'record',
      transaction: {
        amount: p.amount, type: p.type, category: p.category,
        date: p.date, time: p.time, note: p.note, confidence: 0.6,
      },
      reply: 'AI 未启用,用本地规则解析了这笔,确认记录吗?',
    }
  }
  return {
    intent: 'chat',
    reply: 'AI 未启用，可以直接记账，或问「本月花了多少」。对话修改和删除需要在设置里启用 AI。',
  }
}

export function useChat() {
  const { config } = useLLMSettings()
  const [sending, setSending] = useState(false)

  const [pageSize, setPageSize] = useState(40)
  const messages = (useLiveQuery(
    async () => (await db.chatMessages.orderBy('createdAt').reverse().limit(pageSize).toArray()).reverse(), [pageSize],
  ) ?? []) as ChatMessage[]

  const sendMessage = useCallback(async (text: string) => {
    const content = text.trim()
    if (!content || sending) return

    await db.chatMessages.add({ role: 'user', content, createdAt: Date.now() })
    setSending(true)

    try {
      const allMsgs = await db.chatMessages.orderBy('createdAt').reverse().limit(10).toArray()
      const history = allMsgs.reverse().map((m) => ({ role: m.role, content: m.content }))
      const context = await buildContext()

      let intentResult: ChatIntentResult | null = null
      let errorMsg: string | undefined

      if (config?.enabled && config.apiKey && config.endpoint && config.model) {
        // 流式:增量到达时从累积 JSON 中提取 reply 字段做打字机预览;
        // 最终消息(含确认卡片)仍由完整文本解析后定稿入库,意图/卡片逻辑零改动
        publishStreamText('')
        let acc = ''
        const r = await runChat(config, history, context, (delta) => {
          acc += delta
          publishStreamText(partialJsonStringField(acc, 'reply'))
        })
        intentResult = r.result
        errorMsg = r.error
        const tx = intentResult?.transaction
        if (intentResult?.intent === 'record' && tx?.note) {
          const match = await matchLearningRule(tx.note, tx.type)
          if (match?.source === 'manual' && (await db.categories.get(match.category))?.type === tx.type) {
            await recordRuleHit(match)
            if (match.category !== tx.category) {
              intentResult = { ...intentResult, transaction: { ...tx, category: match.category },
                reply: '已采用你之前确认的分类，请核对这笔记录。' }
            }
          }
        }
      } else {
        intentResult = await localNlpFallback(content, context)
      }

      const assistantMsg = buildAssistantMessage(content, intentResult, errorMsg, context)
      await db.chatMessages.add(assistantMsg)
    } catch (e) {
      await db.chatMessages.add({
        role: 'assistant',
        content: `出错了:${e instanceof Error ? e.message : '未知错误'}`,
        intent: 'chat',
        createdAt: Date.now(),
      })
    } finally {
      setSending(false)
      publishStreamText('')
    }
  }, [config, sending])

  // 确认卡片:执行 record/modify/delete
  const confirmCard = useCallback(async (messageId: number) => {
    // The confirmed badge is a durable receipt: a reload must see both entry and rule.
    let learningFailed = false
    const commit = () => db.transaction('rw', [...writeTables(), db.learningRules], async () => {
      const msg = await db.chatMessages.get(messageId)
      if (!msg?.card || msg.card.status !== 'pending') return
      const card = msg.card
      const invalidate = async () => {
        await db.chatMessages.update(messageId, {
          card: { ...card, status: 'cancelled' }, content: '交易或分类已变化，本次操作已取消，请重新核对。',
        })
      }
      if (card.kind !== 'record') {
        const tx = card.txId !== undefined ? await db.transactions.get(card.txId) : undefined
        if (!tx || !card.snapshot || JSON.stringify(tx) !== JSON.stringify(card.snapshot)) return invalidate()
        if (card.kind === 'modify') {
          const next = { ...tx, ...card.changes }
          if (!validEntry(next) || (await db.categories.get(next.category))?.type !== next.type) return invalidate()
        }
      }
      if (card.kind === 'record' && card.parsed) {
        const p = card.parsed
        if (!p.amount || !validEntry({ ...p, amount: p.amount, time: p.time || undefined }) ||
            (await db.categories.get(p.category))?.type !== p.type) return invalidate()
        await addTransaction({
          amount: p.amount, category: p.category, date: p.date, time: p.time || undefined,
          note: p.note, type: p.type, rawInput: p.rawInput,
        })
        const merchant = p.note || p.rawInput
        if (!learningFailed && merchant?.trim()) {
          try {
            await recordLearning(merchant, p.category, 'manual', 1)
          } catch (err) {
            learningFailed = true
            throw err
          }
        }
      } else if (card.kind === 'modify' && card.txId !== undefined && card.changes) {
        await updateTransaction(card.txId, card.changes, card.snapshot)
      } else if (card.kind === 'delete' && card.txId !== undefined) {
        await deleteTransaction(card.txId, card.snapshot)
      }
      await db.chatMessages.update(messageId, {
        card: { ...card, status: 'confirmed' },
        ...(learningFailed ? { content: '交易已保存，但未能记住本次分类。' } : {}),
      })
    })

    try {
      await commit()
    } catch (err) {
      // A failed nested transaction aborts all writes. Re-check pending status
      // under a new lock before retrying just the explicitly confirmed transaction.
      if (!learningFailed) throw err
      log.warn('学习失败，重新保存交易（不写规则）', err)
      await commit()
    }
  }, [])

  const cancelCard = useCallback(async (messageId: number) => {
    await db.chatMessages.where('id').equals(messageId).modify(message => {
      if (message.card?.status === 'pending') message.card.status = 'cancelled'
    })
  }, [])

  const clearMessages = useCallback(async () => {
    await db.chatMessages.clear()
  }, [])

  return {
    messages,
    loadEarlier: messages.length === pageSize ? () => setPageSize(n => n + 40) : undefined,
    sending,
    sendMessage,
    confirmCard,
    cancelCard,
    clearMessages,
    aiEnabled: !!(config?.enabled && config.apiKey && config.endpoint && config.model),
  }
}

// ── 意图 -> assistant 消息(含可选确认卡片)──
function buildAssistantMessage(
  userInput: string,
  intentResult: ChatIntentResult | null,
  errorMsg: string | undefined,
  context: ChatContext,
): ChatMessage {
  const base: ChatMessage = { role: 'assistant', content: '', createdAt: Date.now() }

  if (!intentResult) {
    return { ...base, intent: 'chat', content: `AI 暂时不可用${errorMsg ? `(${errorMsg})` : ''},稍后重试看看?` }
  }

  const { intent, reply } = intentResult

  if (intent === 'record' && intentResult.transaction) {
    if (!intentResult.transaction.amount) {
      return { ...base, intent: 'chat', content: '未识别到有效金额，请用数字输入金额，最多保留两位小数。' }
    }
    const card: ChatCard = {
      kind: 'record',
      status: 'pending',
      parsed: toParsed(intentResult.transaction, userInput),
    }
    return { ...base, intent, content: reply, card }
  }

  if (intent === 'modify' && intentResult.txId !== undefined && intentResult.changes) {
    const target = context.recentTransactions.find((t) => t.id === intentResult.txId)
    if (target) {
      const changes = { ...intentResult.changes }
      const type = changes.type ?? target.type
      if (changes.category && !validCategoriesFor(type).includes(changes.category)) {
        return { ...base, intent: 'chat', content: '分类与收支方向不匹配，请重新说明修改内容。' }
      }
      if (type !== target.type && !changes.category) changes.category = type === 'income' ? 'income_other' : 'other'
      const card: ChatCard = {
        kind: 'modify',
        status: 'pending',
        txId: target.id,
        snapshot: target,
        changes,
      }
      return { ...base, intent, content: reply, card }
    }
    return { ...base, intent: 'chat', content: '没找到你说的那笔交易,能再说具体点吗?比如金额或备注。' }
  }

  if (intent === 'delete' && intentResult.txId !== undefined) {
    const target = context.recentTransactions.find((t) => t.id === intentResult.txId)
    if (target) {
      const card: ChatCard = {
        kind: 'delete',
        status: 'pending',
        txId: target.id,
        snapshot: target,
      }
      return { ...base, intent, content: reply, card }
    }
    return { ...base, intent: 'chat', content: '没找到要删除的那笔,能再说具体点吗?' }
  }

  // query / chat / 兜底
  return { ...base, intent: 'chat', content: reply || '嗯嗯' }
}
