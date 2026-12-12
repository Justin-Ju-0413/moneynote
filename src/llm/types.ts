// LLM 服务配置
export interface LLMConfig {
  enabled: boolean
  endpoint: string
  apiKey: string
  model: string
  maxTokens: number
  temperature: number
  timeout: number
  privacyMode?: boolean // AI 工作台/批量分类请求是否脱敏（默认 true）
  outputMode?: 'auto' | 'json_object' | 'text'
  batchSize?: number // AI 工作台单次审计条数（默认 120）
}

// LLM 解析结果
export interface LLMParseResult {
  amount: number | null
  category: string
  date: string
  time: string | null
  note: string
  type: 'expense' | 'income'
  confidence: number
}

// 预设 API 供应商
export interface ProviderPreset {
  name: string
  endpoint: string
  models: string[]
  label: string
}

// LLM 调用状态
export type LLMStatus = 'idle' | 'loading' | 'success' | 'error'

// ── AI 工作台（移植自 项控 ledger-ai-agent）──
// 审计任务类型
export type AuditTask = 'audit' | 'categorize' | 'dedupe' | 'analyzeMonth'

// 建议类型
export type SuggestionType = 'category' | 'duplicate' | 'anomaly' | 'summary'

// 建议状态
export type SuggestionStatus = 'pending' | 'accepted' | 'dismissed'

// AI 建议（既是 LLM 返回形状，也是 Dexie 持久化实体）
export interface AiSuggestion {
  id?: number
  source?: 'model' | 'local'
  snapshot?: string
  task: AuditTask
  type: SuggestionType
  transactionIds: number[] // 关联的 Transaction id（MoneyNote 主键为 number）
  result: string // category 建议时为分类 id；其余为结论文本
  confidence: number
  reason: string
  status: SuggestionStatus
  createdAt: number
}

export const LLM_PRESETS: ProviderPreset[] = [
  { name: 'openai',      endpoint: 'https://api.openai.com',                          models: ['gpt-4.1-nano', 'gpt-4o-mini', 'gpt-4o'], label: 'OpenAI' },
  { name: 'deepseek',    endpoint: 'https://api.deepseek.com',                        models: ['deepseek-v4-flash', 'deepseek-v4-pro'], label: 'DeepSeek' },
  { name: 'qwen',        endpoint: 'https://dashscope.aliyuncs.com/compatible-mode',  models: ['qwen3.5-flash', 'qwen-turbo', 'qwen-plus'], label: '通义千问' },
  { name: 'opencode-go', endpoint: 'https://opencode.ai/zen/go/v1',                   models: ['opencode-go/deepseek-v4-flash', 'opencode-go/deepseek-v4-pro', 'opencode-go/kimi-k3', 'opencode-go/qwen3.8-max'], label: 'OpenCode Go' },
  { name: 'custom',      endpoint: '',                                                models: [],                                  label: '自定义' },
]

// 合法分类白名单：支出与收入分开，category 必须与 transaction.type 匹配
export const VALID_EXPENSE_CATEGORIES = ['food', 'transport', 'shopping', 'entertainment', 'housing', 'medical', 'education', 'other'] as const
export const VALID_INCOME_CATEGORIES = ['salary', 'parttime', 'investment', 'refund', 'income_other'] as const

// 聚合（用于不区分收支的校验场景，如 modify 的 changes）
export const ALL_CATEGORIES = [...VALID_EXPENSE_CATEGORIES, ...VALID_INCOME_CATEGORIES] as const

// 保留旧别名（指向支出集合），兼容现有 import；新代码请用 validCategoriesFor(type)
export const VALID_CATEGORIES = VALID_EXPENSE_CATEGORIES

// 按 type 取合法分类集合
export function validCategoriesFor(type: 'expense' | 'income'): readonly string[] {
  return type === 'income' ? VALID_INCOME_CATEGORIES : VALID_EXPENSE_CATEGORIES
}
