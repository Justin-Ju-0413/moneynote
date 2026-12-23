import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { SettingsPage } from './SettingsPage'
import { ToastProvider } from '@/components/ui/Toast'
import { LedgerContext } from '@/components/layout/ledger-context'
import { db } from '@/db'
import { defaultCategories, defaultSettings } from '@/db/seed'
import { recordLearning } from '@/nlp/learningRules'
import { CLEARED_TABLES } from '@/db/repos/maintenance'

const ledger = {
  today: '2026-12-23', month: '2026-12', hidden: false,
  enter: () => {}, toggle: () => {}, counts: {} as never,
}

function renderPage() {
  return render(
    <MemoryRouter>
      <LedgerContext.Provider value={ledger}>
        <ToastProvider>
          <SettingsPage />
        </ToastProvider>
      </LedgerContext.Provider>
    </MemoryRouter>,
  )
}

beforeEach(async () => {
  for (const name of CLEARED_TABLES) await db.table(name).clear()
  await Promise.all([db.backups.clear(), db.settings.clear(), db.categories.clear(), db.billTemplates.clear()])
  await db.categories.bulkAdd(defaultCategories)
  await db.settings.bulkAdd(defaultSettings)
})

describe('SettingsPage 危险区「清除所有数据」', () => {
  it('确认后清空学习规则 / AI 用量等数据，保留分类、设置与备份，并提示成功', async () => {
    const user = userEvent.setup()
    await db.transactions.add({ id: 1, amount: 20, category: 'food', date: '2026-12-01', type: 'expense', createdAt: 1, updatedAt: 1 })
    // 用当前时间：LLMUsage 挂载时会惰性清理 90 天前的记录，旧时间戳会让这条断言失去意义
    await db.llmUsage.add({ task: 'parse', model: 'm', promptTokens: 1, completionTokens: 1, totalTokens: 2, createdAt: Date.now() })
    await db.backups.add({ createdAt: 1, kind: 'manual', payload: '{}' })
    await db.settings.put({ key: 'llm.endpoint', value: 'https://api.example.com' })
    await recordLearning('格林豪泰', 'housing', 'manual', 1)
    expect(await db.learningRules.count()).toBe(1)
    expect((await db.categories.get('housing'))!.keywords).toContain('格林豪泰')

    renderPage()
    await user.click(screen.getByRole('tab', { name: '危险区' }))

    // 入口文案明确告知会删除学习规则 / AI 用量 / AI 建议 / 疑似重复记录，并说明保留项（含去重策略）
    const row = screen.getByText('清除所有数据').closest('div')!.parentElement!
    expect(row).toHaveTextContent('学习规则')
    expect(row).toHaveTextContent('AI 用量')
    expect(row).toHaveTextContent('AI 建议')
    expect(row).toHaveTextContent('疑似重复记录')
    expect(row).toHaveTextContent('核对记录')
    expect(row).toHaveTextContent('保留分类、模板、去重策略、设置与备份')
    await user.click(screen.getByText('清除所有数据'))

    const dialog = screen.getByRole('dialog', { name: '清除所有数据' })
    expect(dialog).toHaveTextContent('AI 用量记录、AI 建议、疑似重复记录、学习规则')
    expect(dialog).toHaveTextContent('分类、账单模板、去重策略、设置（含 AI 配置）和已有备份仍将保留')

    // 取消：数据不动
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await db.transactions.count()).toBe(1)

    await user.click(screen.getByText('清除所有数据'))
    await user.click(within(screen.getByRole('dialog', { name: '清除所有数据' })).getByRole('button', { name: '清除' }))

    await waitFor(() => expect(screen.getByText('数据已清除')).toBeInTheDocument())
    for (const name of CLEARED_TABLES) expect(await db.table(name).count(), name).toBe(0)
    expect(await db.backups.count()).toBe(1)
    expect(await db.settings.get('llm.endpoint')).toEqual({ key: 'llm.endpoint', value: 'https://api.example.com' })
    expect(await db.categories.count()).toBe(defaultCategories.length)
    expect((await db.categories.get('housing'))!.keywords).not.toContain('格林豪泰')
  })
})
