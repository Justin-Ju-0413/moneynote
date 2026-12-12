import { expect, it, vi, afterEach } from 'vitest'
import { recognizeWithModel } from './documentImport'
import { llmChat } from '@/llm/client'
vi.mock('@/llm/client', () => ({ llmChat: vi.fn() }))
afterEach(() => vi.resetAllMocks())
const config = { enabled: true, endpoint: 'https://example.invalid', model: 'test',
  apiKey: 'fixture', maxTokens: 200, temperature: 0, timeout: 3000 }
it('sends only the supplied page and marks incomplete model output for review', async () => {
  vi.mocked(llmChat).mockResolvedValue({ content: '[{"note":"unknown"}]' })
  const result = await recognizeWithModel(config, [{ number: 2, image: 'data:image/jpeg;base64,ABCD' }])
  expect(result).toMatchObject([{ location: '第 2 页 · AI', amount: '', date: '', reason: 'document' }])
  expect(vi.mocked(llmChat).mock.calls[0][1].messages[1].content).toEqual([
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,ABCD' } }])
})
it('distinguishes multiple model entries on the same page in receipts', async () => {
  vi.mocked(llmChat).mockResolvedValue({ content: '[{"note":"first"},{"note":"second"}]' })
  const rows = await recognizeWithModel(config, [{ number: 3, image: 'data:image/jpeg;base64,ABCD' }])
  expect(rows.map(row => row.location)).toEqual(['第 3 页 · AI 1', '第 3 页 · AI 2'])
})
it('rejects provider failures without creating a ledger entry', async () => {
  vi.mocked(llmChat).mockResolvedValue({ content: null, errorKind: 'http' })
  await expect(recognizeWithModel(config, [{ number: 1, image: 'data:image/jpeg;base64,AA' }])).rejects.toThrow()
})

