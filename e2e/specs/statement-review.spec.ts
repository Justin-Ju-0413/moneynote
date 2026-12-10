import { test, expect } from '@playwright/test'

test('微信 Excel 逐行解释异常、退款、文件内重复和规则过滤', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('tab', { name: '数据', exact: true }).click()
  await page.getByLabel('选择账单文件').setInputFiles('e2e/fixtures/bills/wechat-review.xlsx')
  const review = page.getByRole('dialog', { name: '核对账单' })
  await expect(review.getByText(/预计新增 2 笔 · 收入 ¥12.50 · 支出 ¥12.50/)).toBeVisible()
  await expect(review.getByText(/待核对 3 笔 · 重复 1 笔 · 过滤 1 笔/)).toBeVisible()
  await expect(review.getByText(/相似记录.*午餐/)).toBeVisible()
  for (let i = 0; i < 3; i++) await review.getByRole('button', { name: '跳过此行' }).first().click()
  await review.getByRole('button', { name: '确认入账' }).click()
  const result = page.getByRole('dialog', { name: '导入结果' })
  await result.getByText(/逐行回执（用户跳过 3 笔）/).click()
  await expect(result.getByText('第 3 行 · 重复跳过')).toBeVisible()
  await expect(result.getByText('第 8 行 · 规则过滤')).toBeVisible()
})

