import type { EntityTable } from 'dexie'
import type { ReviewRow, ReviewLine } from '@/utils/importReview'
import type { LLMParseResult, AiSuggestion } from '@/llm/types'

export interface Transaction {
  id?: number
  importBatchId?: string
  sourceKey?: string
  amount: number
  category: string
  date: string // "YYYY-MM-DD"
  time?: string // "HH:mm"
  note?: string
  type: 'expense' | 'income'
  rawInput?: string
  createdAt: number
  updatedAt: number
}

export interface Category {
  id: string
  name: string
  icon: string
  color: string
  keywords: string[]
  sortOrder: number
  isBuiltIn: boolean
  type: 'expense' | 'income'
}

export interface Budget {
  id?: number
  category: string | 'total'
  amount: number
  period: 'monthly'
  createdAt: number
  updatedAt: number
}

export interface Setting {
  key: string
  value: string | number | boolean
}

// LLM 分类缓存
export interface ClassificationCache {
  merchant: string    // 商户/商品描述作为缓存键
  category: string    // 分类结果
  confidence: number  // 置信度
  updatedAt: number   // 更新时间戳
}

// AI 解析结果缓存（自然语言输入场景）
export interface ParseCache {
  cacheKey: string          // 标准化后的缓存键（主键）
  result: LLMParseResult    // 完整的 AI 解析结果
  originalInput: string     // 原始用户输入（用于调试/展示）
  hitCount: number          // 命中次数（用于后续 LRU 淘汰）
  createdAt: number         // 创建时间戳
  updatedAt: number         // 最后命中时间戳
}

// ── 账单模板相关类型 ──

// 列语义角色
export type ColumnRole = 'date' | 'amount' | 'direction' | 'note' | 'counterparty'
                       | 'category' | 'status' | 'balance' | 'skip'

// 列类型推断结果
export type ColumnType = 'string' | 'number' | 'date' | 'datetime' | 'currency'

// 单列映射定义
export interface ColumnMapping {
  columnIndex: number
  originalHeader: string        // 原始表头（如 "交易日期\nDate"）
  normalizedHeader: string      // 标准化后表头（如 "交易日期"）
  role: ColumnRole
  inferredType?: ColumnType
  transform?: {
    dateFormat?: string         // 日期格式模板, 如 "YYYY-MM-DD HH:mm:ss"
    amountStripChars?: string   // 金额需去除的字符, 如 "¥￥,"
    directionMap?: Record<string, 'income' | 'expense'>  // 方向值映射
    signedAmount?: boolean      // 是否用正负号表示方向（平安模式）
    cleanPrefixes?: string[]    // 备注需清洗的前缀正则
  }
}

// 过滤规则
export interface FilterRule {
  type: 'column_equals' | 'column_contains' | 'column_regex'
  columnIndex: number
  value?: string
  action: 'skip'
  reason: string                // 如 'refund', 'internal_transfer', 'interest'
}

// 文件特征指纹
export interface TemplateFingerprint {
  fileType: 'csv' | 'xlsx'
  encoding?: 'gbk' | 'utf-8'
  headerRowIndex: number
  headerHash: string            // 表头排序后的 FNV-1a 哈希
  columnCount: number
  headerTexts: string[]         // 标准化后的表头文本数组
}

// 账单模板
export interface BillTemplate {
  id?: number
  fingerprint: string           // headerHash（冗余索引字段）
  name: string                  // 用户可读名称, 如 "支付宝账单"
  source: string                // 来源标识, 如 "alipay", "custom_cmb"
  isBuiltIn: boolean
  fileType: 'csv' | 'xlsx'
  encoding?: 'gbk' | 'utf-8'
  headerRowIndex: number
  columnMappings: ColumnMapping[]
  filterRules: FilterRule[]
  sourceCategoryMap?: { columnIndex: number; mapping: Record<string, string> }
  buildClassifyTextFrom?: number[]  // 用于构建分类文本的列索引
  importCount: number
  lastUsedAt: number
  createdAt: number
  updatedAt: number
}

// ── 模糊去重相关类型（移植自 finance-app DedupService，适配 MoneyNote Transaction）──

export type DedupTimeWindow = 'SAME_DAY' | 'SAME_WEEK' | 'SAME_MONTH' | 'SAME_QUARTER' | 'SAME_YEAR'
export type DedupAction = 'IGNORE' | 'MERGE_KEEP_A' | 'MERGE_KEEP_B' | 'DELETE_A' | 'DELETE_B'
export type DedupStatus = 'PENDING' | 'IGNORED' | 'MERGED' | 'DELETED'

// 去重匹配字段（MoneyNote Transaction 可用字段）
export type DedupMatchField = 'amount' | 'date' | 'note'

export interface DedupStrategy {
  id: string
  name: string
  matchFields: DedupMatchField[]
  similarityThreshold: number
  timeWindow: DedupTimeWindow | null
  isDefault: boolean
  createdAt: number
  updatedAt: number
}

export interface DedupRecord {
  id?: number
  entryAId: number
  entryBId: number
  similarity: number
  status: DedupStatus
  action: DedupAction | null
  snapshot?: string
  detectTime: number
  handleTime?: number
}

// ── 数据备份（防 IndexedDB 意外丢失）──
export interface BackupRecord {
  id?: number
  createdAt: number
  kind: 'auto' | 'manual'
  payload: string // 序列化的各表快照 JSON
}

// ── AI 审计结果缓存（按 task + 流水签名命中，避免重复调 API）──
export interface AuditCache {
  id?: number
  cacheKey: string
  task: string
  suggestions: string // 序列化的 AiSuggestion[]
  txCount: number
  createdAt: number
}

// ── 聊天记账消息（首页 ChatGPT 式对话）──
export type ChatIntent = 'record' | 'query' | 'modify' | 'delete' | 'chat'

// 聊天消息里附带的数据变更确认卡片（record/modify/delete 三类)
export interface ChatCard {
  kind: 'record' | 'modify' | 'delete'
  status: 'pending' | 'confirmed' | 'cancelled'
  parsed?: ParsedTransaction        // record: 待记交易
  txId?: number                     // modify/delete: 目标交易 id
  snapshot?: Transaction            // modify: 改前原件;delete: 待删原件(展示+可恢复)
  changes?: Partial<Transaction>    // modify: 要改的字段
}

export interface ChatMessage {
  id?: number
  role: 'user' | 'assistant'
  content: string                   // 文本(user 输入 / assistant 回复)
  createdAt: number
  intent?: ChatIntent
  card?: ChatCard
}

// AI 学习规则（用户纠正/LLM 判断沉淀，本地识别进化）
export interface LearningRule {
  id?: number
  promotedKeyword?: string // 仅标记由此规则新增的分类关键词
  merchant: string      // 商户/备注文本（学习键）
  category: string      // 沉淀的分类
  source: 'llm' | 'manual'  // manual（用户纠正）优先于 llm
  hitCount: number      // 累计学习次数（recordLearning 累加；manual 覆盖后重置为 1）
  confidence: number    // 来源置信度
  createdAt: number
  updatedAt: number
  matchCount?: number   // 累计命中次数（B3 计量，classifyWithChain 命中时 +1；旧数据 undefined）
  lastHitAt?: number    // 最近命中时间戳（B3 计量；旧数据 undefined）
}

// LLM token 用量记录（C3 成本可观测）
export interface LlmUsage {
  id?: number
  task: string          // 任务名（parse/batch/audit/chat/mapping）
  model: string         // 模型名
  promptTokens: number
  completionTokens: number
  totalTokens: number
  createdAt: number
}

// Only editable fields and source coordinates survive a reload. Images stay in memory.
export interface SavedDraft {
  id: string
  fileHash: string
  sourceName: string
  updatedAt: number
  revision: number
  pageCount: number
  rows: ReviewRow[]
}

export interface ReceiptLine {
  sourceKey?: string
  location: string
  status: Exclude<ReviewLine['status'], '待核对'>
  transactionId?: number
  digest?: string
  category?: string
  undone?: boolean
}

export interface ImportBatch {
  fileHash?: string
  id: string
  sourceName: string
  createdAt: number
  imported: number
  skipped: number
  filtered: number
  userSkipped: number
  incomeCents: number
  expenseCents: number
  receipt: ReceiptLine[]
  undo?: { at: number; removed: number; changed: number; missing: number }
}

export interface RefundLink {
  refundId: number
  expenseId: number
  amountCents: number
  createdAt: number
}

export interface ReviewDecisionRecord {
  key: string
  month: string
  signature: string
  action: 'keep' | 'dismiss' | 'merge' | 'category'
  createdAt: number
}

export interface MonthClosure {
  month: string
  version: number
  createdAt: number
  signature: string
  text: string
  totals: { expense: number; income: number; refund: number; count: number; pending: number }
  budgets: Record<string, number>
  categories: Record<string,string>
  entries: { id: number; signature: string; date: string; amount: number; category: string; type: Transaction['type'] }[]
}

export interface AppDBSchema {
  refundLinks: EntityTable<RefundLink, 'refundId'>
  reviewDecisions: EntityTable<ReviewDecisionRecord, 'key'>
  monthClosures: import('dexie').Table<MonthClosure, [string,number]>
  importDrafts: EntityTable<SavedDraft, 'id'>
  importBatches: EntityTable<ImportBatch, 'id'>
  transactions: EntityTable<Transaction, 'id'>
  categories: EntityTable<Category, 'id'>
  budgets: EntityTable<Budget, 'id'>
  settings: EntityTable<Setting, 'key'>
  classificationCache: EntityTable<ClassificationCache, 'merchant'>
  parseCache: EntityTable<ParseCache, 'cacheKey'>
  billTemplates: EntityTable<BillTemplate, 'id'>
  aiSuggestions: EntityTable<AiSuggestion, 'id'>
  dedupStrategies: EntityTable<DedupStrategy, 'id'>
  dedupRecords: EntityTable<DedupRecord, 'id'>
  backups: EntityTable<BackupRecord, 'id'>
  auditCache: EntityTable<AuditCache, 'cacheKey'>
  chatMessages: EntityTable<ChatMessage, 'id'>
  learningRules: EntityTable<LearningRule, 'id'>
  llmUsage: EntityTable<LlmUsage, 'id'>
}

// NLP 解析结果
export interface ParsedTransaction {
  amount: number | null
  amountConfidence: 'high' | 'medium' | 'low'
  category: string
  categoryConfidence: 'high' | 'medium' | 'low'
  date: string
  time: string | null
  note: string
  rawInput: string
  type: 'expense' | 'income'
  needsReview: boolean
}
