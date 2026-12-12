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
import { getRecentTransactions, getTransactionsByTypeInRange } from '@/db/repos/transactions'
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
  const monthStart = now.startOf('month').format('YYYY-MM-DD')
  const monthEnd = now.endOf('month').format('YYYY-MM-DD')
  const lastMonthStart = now.subtract(1, 'month').startOf('month').format('YYYY-MM-DD')
  const lastMonthEnd = now.subtract(1, 'month').endOf('month').format('YYYY-MM-DD')
  const today = now.format('YYYY-MM-DD')

  const recent = await getRecentTransactions(20)
  const cats = await getCategories()
  const categoryMap: Record<string, string> = {}
  for (const c of cats) categoryMap[c.id] = c.name

  // 本月支出:一次索引查询同时算月总、分类汇总、今日支出
  const monthExpenseTx = await getTransactionsByTypeInRange('expense', monthStart, monthEnd)
  let monthExpense = 0
  let todayExpense = 0
  const monthCategorySums: Record<string, number> = {}
  for (const t of monthExpenseTx) {
    monthExpense += t.amount
    monthCategorySums[t.category] = (monthCategorySums[t.category] ?? 0) + t.amount
    if (t.date === today) todayExpense += t.amount
  }

  // 本月收入
  const monthIncome = (await getTransactionsByTypeInRange('income', monthStart, monthEnd))
    .reduce((s, t) => s + t.amount, 0)

  // 上月支出
  const lastMonthExpense = (await getTransactionsByTypeInRange('expense', lastMonthStart, lastMonthEnd))
    .reduce((s, t) => s + t.amount, 0)

  return { recentTransactions: recent, monthExpense, monthIncome, lastMonthExpense, todayExpense, monthCategorySums, categoryMap }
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

// AI 未启用时的本地回退:仅 record(本地 NLP)+ 提示
async function localNlpFallback(content: string): Promise<ChatIntentResult> {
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
    reply: 'AI 未启用,我只能本地解析记账。请在设置里配置 AI 后体验查询、修改、删除等能力。',
  }
}

export function useChat() {
  const { config } = useLLMSettings()
  const [sending, setSending] = useState(false)

  const messages = (useLiveQuery(
    () => db.chatMessages.orderBy('createdAt').toArray(),
  ) ?? []) as ChatMessage[]

  const sendMessage = useCallback(async (text: string) => {
    const content = text.trim()
    if (!content || sending) return

    await db.chatMessages.add({ role: 'user', content, createdAt: Date.now() })
    setSending(true)

    try {
      const allMsgs = await db.chatMessages.orderBy('createdAt').toArray()
      const history = allMsgs.map((m) => ({ role: m.role, content: m.content }))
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
        intentResult = await localNlpFallback(content)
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
    const commit = () => db.transaction('rw', [db.chatMessages, db.transactions, db.categories, db.learningRules], async () => {
      const msg = await db.chatMessages.get(messageId)
      if (!msg?.card || msg.card.status !== 'pending') return
      const card = msg.card
      const now = Date.now()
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
          if ((await db.categories.get(next.category))?.type !== next.type) return invalidate()
        }
      }
      if (card.kind === 'record' && card.parsed) {
        const p = card.parsed
        if (!p.amount || !Number.isFinite(p.amount) || p.amount <= 0 ||
            (await db.categories.get(p.category))?.type !== p.type) return invalidate()
        await db.transactions.add({
          amount: p.amount, category: p.category, date: p.date, time: p.time || undefined,
          note: p.note, type: p.type, rawInput: p.rawInput, createdAt: now, updatedAt: now,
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
        await db.transactions.update(card.txId, { ...card.changes, updatedAt: now })
      } else if (card.kind === 'delete' && card.txId !== undefined) {
        await db.transactions.delete(card.txId)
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
