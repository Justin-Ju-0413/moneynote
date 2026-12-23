import { db } from '@/db'
import { deriveCoreWord } from '@/nlp/learningRules'
import { withAutoBackupPaused } from '@/utils/backup'

/**
 * 「清除所有数据」的范围：账本、AI 沉淀与缓存、导入会话。
 * 不在列表内的表一律保留：categories / settings（含 AI 配置）/ billTemplates / dedupStrategies / backups。
 */
export const CLEARED_TABLES = [
  'transactions', 'budgets', 'reviewDecisions', 'monthClosures', 'refundLinks',
  'aiSuggestions', 'dedupRecords', 'chatMessages', 'auditCache',
  'classificationCache', 'parseCache', 'importBatches', 'importDrafts',
  'learningRules', 'llmUsage',
] as const

/**
 * 清除全部用户数据（单事务，要么全清要么不动）。
 * 学习规则删除前先撤回其提炼进分类的 keywords（与 deleteLearningRule 同口径：
 * 只撤回由规则提炼且仍是当前核心词的词），用户自建与内置关键词不受影响。
 * 清空期间暂停自动备份：backup.ts 在 5 张表上挂了 deleting 钩子，不暂停的话 60 秒后会生成
 * 一份空库自动备份，并可能挤掉最旧的已有自动备份（弹窗承诺「已有备份仍将保留」）。
 */
export async function clearAllData(): Promise<void> {
  const tables = [
    db.transactions, db.budgets, db.reviewDecisions, db.monthClosures, db.refundLinks,
    db.aiSuggestions, db.dedupRecords, db.chatMessages, db.auditCache,
    db.classificationCache, db.parseCache, db.importBatches, db.importDrafts,
    db.learningRules, db.llmUsage,
    // 仅用于撤回提炼词，不清空
    db.categories,
  ]
  await withAutoBackupPaused(() => db.transaction('rw', tables, async () => {
    await revokePromotedKeywords()
    for (const table of tables) {
      if (table !== db.categories) await table.clear()
    }
  }))
}

async function revokePromotedKeywords(): Promise<void> {
  const rules = await db.learningRules.toArray()
  const owned = new Map<string, Set<string>>()
  for (const rule of rules) {
    const core = rule.promotedKeyword
    // 与 revokeKeyword 同口径：旧规则无 promotedKeyword 或词已不是当前核心词时不认领
    if (!core || core !== deriveCoreWord(rule.merchant, rule.category)) continue
    const words = owned.get(rule.category) ?? new Set<string>()
    words.add(core)
    owned.set(rule.category, words)
  }
  for (const [categoryId, words] of owned) {
    const cat = await db.categories.get(categoryId)
    if (!cat) continue
    const keywords = cat.keywords.filter((k) => !words.has(k))
    if (keywords.length !== cat.keywords.length) await db.categories.update(cat.id!, { keywords })
  }
}
