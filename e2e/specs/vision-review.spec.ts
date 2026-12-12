import { test, expect } from '@playwright/test'
import { configureLLM } from '../helpers/configure-llm'

test('在线识别只发送已选页，失败后保留用户修改', async ({ page }) => {
  await configureLLM(page)
  await page.goto('/settings')
  await page.getByRole('tab', { name: '数据', exact: true }).click()
  const sent: unknown[] = []
  await page.route('**/chat/completions', async route => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' })
  })
  await page.getByLabel('选择账单文件').setInputFiles('e2e/fixtures/bills/mixed.pdf')
  const dialog = page.getByRole('dialog', { name: '核对账单' })
  await dialog.getByText('查看第 2 页原图').click()
  const image = await dialog.getByRole('img', { name: '第 2 页', exact: true }).getAttribute('src')
  await dialog.getByLabel('交易说明').fill('保留我的修正')
  await dialog.getByLabel('选此页供在线识别').last().check()
  expect(sent).toHaveLength(0)
  await dialog.getByRole('button', { name: /确认将第 2 页发送至/ }).click()
  await expect(dialog.getByRole('status')).toContainText('识别未完成')
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ messages: [{ role: 'system' }, { content: [{ type: 'image_url', image_url: { url: image } }] }] })
  await expect(dialog.getByLabel('交易说明')).toHaveValue('保留我的修正')
})

test('模糊图片明确提示空页，用户可以手动补录', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('tab', { name: '数据', exact: true }).click()
  await page.getByLabel('选择账单文件').setInputFiles('e2e/fixtures/bills/blurred.jpg')
  const dialog = page.getByRole('dialog', { name: '核对账单' })
  await expect(dialog.getByText(/此页未识别到交易/)).toBeVisible()
  await dialog.getByLabel('交易日期').fill('2026-07-30')
  await dialog.getByLabel('交易金额').fill('4.5')
  await dialog.getByLabel('收支方向').selectOption('expense')
  await dialog.getByRole('button', { name: '保留为新交易' }).click()
  await expect(dialog.getByText(/支出 ¥4.50/)).toBeVisible()
  await dialog.getByRole('button', { name: '确认入账' }).click()
  await expect(page.getByText(/导入完成，新增 1 笔/)).toBeVisible()
})

