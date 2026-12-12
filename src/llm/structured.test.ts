import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { __setLLMTransport, cancelActiveLLMRequests, llmChat } from './client'
import { batchFormat } from './structured'
import { parseBatchResponse } from './prompt'
import { runLLMAudit } from './service'
import type { LLMConfig } from './types'
import type { Transaction } from '@/db/types'

const config: LLMConfig = { enabled: true, endpoint: 'https://fixture.invalid/v1/', model: 'test',
  apiKey: 'fake-key', maxTokens: 300, timeout: 1500, temperature: 0 }
let restore: (() => void) | undefined
afterEach(() => { restore?.(); restore = undefined; vi.useRealTimers() })

function transport(replies: Response[]) {
  const calls: Record<string, unknown>[] = []
  restore = __setLLMTransport(async (_, init) => {
    calls.push(JSON.parse(String(init?.body)))
    return replies.shift() ?? Response.json({ choices: [{ message: { content: '{}' } }] })
  })
  return calls
}
const refusal = (status: number) => Response.json({ error: { param: 'response_format', message: 'Unsupported parameter' } }, { status })
const ask = (model: string, outputMode?: LLMConfig['outputMode']) =>
  llmChat({ ...config, model, outputMode }, { messages: [{ role: 'user', content: 'fixture' }], responseFormat: batchFormat })

it('自动模式只在明确拒绝格式时降级，按端点与模型临时记忆，不额外探测', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  const calls = transport([refusal(400), refusal(422)])
  await ask('compat')
  await ask('compat')
  await ask('other')
  await llmChat({ ...config, endpoint: 'https://other.invalid', model: 'compat' }, { messages: [], responseFormat: batchFormat })
  vi.setSystemTime(Date.now() + 31 * 60_000)
  await ask('compat')
  expect(calls.map(body => (body.response_format as { type?: string })?.type)).toEqual([
    'json_schema', 'json_object', undefined, undefined, 'json_schema', 'json_schema', 'json_schema',
  ])
  expect(calls[0].response_format).toMatchObject({
    json_schema: { strict: true, schema: { type: 'object', required: ['items'], additionalProperties: false } },
  })
  expect(calls[0].messages).toEqual(calls[2].messages)
})

it('兼容与纯提示词模式可直接选择', async () => {
  const calls = transport([])
  await ask('manual', 'json_object')
  await ask('manual', 'text')
  expect(calls[0].response_format).toEqual({ type: 'json_object' })
  expect(calls[1]).not.toHaveProperty('response_format')
})

it.each([401, 403, 404, 429, 500, 503])('HTTP %d 不重复发送', async status => {
  const calls = transport([refusal(status)])
  expect((await ask('error-' + status)).errorKind).toBe('http')
  expect(calls).toHaveLength(1)
})

it('普通 400、非法 Schema、截断和拒绝都不会触发重发', async () => {
  const calls = transport([
    Response.json({ error: { message: 'invalid input' } }, { status: 400 }),
    Response.json({ error: { message: 'invalid schema: unsupported json_schema property' } }, { status: 400 }),
    Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }),
    Response.json({ choices: [{ message: { refusal: 'no', content: '{}' } }] }),
  ])
  for (let i = 0; i < 4; i++) expect((await ask('invalid')).content).toBeNull()
  expect(calls).toHaveLength(4)
})

it('保留凭据但已关闭 AI 时完全不发请求', async () => {
  const calls = transport([])
  await llmChat({ ...config, enabled: false }, { messages: [] })
  await runLLMAudit({ ...config, enabled: false }, [], 'audit')
  expect(calls).toHaveLength(0)
})

it('关闭时取消正在执行的请求，不继续尝试兼容格式', async () => {
  const mock = vi.fn((_: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')))
  }))
  restore = __setLLMTransport(mock)
  const pending = ask('in-flight')
  cancelActiveLLMRequests()
  expect((await pending).content).toBeNull()
  expect(mock).toHaveBeenCalledTimes(1)
})

it('批量输出按编号还原，缺行、重号和越界时不按错误位置分类', () => {
  const a = { index: 1, category: 'food', confidence: 0.95 }
  const b = { index: 2, category: 'salary', confidence: 0.9 }
  const parse = (items: unknown[]) => parseBatchResponse(JSON.stringify({ items }), 2)
  expect(parse([b,a]).map(item => item?.category)).toEqual(['food', 'salary'])
  expect(parse([a])).toEqual([null, null])
  expect(parse([b,b])).toEqual([null, null])
  expect(parse([{ ...a, index: 0 }, b])).toEqual([null, null])
  expect(parse([{ ...a, category: 'unknown' }, b])[0]).toBeNull()
  expect(parse([a, { ...b, confidence: 1.1 }])[1]).toBeNull()
  expect(parseBatchResponse('[{"category":"food","confidence":0.9}]', 2)).toEqual([null, null])
})

it('审计只引用实际发出的交易，排除错误分类、收支冲突和无效重复组', async () => {
  const tx: Transaction = { id: 1, date: '2026-12-02', type: 'expense', category: 'other', amount: 20,
    note: '手机号 13812345678', createdAt: 1, updatedAt: 1 }
  const rows = [tx, { ...tx, id: 2, type: 'income' as const }, { ...tx, id: 3, amount: 21 }, { ...tx, id: 4 }]
  const category = { type: 'category', transactionIds: [1], result: 'food', confidence: .9, reason: 'fixture' }
  const suggestions = [category, null, { ...category, result: 'salary' }, { ...category, transactionIds: [4] },
    { ...category, transactionIds: [1,2] }, { ...category, confidence: '1' },
    ...[[1,1], [1,2], [1,3], [1,99]].map(transactionIds => ({ ...category, type: 'duplicate', transactionIds }))]
  const calls = transport([Response.json({ choices: [{ message: { content: JSON.stringify({ suggestions }) } }] })])
  const result = await runLLMAudit(config, rows, 'audit', { batchSize: 3 })
  expect(result.suggestions).toHaveLength(1)
  expect(result.rejected).toBe(suggestions.length - 1)
  expect(calls[0].response_format).toMatchObject({ type: 'json_schema', json_schema: { name: 'moneynote_audit' } })
  expect(JSON.stringify(calls[0])).not.toContain('13812345678')
})

it('分类已正确时既不增加建议也不误报为无效结果', async () => {
  const tx: Transaction = { id: 8, type: 'income', amount: 32, category: 'refund', date: '2026-12-03', createdAt: 1, updatedAt: 1 }
  const content = JSON.stringify({ suggestions: [
    { type: 'category', transactionIds: [8], result: 'refund', confidence: 1, reason: '正确' },
  ] })
  transport([Response.json({ choices: [{ message: { content } }] })])
  const result = await runLLMAudit(config, [tx], 'categorize')
  expect(result).toMatchObject({ rejected: 0, suggestions: [], fallbackUsed: false })
})
