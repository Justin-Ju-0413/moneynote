import { useRef, useState } from 'react'
import dayjs from 'dayjs'
import type { ChangeEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '@/db'
import { deleteLearningRule, cleanupColdRules, exportLearningRules, importLearningRules } from '@/nlp/learningRules'
import { useCategories } from '@/hooks/useCategories'
import { useToast } from '@/components/ui/toast-context'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { downloadFile } from '@/utils/export'
import type { LearningRule } from '@/db/types'

// 学习规则管理：展示 AI 沉淀的商户→分类映射，可删除（防学错）
// 规则命中与节省在线请求的次数不同，仅展示实际记录的命中次数。
// B4：独立导出/导入（导入跳过已存在）
export function LearningRulesManager() {
  const rules = (useLiveQuery(
    () => db.learningRules.orderBy('updatedAt').reverse().toArray(),
  ) ?? []) as LearningRule[]
  const { getInfo, byId } = useCategories()
  const [search, setSearch] = useState('')
  const [source, setSource] = useState('')
  const query = search.trim().toLowerCase()
  const visible = rules.filter(rule => (!source || rule.source === source) &&
    (!query || rule.merchant.toLowerCase().includes(query) || getInfo(rule.category).name.toLowerCase().includes(query)))
  const { showToast } = useToast()
  const [confirmCleanup, setConfirmCleanup] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const handleDelete = async (id: number) => {
    await deleteLearningRule(id)
    showToast('规则已删除')
  }

  const handleCleanup = async () => {
    setConfirmCleanup(false)
    const removed = await cleanupColdRules(180)
    showToast(removed > 0 ? `已清理 ${removed} 条冷规则` : '没有 180 天未命中的规则')
  }

  const handleExport = async () => {
    const json = await exportLearningRules()
    const date = dayjs().format('YYYY-MM-DD')
    downloadFile(json, `moneynote-learning-rules_${date}.json`, 'application/json')
    showToast('学习规则已导出')
  }

  const handleImportClick = () => {
    importInputRef.current?.click()
  }

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // 允许重复选择同一文件
    if (!file) return
    try {
      const text = await file.text()
      const { imported, skipped } = await importLearningRules(text)
      showToast(imported > 0 ? `导入 ${imported} 条${skipped > 0 ? `，跳过 ${skipped} 条已存在` : ''}` : `没有可导入的规则${skipped > 0 ? `（跳过 ${skipped} 条已存在）` : ''}`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败', 'error')
    }
  }

  const totalHits = rules.reduce((sum, r) => sum + (r.matchCount ?? 0), 0)

  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs text-accent font-medium">学习规则</h3>
        <div className="flex gap-2 shrink-0">
          <button className="text-[11px] text-accent hover:underline" onClick={handleExport}>导出</button>
          <button className="text-[11px] text-accent hover:underline" onClick={handleImportClick}>导入</button>
        </div>
      </div>
      <input ref={importInputRef} type="file" accept=".json" className="hidden" onChange={handleImportFile} />
      <p className="text-[11px] text-text-muted mt-1">
        按商户和收支方向分别学习，同一商户的人工修正优先
        {rules.length > 0 && (
          <span className="text-primary-500"> · {rules.length} 条规则 · 累计命中 {totalHits} 次</span>
        )}
      </p>
      <p className="text-[11px] text-text-muted mt-1">规则含消费习惯，导出文件请妥善保管</p>
      {rules.length === 0 && (
        <p className="text-[11px] text-text-muted mt-1">暂无已学规则。</p>
      )}
      {rules.length > 0 && (
        <>
          <div className="mt-3 flex gap-2">
            <input type="search" aria-label="搜索学习规则" value={search} placeholder="搜索商户或分类"
              className="min-w-0 flex-1 rounded-input border border-primary-300/60 bg-bg px-3 py-2 text-xs"
              onChange={e => setSearch(e.target.value)} />
            <select aria-label="筛选规则来源" className="rounded-input border border-primary-300/60 bg-bg px-2 text-xs"
              value={source} onChange={e => setSource(e.target.value)}>
              <option value="">全部来源</option><option value="manual">人工确认</option><option value="llm">模型分类</option>
            </select>
          </div>
          <div className="mt-3 max-h-96 space-y-1.5 overflow-y-auto">
            {!visible.length && <p className="py-2 text-xs text-text-muted">没有匹配的规则</p>}
            {visible.map((r) => (
              <div key={r.id} className="flex items-center justify-between px-3 py-2 rounded-button border border-primary-200/30">
                <div className="min-w-0 flex-1 space-y-1 pr-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="max-w-full truncate font-medium">{r.merchant}</span>
                    <span className="text-text-secondary">→ {byId.has(r.category)
                      ? (byId.get(r.category)?.type === 'income' ? '收入' : '支出') + ' · ' + getInfo(r.category).name
                      : '分类已删除'}</span>
                  </div>
                  <div className="flex flex-wrap gap-x-2 text-[11px] text-text-muted">
                    <span className="text-accent">{r.source === 'manual' ? '手动' : '模型'}</span>
                    <span>学习 {r.hitCount} 次 · 命中 {r.matchCount ?? 0} 次</span>
                    <span>{r.lastHitAt ? '最近命中' : '更新于'} {dayjs(r.lastHitAt ?? r.updatedAt).format('YYYY-MM-DD')}</span>
                  </div>
                </div>
                <button className="text-[11px] text-danger hover:underline shrink-0" onClick={() => handleDelete(r.id!)}>删除</button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex justify-end">
            <button className="text-[11px] text-text-muted hover:text-accent" onClick={() => setConfirmCleanup(true)}>
              清理 180 天未命中规则
            </button>
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirmCleanup}
        title="清理冷规则"
        message="将删除 180 天内从未命中的学习规则（旧数据无命中记录的不受影响），同时撤回其提炼的分类关键词。确定继续？"
        confirmText="清理"
        danger
        onConfirm={handleCleanup}
        onCancel={() => setConfirmCleanup(false)}
      />
    </Card>
  )
}
