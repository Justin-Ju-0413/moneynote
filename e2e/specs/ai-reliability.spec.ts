import { test, expect, type Page } from '@playwright/test'
import { configureLLM } from '../helpers/configure-llm'

async function seed(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: '快速记账' }).click()
  const form = page.getByRole('dialog', { name: '快速记账' })
  await form.getByLabel('记账金额').fill('1250.50')
  await form.getByLabel('记账备注').fill('示例商户 13812345678')
  await form.getByRole('button', { name: '确认入账' }).click()
  await expect(form).toHaveCount(0)
  await configureLLM(page)
}

async function openWorkspace(page: Page) {
  await page.goto('/ai-workspace')
  await expect(page.getByText(/已配置在线 AI/)).toBeVisible()
}

test('停用后重载仍为本地模式，保留配置但聊天和审计均不调用模型', async ({ page }) => {
  const calls: string[] = []
  await page.route('**/chat/completions', route => {
    calls.push(route.request().url())
    return route.abort()
  })
  await seed(page)
  const toggle = page.getByRole('switch', { name: 'AI 智能解析' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await page.reload()
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await page.goto('/ai-workspace')
  await expect(page.getByText('本地模式 · 共 1 笔流水')).toBeVisible()
  await page.getByRole('button', { name: '综合审计' }).click()
  await expect(page.getByRole('status')).toContainText('仅使用本地规则')
  await expect(page.getByText(/本地规则 · 置信度/)).toBeVisible()
  await page.goto('/')
  await page.getByPlaceholder(/和助手聊聊/).fill('地铁6')
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.getByRole('button', { name: '确认记录' })).toBeVisible()
  expect(calls).toEqual([])
  await page.goto('/settings')
  await toggle.click()
  await expect(page.getByPlaceholder('sk-...')).toHaveValue('sk-e2e-test')
})

test('模型不支持严格结果时自动兼容，脱敏不变，命中缓存及强制刷新不堆叠建议', async ({ page }) => {
  const formats: string[] = []
  const requests: string[] = []
  await page.route('**/chat/completions', async route => {
    const body = route.request().postDataJSON()
    formats.push(body.response_format?.type)
    requests.push(body.messages[1].content)
    if (formats.length === 1) {
      await route.fulfill({ status: 400, json: { error: { message: 'json_schema is not supported' } } })
      return
    }
    const id = JSON.parse(body.messages[1].content).transactions[0].id
    const row = { type: 'category', transactionIds: [id], result: 'food', confidence: .95, reason: '示例分类' }
    const content = JSON.stringify({ suggestions: [row, row] })
    await route.fulfill({ json: { choices: [{ message: { content } }] } })
  })
  await seed(page)
  await openWorkspace(page)
  const task = page.getByRole('button', { name: '综合审计' })
  await task.click()
  await expect(page.getByText(/新增 1 条建议/)).toBeVisible()
  await expect(page.getByRole('button', { name: '应用', exact: true })).toHaveCount(1)
  expect(formats).toEqual(['json_schema', 'json_object'])
  expect(requests[0]).toBe(requests[1])
  expect(requests[0]).not.toContain('13812345678')
  await task.click()
  await expect(page.getByRole('status')).toContainText('命中缓存')
  expect(formats).toHaveLength(2)
  await page.getByLabel(/强制刷新/).check()
  await task.click()
  await expect(page.getByRole('status')).toContainText('在线分析完成')
  expect(formats).toEqual(['json_schema', 'json_object', 'json_object'])
  await expect(page.getByRole('button', { name: '应用', exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: '忽略', exact: true }).click()
  await expect(page.getByText('暂无待审核建议')).toBeVisible()
  await page.getByLabel(/强制刷新/).uncheck()
  await task.click()
  await expect(page.getByRole('status')).toContainText('命中缓存')
  await expect(page.getByText('暂无待审核建议')).toBeVisible()
  expect(formats).toHaveLength(3)
})

test('错误编号和收入分类被拦截，兼容模式保留，临时失败不会污染下一次结果', async ({ page }) => {
  const formats: string[] = []
  await page.route('**/chat/completions', async route => {
    const body = route.request().postDataJSON()
    formats.push(body.response_format?.type)
    if (formats.length === 1) return route.fulfill({ status: 429, json: {} })
    const id = JSON.parse(body.messages[1].content).transactions[0].id
    const row = { type: 'category', transactionIds: [id], result: 'salary', confidence: .95, reason: 'fixture' }
    const content = JSON.stringify({ suggestions: [row, { ...row, result: 'food', transactionIds: [9999] }] })
    await route.fulfill({ json: { choices: [{ message: { content } }] } })
  })
  await seed(page)
  await page.reload()
  await page.getByLabel('分类与审计输出格式').selectOption('json_object')
  await page.getByRole('button', { name: '保存配置' }).click()
  await expect(page.getByText('配置已保存')).toBeVisible()
  await openWorkspace(page)
  const task = page.getByRole('button', { name: '综合审计' })
  await task.click()
  await expect(page.getByRole('status')).toContainText('改用本地规则')
  expect(formats).toEqual(['json_object'])
  await task.click()
  await expect(page.getByText(/已过滤 2 条无效建议/)).toBeVisible()
  expect(formats).toEqual(['json_object', 'json_object'])
  await expect(page.getByRole('button', { name: '应用', exact: true })).toHaveCount(0)
})
