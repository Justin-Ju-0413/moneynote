import Dexie from 'dexie'
import { db } from '@/db'
import type { LearningRule, Transaction } from '@/db/types'
import type { AiSuggestion, AuditTask, LLMConfig } from '@/llm/types'
import { allowedTypesForTask, validTargets } from '@/llm/auditPrompt'
import { normalizeEndpoint } from '@/llm/client'
import { promptVersionKey } from '@/llm/promptVersion'
import { recordLearning, matchLearningRule, deleteLearningRule, promoteToKeyword } from '@/nlp/learningRules'
import { contentKey } from '@/utils/hash'

const validity = 7 * 24 * 60 * 60 * 1000
const stale = '建议已过期或关联交易有变化，请重新分析。'

function fields(t: Transaction) {
  return [t.id, t.createdAt, t.updatedAt, t.importBatchId, t.type, t.category, t.amount, t.date, t.time, t.note]
}

export async function auditKey(config: LLMConfig, task: AuditTask, rows: Transaction[]) {
  return promptVersionKey(await contentKey([normalizeEndpoint(config.endpoint), config.model,
    config.privacyMode !== false, config.outputMode ?? 'auto', config.batchSize, task, rows.map(fields)]), 'audit')
}

export async function readAudit(key: string, task: AuditTask, count: number): Promise<AiSuggestion[] | null> {
  const entry = await db.auditCache.get(key)
  if (!entry || entry.task !== task || entry.txCount !== count || Date.now() - entry.createdAt > validity) return null
  try {
    const rows = JSON.parse(entry.suggestions)
    if (Array.isArray(rows) && rows.every(s => s?.source === 'model' && s.task === task && Array.isArray(s.transactionIds)
      && allowedTypesForTask(task).includes(s.type) && typeof s.result === 'string' && typeof s.reason === 'string'
      && typeof s.snapshot === 'string' && Number.isFinite(s.confidence))) return rows
  } catch { /* Invalid local cache entries can be regenerated. */ }
  return null
}

function identity(s: AiSuggestion) {
  const key = s.type === 'duplicate' ? '' : s.result
  return JSON.stringify([s.type, s.snapshot, key])
}

function snapshotOf(rows: Transaction[]) {
  return contentKey([...rows].sort((a, b) => a.id! - b.id!).map(fields))
}

// Attach the version of the exact rows seen by the model. Never trust a model's
// supplied status, database key, or version. Store only a digest of the reviewed fields.
export async function stageSuggestions(task: AuditTask, rows: Transaction[], suggestions: AiSuggestion[], cacheKey?: string) {
  const index = new Map(rows.map(row => [row.id!, row]))
  const now = Date.now()
  const prepared: AiSuggestion[] = []
  const unique = new Set<string>()
  for (const s of suggestions) {
    if (!allowedTypesForTask(task).includes(s.type) || !validTargets(s, index)) continue
    const targets = s.type === 'summary' ? rows : s.transactionIds.map(id => index.get(id)!)
    const snapshot = await snapshotOf(targets)
    if (s.snapshot && s.snapshot !== snapshot) continue
    const item: AiSuggestion = {
      task, type: s.type, transactionIds: s.transactionIds, result: s.result, confidence: s.confidence,
      reason: s.reason, status: 'pending', createdAt: now, source: s.source ?? 'local', snapshot,
    }
    const key = identity(item)
    if (unique.has(key)) continue
    unique.add(key)
    prepared.push(item)
  }

  return db.transaction('rw', db.transactions, db.aiSuggestions, db.auditCache, async () => {
    const current = await db.transactions.bulkGet(rows.map(t => t.id!))
    if (current.some((tx, i) => !tx || JSON.stringify(fields(tx)) !== JSON.stringify(fields(rows[i])))) throw new Error(stale)
    const existing = await db.aiSuggestions.filter(s => s.status === 'pending' || now - s.createdAt < validity).toArray()
    const known = new Set(existing.map(identity))
    const fresh = prepared.filter(s => !known.has(identity(s)))
    if (fresh.length) await db.aiSuggestions.bulkAdd(fresh)
    if (cacheKey && prepared.every(s => s.source === 'model')) {
      await db.auditCache.put({ cacheKey, task, txCount: rows.length, createdAt: now, suggestions: JSON.stringify(prepared) })
    }
    return { added: fresh.length, repeated: prepared.length - fresh.length }
  })
}

export interface CategoryUndo {
  transactionId: number
  previous: string
  snapshot: string
  learning?: { before: LearningRule | null; after: LearningRule }
}

export function applyReviewed(suggestion: AiSuggestion) {
  return db.transaction('rw', [db.transactions, db.categories, db.aiSuggestions, db.learningRules,
    db.dedupRecords, db.chatMessages], async (): Promise<CategoryUndo | undefined> => {
    if (suggestion.id === undefined) throw new Error(stale)
    const current = await db.aiSuggestions.get(suggestion.id)
    if (!current || current.status !== 'pending' || current.snapshot !== suggestion.snapshot ||
      current.type !== suggestion.type || current.result !== suggestion.result ||
      JSON.stringify(current.transactionIds) !== JSON.stringify(suggestion.transactionIds)) throw new Error(stale)
    let undo: CategoryUndo | undefined
    if (current.type === 'category' || current.type === 'duplicate') {
      const ids = current.transactionIds
      const rows = (await db.transactions.bulkGet(ids)).filter((tx): tx is Transaction & { id: number } => !!tx)
      if (!current.snapshot || !validTargets(current, new Map(rows.map(t => [t.id, t]))) ||
          current.snapshot !== await Dexie.waitFor(snapshotOf(rows))) throw new Error(stale)
      const first = rows[0]
      if (current.type === 'category') {
        if ((await db.categories.get(current.result))?.type !== first.type) throw new Error(stale)
        const changed = { ...first, category: current.result, updatedAt: Date.now() }
        await db.transactions.put(changed)
        undo = { transactionId: first.id, previous: first.category, snapshot: await Dexie.waitFor(snapshotOf([changed])) }
        if (first.note?.trim()) {
          const before = await matchLearningRule(first.note, first.type)
          await recordLearning(first.note, current.result, 'manual')
          const after = await matchLearningRule(first.note, first.type)
          if (after) undo.learning = { before, after }
        }
      } else {
        const removed = new Set(ids.slice(1))
        await db.transactions.bulkDelete(ids.slice(1))
        await db.dedupRecords.where('status').equals('PENDING')
          .filter(r => removed.has(r.entryAId) || removed.has(r.entryBId)).delete()
        await db.chatMessages.filter(m => m.card?.status === 'pending' && m.card.txId !== undefined && removed.has(m.card.txId))
          .modify(m => { if (m.card) m.card.status = 'cancelled' })
      }
      const touched = new Set(current.type === 'category' ? ids : ids.slice(1))
      await db.aiSuggestions.where('status').equals('pending')
        .filter(other => other.id !== current.id && other.transactionIds.some(id => touched.has(id)))
        .modify({ status: 'dismissed' })
    }
    await db.aiSuggestions.update(suggestion.id, { status: 'accepted' })
    return undo
  })
}

export function undoReviewedCategory(action: CategoryUndo) {
  return db.transaction('rw', db.transactions, db.categories, db.learningRules, async () => {
    const tx = await db.transactions.get(action.transactionId)
    if (!tx || await Dexie.waitFor(snapshotOf([tx])) !== action.snapshot ||
        (await db.categories.get(action.previous))?.type !== tx.type) throw new Error(stale)
    await db.transactions.update(action.transactionId, { category: action.previous, updatedAt: Date.now() })
    if (action.learning) {
      const { before, after } = action.learning
      const current = await db.learningRules.get(after.id!)
      // A later user correction to this merchant has priority over this undo.
      if (!current || current.merchant !== after.merchant || current.category !== after.category ||
          current.updatedAt !== after.updatedAt || current.hitCount !== after.hitCount || current.source !== after.source) return
      await deleteLearningRule(after.id!)
      if (before) {
        await db.learningRules.put(before)
        if (before.promotedKeyword) await promoteToKeyword(before)
      }
    }
  })
}
