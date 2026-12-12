import Dexie from 'dexie'
import { db } from '@/db'
import type { Transaction, SavedDraft } from '@/db/types'
import { contentKey } from '@/utils/hash'
import { cents, monthRange } from '@/utils/ledger'
import { matchCategory } from '@/nlp/categoryMatcher'
import { getTransactionsByDateRange, updateTransaction } from './transactions'
import { changedMessage, entryFields, removeEntries, requireCurrent, writeTables } from './commands'
import { isRefund } from './refunds'
import { recordLearning } from '@/nlp/learningRules'
import { validTargets } from '@/llm/auditPrompt'
import { snapshotOf } from './audit'

export type IssueKind = 'duplicate' | 'refund' | 'category' | 'anomaly'
export interface Issue {
  key: string
  kind: IssueKind
  rows: Transaction[]
  reason: string
  category?: string
  suggestionIds: number[]
  source: string
}

function signature(issue: Issue) {
  return contentKey([issue.rows.map(entryFields), issue.category])
}

export function reviewTables() {
  return [...writeTables(), db.importDrafts, db.reviewDecisions, db.learningRules]
}

export function relevantDraft(d: SavedDraft, month: string) {
  return d.rows.some(row => row.date.startsWith(month)) || !d.rows.some(row => /^\d{4}-\d\d-\d\d$/.test(row.date))
}

export function deferDraft(draft: SavedDraft, month: string) {
  return db.transaction('rw',db.importDrafts,db.reviewDecisions,async () => {
    const current=await db.importDrafts.get(draft.id)
    if (!current || current.revision!==draft.revision) throw new Error(changedMessage)
    await db.reviewDecisions.put({key:'draft:'+month+':'+draft.id,month,action:'dismiss',
      signature:String(draft.revision),createdAt:Date.now()})
  })
}

export async function reviewMonth(month: string) {
  const [rows, saved, linked, suggestions, decisions, rules] = await Promise.all([
    getTransactionsByDateRange(...monthRange(month+'-01')), db.importDrafts.toArray(),
    db.refundLinks.toCollection().primaryKeys(), db.aiSuggestions.where('status').equals('pending').toArray(),
    db.reviewDecisions.where('month').equals(month).toArray(), db.learningRules.toArray(),
  ])
  const links = new Set(linked)
  const index = new Map(rows.map(t => [t.id!,t]))
  const issues = new Map<string, Issue>()
  const ignored = new Map(decisions.filter(d => d.action !== 'merge').map(d => [d.key,d.signature]))
  const add = (kind: IssueKind, targets: Transaction[], reason: string, category?: string, ai?: number) => {
    const sorted = [...targets].sort((a,b) => a.id! - b.id!)
    const key = kind + ':' + sorted.map(tx => tx.id).join(',')
    const item = issues.get(key) ?? { key, kind, rows: sorted, reason, category, source: '本地规则', suggestionIds: [] as number[] }
    if (ai !== undefined) {
      item.suggestionIds.push(ai)
      item.source = issues.has(key) ? '本地规则与助手' : '助手建议'
    }
    issues.set(key,item)
  }
  const buckets = new Map<string, Transaction>()
  const categoryMap = new Map((await db.categories.toArray()).map(c => [c.id,c.type]))
  const learned = new Map(rules.filter(r => r.source === 'manual').map(r => [categoryMap.get(r.category)+':'+r.merchant,r.category]))
  const amounts = rows.filter(t => t.type === 'expense').map(t => cents(t.amount)).sort((a,b) => a-b)
  const threshold = amounts.length >= 10 ? Math.min(100000, Math.max(20000, amounts[Math.floor(amounts.length/2)]*6)) : 100000
  for (const row of rows) {
    const key = [row.date,row.type,cents(row.amount)].join('|')
    const other = buckets.get(key)
    if (other) add('duplicate',[row,other],'两笔流水的日期、方向与金额相同，请核对时间和来源。')
    else buckets.set(key,row)
    if (isRefund(row)) {
      if (!links.has(row.id!)) add('refund',[row],'这笔退款尚未关联原消费。')
      continue
    }
    if (row.type === 'expense' && cents(row.amount) >= threshold) add('anomaly',[row],'大额支出，请核对金额及收支方向。')
    const note = row.note?.trim()
    if (!note) continue
    const match = matchCategory(note,row.type)
    const rule = learned.get(row.type+':'+note)
    const category = rule ?? (match.confidence === 'high' ? match.category : undefined)
    if (category && category !== row.category && categoryMap.get(category) === row.type) {
      add('category',[row],rule ? '与已记住的商户分类不同。' : '命中关键词「'+match.matchedKeyword+'」。',category)
    }
  }
  for (const s of suggestions) {
    if (s.type === 'summary' || !validTargets(s,index)) continue
    const targets = s.transactionIds.map(id => index.get(id)!)
    if (!s.snapshot || await Dexie.waitFor(snapshotOf(targets)) !== s.snapshot) continue
    if (s.type === 'duplicate') {
      const sorted = [...targets].sort((a,b) => b.id!-a.id!)
      for (const t of sorted.slice(1)) add('duplicate',[sorted[0],t],s.reason,undefined,s.id)
    } else {
      for (const t of targets) if (!links.has(t.id!)) add(s.type,[t],s.reason,s.type === 'category' ? s.result : undefined,s.id)
    }
  }
  const candidates = Array.from(issues.values())
  const visible = await Dexie.waitFor(Promise.all(candidates.map(async issue =>
    !ignored.has(issue.key) || ignored.get(issue.key) !== await signature(issue))))
  return { issues: candidates.filter((_,i) => visible[i]), drafts: saved.filter(d => relevantDraft(d,month) &&
    ignored.get('draft:'+month+':'+d.id)!==String(d.revision)) }
}

export function decide(issue: Issue, action: 'keep' | 'dismiss' | 'merge' | 'category', keepId?: number, remember = false) {
  return db.transaction('rw', reviewTables(), async () => {
    const rows = await Promise.all(issue.rows.map(requireCurrent))
    const month = rows[0].date.slice(0,7)
    const digest = await Dexie.waitFor(signature(issue))
    if (issue.suggestionIds.length) {
      const suggestions=await db.aiSuggestions.bulkGet(issue.suggestionIds)
      if (suggestions.some(s=>s?.status!=='pending')) throw new Error(changedMessage)
    }
    const previous = await db.reviewDecisions.get(issue.key)
    if (previous?.action !== 'merge' && previous?.signature === digest) throw new Error(changedMessage)
    let removed: Transaction | undefined
    if (action === 'merge') {
      const [a,b] = rows
      if (issue.kind !== 'duplicate' || rows.length !== 2 || a.type !== b.type || a.date !== b.date ||
        cents(a.amount) !== cents(b.amount) || ![a.id,b.id].includes(keepId)) throw new Error(changedMessage)
      removed = a.id === keepId ? b : a
      await removeEntries([removed.id!])
    }
    if (action === 'category') {
      const t = rows[0]
      if (!issue.category || issue.kind !== 'category') throw new Error(changedMessage)
      await updateTransaction(t.id!, { category: issue.category }, t)
      if (remember && t.note) await recordLearning(t.note, issue.category, 'manual')
    }
    if (issue.suggestionIds.length) await db.aiSuggestions.where('id').anyOf(issue.suggestionIds)
      .modify({ status: action === 'category' || action === 'merge' ? 'accepted' : 'dismissed' })
    await db.reviewDecisions.put({key: issue.key, month, signature:digest, action, createdAt:Date.now()})
    return removed
  })
}
