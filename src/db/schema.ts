import Dexie from 'dexie'
import type { AppDBSchema } from './types'

export class AppDB extends Dexie {
  refundLinks!: AppDBSchema['refundLinks']
  reviewDecisions!: AppDBSchema['reviewDecisions']
  monthClosures!: AppDBSchema['monthClosures']
  importDrafts!: AppDBSchema['importDrafts']
  importBatches!: AppDBSchema['importBatches']
  transactions!: AppDBSchema['transactions']
  categories!: AppDBSchema['categories']
  budgets!: AppDBSchema['budgets']
  settings!: AppDBSchema['settings']
  classificationCache!: AppDBSchema['classificationCache']
  parseCache!: AppDBSchema['parseCache']
  billTemplates!: AppDBSchema['billTemplates']
  aiSuggestions!: AppDBSchema['aiSuggestions']
  dedupStrategies!: AppDBSchema['dedupStrategies']
  dedupRecords!: AppDBSchema['dedupRecords']
  backups!: AppDBSchema['backups']
  auditCache!: AppDBSchema['auditCache']
  chatMessages!: AppDBSchema['chatMessages']
  learningRules!: AppDBSchema['learningRules']
  llmUsage!: AppDBSchema['llmUsage']

  constructor() {
    super('MoneyNoteDB')

    this.version(1).stores({
      transactions: '++id, date, category, type, [type+date]',
      categories: 'id, sortOrder',
      budgets: '++id, [category+period]',
      settings: 'key',
    })

    // v2: 账单导入去重复合索引
    this.version(2).stores({
      transactions: '++id, date, category, type, [type+date], [date+amount+note]',
    })

    // v3: LLM 分类结果缓存表
    this.version(3).stores({
      classificationCache: 'merchant',
    })

    // v4: AI 解析结果缓存表（自然语言输入场景）
    this.version(4).stores({
      parseCache: 'cacheKey, updatedAt',
    })

    // v5: 账单格式模板表（自适应学习系统）
    this.version(5).stores({
      billTemplates: '++id, fingerprint, name, source',
    })

    // v6: AI 工作台建议表（移植自 项控）
    this.version(6).stores({
      aiSuggestions: '++id, task, type, status, createdAt',
    })

    // v7: 模糊去重策略与记录表（移植自 finance-app）
    this.version(7).stores({
      dedupStrategies: 'id, isDefault',
      dedupRecords: '++id, status, entryAId, entryBId',
    })

    // v8: 数据备份表（自动/手动快照，防 IndexedDB 意外丢失）
    this.version(8).stores({
      backups: '++id, createdAt, kind',
    })

    // v9: AI 审计结果缓存表
    this.version(9).stores({
      auditCache: 'cacheKey, task, createdAt',
    })

    // v10: billTemplates 增加 importCount 索引
    // 修复 getAllTemplates() 的 orderBy('importCount') 因缺索引抛 DexieError 导致设置页白屏
    this.version(10).stores({
      billTemplates: '++id, fingerprint, name, source, importCount',
    })

    // v11: 聊天记账消息表(首页 ChatGPT 式对话,持久化对话历史)
    this.version(11).stores({
      chatMessages: '++id, createdAt',
    })

    // v12: AI 学习规则表（LLM 判断 + 用户纠正沉淀，本地识别进化）
    // updatedAt 索引供 listLearningRules() 按最近更新排序（管理 UI 用）
    this.version(12).stores({
      learningRules: '++id, merchant, updatedAt',
    })

    // v13: LLM token 用量记录（C3 成本可观测；runTask 统一写入，设置页月度聚合）
    this.version(13).stores({
      llmUsage: '++id, createdAt',
    })

    // v14: transactions 增加 note 索引（R2 明细页备注搜索索引下推，startsWithIgnoreCase 前缀查询）
    // category 索引自 v1 即存在，此处不重复添加；纯加索引无数据迁移
    this.version(14).stores({
      transactions: '++id, date, category, type, note, [type+date], [date+amount+note]',
    })

    // v15: older transactions have no batch owner and can never be undone by a batch.
    this.version(15).stores({
      importDrafts: 'id, &fileHash, updatedAt',
      importBatches: 'id, createdAt',
    })

    this.version(16).stores({
      refundLinks: 'refundId, expenseId',
      reviewDecisions: 'key, month',
      monthClosures: '[month+version], month',
    })

    // ── 迁移框架说明 ──
    // 当前 16 个版本均为加表/加索引(纯 schema 变更,Dexie 自动处理,无需 upgrade)。
    // 未来若需字段重命名/类型变更/数据回填,新增 version 并链式 .upgrade():
    //   this.version(13).stores({ transactions: '++,date,category,type,[type+date],newField' })
    //     .upgrade(async (tx) => {
    //       await tx.table('transactions').toCollection().modify((t) => { t.newField = null })
    //     })
    // 表/索引契约 + CRUD 见 schema.test.ts(用 fake-indexeddb 跑)。
  }
}
