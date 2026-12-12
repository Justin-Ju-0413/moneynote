import { db } from '@/db'
import type { LearningRule } from '@/db/types'
import * as log from '@/utils/log'
import { validCategoriesFor } from '@/llm/types'

// 渠道前缀剔除（提炼关键词用）：从商户文本中剥离支付渠道前缀
const CHANNEL_PREFIXES = [
  '银联渠道他代本借记卡无卡交易', '财付通-', '支付宝（中国）网络技术有限公司-',
  '支付宝(中国)网络技术有限公司-', '微信支付-', '云闪付-',
]

export function stripChannelPrefix(text: string): string {
  let t = text.trim()
  for (const p of CHANNEL_PREFIXES) {
    if (t.startsWith(p)) { t = t.slice(p.length).trim(); break }
  }
  return t
}

async function direction(category: string) {
  if (validCategoriesFor('expense').includes(category)) return 'expense'
  if (validCategoriesFor('income').includes(category)) return 'income'
  return (await db.categories.get(category))?.type
}

async function findForDirection(merchant: string, type: 'income' | 'expense') {
  const rules = await db.learningRules.where('merchant').equals(merchant).toArray()
  for (const rule of rules.sort((a, b) => Number(b.source === 'manual') - Number(a.source === 'manual') || b.updatedAt - a.updatedAt)) {
    if (await direction(rule.category) === type) return rule
  }
}

export async function recordLearning(
  merchant: string,
  category: string,
  source: 'llm' | 'manual',
  confidence = 1,
): Promise<void> {
  const key = merchant.trim()
  if (!key || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return
  await db.transaction('rw', db.learningRules, db.categories, async () => {
    const type = await direction(category)
    if (!type) return
    const old = await findForDirection(key, type)
    if (old && source === 'llm' && (old.source === 'manual' || old.category !== category)) return

    const changed = old && (old.source !== source || category !== old.category)
    if (old && old.category !== category) await revokeKeyword(old)
    const now = Date.now()
    const rule: LearningRule = {
      ...old, merchant: key, category, source, updatedAt: now, createdAt: old?.createdAt ?? now,
      hitCount: !old || changed ? 1 : old.hitCount + 1,
      confidence: !old || changed ? confidence : Math.max(old.confidence, confidence),
      promotedKeyword: old?.category === category ? old.promotedKeyword : undefined,
    }
    const id = await db.learningRules.put(rule)
    if (await promoteToKeyword(rule)) {
      await db.learningRules.update(id, { promotedKeyword: deriveCoreWord(key, category) })
    }
  })
}

export async function matchLearningRule(merchant: string, type?: 'income' | 'expense'): Promise<LearningRule | null> {
  const key = merchant.trim()
  if (!key) return null
  if (type) return (await findForDirection(key, type)) ?? null
  // 注意必须 await 后再 ?? null：直接 return promise ?? null 时 promise 为 truthy，
  // ?? 不生效，未命中会返回 undefined 而非 null（违反接口契约）
  return (await db.learningRules.where('merchant').equals(key).first()) ?? null
}

// 命中计量（B3）：matchCount+1 / lastHitAt=now。失败仅告警，不得打断识别链路
export async function recordRuleHit(rule: LearningRule): Promise<void> {
  try {
    if (rule.id === undefined) return
    await db.learningRules.where('id').equals(rule.id).modify(current => {
      if (current.category !== rule.category) return
      current.matchCount = (current.matchCount ?? 0) + 1
      current.lastHitAt = Date.now()
    })
  } catch (err) { log.warn('规则命中计量失败', err) }
}

export async function listLearningRules(): Promise<LearningRule[]> {
  return db.learningRules.orderBy('updatedAt').reverse().toArray()
}

export async function deleteLearningRule(id: number): Promise<void> {
  await db.transaction('rw', db.learningRules, db.categories, async () => {
    const rule = await db.learningRules.get(id)
    if (!rule) return
    await revokeKeyword(rule)
    await db.learningRules.delete(id)
  })
}

// 清理冷规则：删除 lastHitAt 早于 cutoff 的规则（无 lastHitAt 的旧数据不删，保守）；返回删除数
export async function cleanupColdRules(days = 180): Promise<number> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
  const rules = await listLearningRules()
  let removed = 0
  for (const r of rules) {
    if (r.lastHitAt && r.lastHitAt < cutoff) {
      await deleteLearningRule(r.id!)
      removed++
    }
  }
  return removed
}

// ── B4 独立导出/导入（迁移习惯用；导入冲突策略：同一 merchant 和方向已存在则跳过）──

export interface LearningRulesExport {
  version: 1
  exportedAt: number
  rules: LearningRule[]
}

export async function exportLearningRules(): Promise<string> {
  const rules = await listLearningRules()
  const payload: LearningRulesExport = { version: 1, exportedAt: Date.now(), rules }
  return JSON.stringify(payload, null, 2)
}

export async function importLearningRules(
  json: string,
): Promise<{ imported: number; skipped: number }> {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('文件不是有效的 JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('导入文件格式不正确')
  }
  const payload = parsed as Partial<LearningRulesExport>
  if (payload.version !== 1 || !Array.isArray(payload.rules)) {
    throw new Error('不支持的导入文件版本')
  }

  let imported = 0
  let skipped = 0
  for (const row of payload.rules) {
    if (typeof row !== 'object' || row === null) { skipped++; continue }
    const merchant = typeof row.merchant === 'string' ? row.merchant.trim() : ''
    const category = typeof row.category === 'string' ? row.category.trim() : ''
    if (!merchant || !category || (row.source !== 'llm' && row.source !== 'manual')) { skipped++; continue }
    const type = await direction(category)
    if (!type || await findForDirection(merchant, type)) { skipped++; continue }

    const now = Date.now()
    await db.learningRules.add({
      merchant,
      category,
      source: row.source,
      hitCount: typeof row.hitCount === 'number' ? row.hitCount : 1,
      confidence: typeof row.confidence === 'number' ? row.confidence : 1,
      createdAt: typeof row.createdAt === 'number' ? row.createdAt : now,
      updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : now,
      matchCount: typeof row.matchCount === 'number' ? row.matchCount : 0,
      lastHitAt: typeof row.lastHitAt === 'number' ? row.lastHitAt : undefined,
    })
    imported++
  }
  return { imported, skipped }
}

// 分类通用后缀词典：提炼关键词时循环剥离末尾后缀，保留品牌核心词（如「汉庭酒店住宿」→「汉庭」）
const SUFFIX_DICT: Record<string, string[]> = {
  housing: ['酒店', '住宿', '公寓', '宾馆', '民宿', '客栈'],
  entertainment: ['酒店', '民宿'],
  food: ['餐厅', '饭店', '小馆', '小吃', '快餐'],
  transport: ['租车', '打车', '出行', '公司'],
  shopping: ['商场', '超市', '便利店', '商店', '旗舰店'],
}

// 提炼门槛：manual ≥1 次；llm ≥3 次。提炼词 ≥2 字，先剥渠道前缀再按分类剥通用后缀取核心词，
// 写入分类 keywords（去重）；剥完只剩后缀词本身（如「酒店」）或核心词 <2 字则不提炼
export async function promoteToKeyword(rule: LearningRule): Promise<boolean> {
  const threshold = rule.source === 'manual' ? 1 : 3
  if (rule.hitCount < threshold) return false

  const core = deriveCoreWord(rule.merchant, rule.category)
  if (core.length < 2) return false

  const cat = await db.categories.get(rule.category)
  if (!cat) return false
  if (cat.keywords.includes(core)) return false

  const keywords = [...cat.keywords, core]
  await db.categories.update(cat.id!, { keywords })
  return true
}

// 核心词提取（promote/revoke 共用）：剥渠道前缀 → 按分类循环剥通用后缀 → 剩余即核心词
export function deriveCoreWord(merchant: string, category: string): string {
  let core = stripChannelPrefix(merchant)
  const suffixes = SUFFIX_DICT[category] ?? []
  // 循环剥（每剥一次从头重查）：「汉庭酒店住宿」→ 剥「住宿」→ 剥「酒店」→「汉庭」
  let changed = true
  while (changed) {
    changed = false
    for (const suffix of suffixes) {
      if (core.endsWith(suffix)) {
        core = core.slice(0, -suffix.length).trim()
        changed = true
        break
      }
    }
  }
  return core
}

// 撤回提炼词（B2）：核心词若在该分类 keywords 中则移除（规则删除/改判时防关键词残留冲突）
export async function revokeKeyword(rule: LearningRule): Promise<boolean> {
  const core = rule.promotedKeyword
  // Older rules cannot establish ownership of a keyword. Preserve user and built-in keywords.
  if (!core || core !== deriveCoreWord(rule.merchant, rule.category)) return false
  const other = await db.learningRules.filter(candidate => candidate.id !== rule.id &&
    candidate.category === rule.category && candidate.hitCount >= (candidate.source === 'manual' ? 1 : 3) &&
    deriveCoreWord(candidate.merchant, candidate.category) === core).first()
  if (other?.id !== undefined) {
    await db.learningRules.update(other.id, { promotedKeyword: core })
    return false
  }
  const cat = await db.categories.get(rule.category)
  if (!cat || !cat.keywords.includes(core)) return false
  const keywords = cat.keywords.filter((k) => k !== core)
  await db.categories.update(cat.id!, { keywords })
  return true
}
