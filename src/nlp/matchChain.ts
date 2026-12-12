import { db } from '@/db'
import { matchCategory } from './categoryMatcher'
import { recordRuleHit, stripChannelPrefix } from './learningRules'
import type { LearningRule } from '@/db/types'

// 从 db.categories 构建自定义关键词字典（含内置分类、用户编辑扩充）
export async function buildKeywordDict(type: 'expense' | 'income'): Promise<Record<string, string[]>> {
  // 注：categories 表无 type 索引（schema: 'id, sortOrder'），Dexie where('type') 会抛 SchemaError，
  // 改用 filter() 内存过滤（内置+用户分类总数 <100 条，无性能问题）
  const cats = await db.categories.filter((c) => c.type === type).toArray()
  const dict: Record<string, string[]> = {}
  for (const c of cats) {
    if (c.keywords.length > 0) dict[c.id] = [...c.keywords]
  }
  return dict
}

export interface ChainResult {
  category: string
  confidence: 'high' | 'medium' | 'low'
  matchedKeyword: string
  rule?: LearningRule
}

/** Reuse a consistent local rule set for all rows in a statement. */
export async function loadClassifier() {
  const [categories, rules] = await Promise.all([db.categories.toArray(), db.learningRules.toArray()])
  const types = new Map(categories.map(c => [c.id, c.type]))
  const prepared = rules.filter(r => r.merchant && types.has(r.category)).map(rule => ({
    rule, core: stripChannelPrefix(rule.merchant).toLowerCase(),
  })).sort((a, b) => b.core.length - a.core.length ||
    Number(b.rule.source === 'manual') - Number(a.rule.source === 'manual') || b.rule.updatedAt - a.rule.updatedAt)
  const keywords = { expense: {} as Record<string, string[]>, income: {} as Record<string, string[]> }
  for (const c of categories) if (c.keywords.length) keywords[c.type][c.id] = c.keywords

  return async (text: string, type: 'income' | 'expense', note?: string): Promise<ChainResult> => {
    const normalized = text.trim().toLowerCase()
    const manualNote = note && prepared.find(({ rule }) => rule.source === 'manual' &&
      types.get(rule.category) === type && rule.merchant.toLowerCase() === note.trim().toLowerCase())
    const exact = manualNote || prepared.find(({ rule }) => types.get(rule.category) === type && normalized === rule.merchant.toLowerCase())
    const matched = exact ?? prepared.find(({ rule, core }) =>
      types.get(rule.category) === type && core.length >= 2 && normalized.includes(core))
    if (matched) {
      await recordRuleHit(matched.rule)
      return { category: matched.rule.category, confidence: 'high', matchedKeyword: matched.rule.merchant, rule: matched.rule }
    }
    return matchCategory(text, type, keywords[type])
  }
}

export async function classifyWithChain(text: string, type: 'expense' | 'income'): Promise<ChainResult> {
  const classify = await loadClassifier()
  return classify(text, type)
}
