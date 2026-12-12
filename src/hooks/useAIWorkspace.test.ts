import 'fake-indexeddb/auto'
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { db } from '@/db'
import { __setLLMTransport } from '@/llm/client'
import { encryptApiKey } from '@/llm/crypto'
import { useAIWorkspace } from './useAIWorkspace'
import { useLLMForm } from './useLLMForm'

let reset: (() => void) | undefined
beforeEach(async () => {
  for (const table of [db.transactions, db.settings, db.aiSuggestions, db.auditCache]) await table.clear()
  await db.settings.bulkPut([
    { key: 'llm.enabled', value: true },
    { key: 'llm.endpoint', value: 'https://example.invalid' },
    { key: 'llm.model', value: 'demo' },
    { key: 'llm.apiKey', value: await encryptApiKey('unit-test-only') },
  ])
  await db.transactions.bulkAdd([1, 2].map(id => ({ id, amount: 1250, note: '虚构商户',
    date: id === 1 ? '2026-12-12' : '2026-11-02', category: 'other', type: 'expense' as const,
    createdAt: 1, updatedAt: 1 })))
})
afterEach(() => { reset?.(); reset = undefined })

async function workspace() {
  const { result } = renderHook(() => useAIWorkspace())
  await waitFor(() => expect(result.current.hasApiKey).toBe(true))
  return result
}

function reply(data: unknown) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] })
}

it('同一时刻触发两次，只发一次请求。有效的空响应可复用，强制刷新和隐私切换可重跑', async () => {
  let requests = 0
  reset = __setLLMTransport(async () => { requests++; return reply({ suggestions: [] }) })
  const result = await workspace()
  await act(async () => { await Promise.all([result.current.runTask('audit'), result.current.runTask('audit')]) })
  expect(requests).toBe(1)
  await act(async () => { await result.current.runTask('audit') })
  expect(result.current.notice).toContain('命中缓存')
  expect(requests).toBe(1)
  act(() => result.current.setForceRefresh(true))
  await act(async () => { await result.current.runTask('audit') })
  expect(requests).toBe(2)
  act(() => result.current.setForceRefresh(false))
  await act(async () => { await result.current.saveConfig({ privacyMode: false }) })
  await act(async () => { await result.current.runTask('audit') })
  expect(requests).toBe(3)
  expect(await db.aiSuggestions.count()).toBe(0)
  await act(async () => { await result.current.clearAll() })
  expect(await db.auditCache.count()).toBe(0)
})

it('按月提取，不发送其他月份，缺少月份时不会分析整个账本', async () => {
  const sent: number[][] = []
  reset = __setLLMTransport(async (_, init) => {
    const body = JSON.parse(String(init?.body))
    const ids = JSON.parse(body.messages[1].content).transactions.map((t: { id: number }) => t.id)
    sent.push(ids)
    return reply({ suggestions: [{ type: 'summary', confidence: .9, result: '摘要', reason: '测试', transactionIds: ids }] })
  })
  const result = await workspace()
  act(() => result.current.setSelectedMonth('2026-12'))
  await act(async () => { await result.current.runTask('analyzeMonth') })
  expect(sent).toEqual([[1]])
  expect(result.current.streamingSummary).toBeNull()
  act(() => result.current.setSelectedMonth(''))
  await act(async () => { await result.current.runTask('analyzeMonth') })
  expect(result.current.error).toContain('月份')
  expect(sent).toHaveLength(1)
})

it('失败时提供本地建议且不缓存，后续联机任务可恢复', async () => {
  let calls = 0
  reset = __setLLMTransport(async () => {
    if (++calls === 1) return Response.json({}, { status: 429 })
    return reply({ suggestions: [] })
  })
  const result = await workspace()
  await act(async () => { await result.current.runTask('audit') })
  expect(result.current.notice).toContain('改用本地')
  expect(await db.auditCache.count()).toBe(0)
  const items = await db.aiSuggestions.toArray()
  expect(items).toHaveLength(2)
  expect(items.every(s => s.source === 'local')).toBe(true)
  await act(async () => { await result.current.dismissSuggestion(items[0].id!) })
  await act(async () => { await result.current.cleanupProcessed() })
  expect(await db.aiSuggestions.count()).toBe(1)
  await act(async () => { await result.current.runTask('audit') })
  expect(calls).toBe(2)
  expect(result.current.error).toBeNull()
})

it('切换服务不会带走旧密钥。测试连接使用新配置，关闭后不保留发送权限', async () => {
  const { result } = renderHook(() => useLLMForm())
  await waitFor(() => expect(result.current.form.enabled).toBe(true))
  expect(result.current.form.apiKey).toBe('unit-test-only')
  act(() => result.current.selectPreset('custom'))
  expect(result.current.form.apiKey).toBe('')
  act(() => result.current.patchForm({ endpoint: 'https://new.invalid/v1', model: 'new-model', apiKey: 'other-test' }))
  let endpoint = ''
  reset = __setLLMTransport(async (url, init) => {
    endpoint = String(url)
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer other-test')
    return reply({ category: 'food', type: 'expense', amount: 1 })
  })
  await act(async () => { expect((await result.current.test())?.success).toBe(true) })
  expect(endpoint).toBe('https://new.invalid/v1/chat/completions')
  expect((await db.settings.get('llm.apiKey'))?.value).not.toBe('other-test')
  await act(async () => { await result.current.toggle() })
  expect((await db.settings.get('llm.enabled'))?.value).toBe(false)
  expect(result.current.draftLLMConfig).toBeUndefined()
  await act(async () => { await result.current.toggle() })
  expect(result.current.draftLLMConfig).toBeUndefined()
  await act(async () => { expect(await result.current.save()).toBe(true) })
  await waitFor(() => expect(result.current.draftLLMConfig?.enabled).toBe(true))
})
