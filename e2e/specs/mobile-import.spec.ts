import { expect, test } from '@playwright/test'

test('手机上修改金额列、核对异常并确认入账', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('tab', { name: '数据', exact: true }).click()
  await page.getByLabel('选择账单文件').setInputFiles({ name: 'bank.csv', mimeType: 'text/csv',
    buffer: Buffer.from('交易日期,金额,实际扣款,收支,备注\n2026-07-01,200.00,18.50,支出,早餐\n2026-02-30,100.00,9.50,支出,异常日期') })
  const mapping = page.getByRole('dialog', { name: '确认列映射' })
  await mapping.getByRole('row').filter({ hasText: '实际扣款' }).getByRole('combobox').selectOption('amount')
  await expect(mapping.getByText(/-18.5/)).toBeVisible()
  await mapping.getByRole('button', { name: '下一步：核对账单' }).click()
  const review = page.getByRole('dialog', { name: '核对账单' })
  await expect(review.getByText(/待核对 1 笔/)).toBeVisible()
  await expect(review.getByRole('button', { name: '确认入账' })).toBeDisabled()
  await review.getByLabel('交易日期').fill('2026-02-28')
  await review.getByRole('button', { name: '保留为新交易' }).click()
  await expect(review.getByText(/支出 ¥28.00/)).toBeVisible()
  await review.getByRole('button', { name: '确认入账' }).click()
  await expect(page.getByText(/导入完成，新增 2 笔/)).toBeVisible()
})

