import { expect, test, type Page } from '@playwright/test'

async function settings(page: Page) {
  await page.goto('/settings')
  await page.getByRole('tab', { name: '数据', exact: true }).click()
}
test('取消、重新导入和外部快照恢复', async ({ page, browser }) => {
  await settings(page)
  const input = page.getByLabel('选择账单文件')
  await input.setInputFiles('public/sample-data.csv')
  await page.getByRole('button', { name: '下一步：核对账单' }).click()
  await expect(page.getByText(/预计新增 3 笔 · 收入 ¥500.00 · 支出 ¥24.50/)).toBeVisible()
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await input.setInputFiles('public/sample-data.csv')
  await expect(page.getByText(/预计新增 3 笔/)).toBeVisible()
  await page.getByRole('button', { name: '确认入账' }).click()
  await expect(page.getByRole('dialog', { name: '导入结果' })).toBeVisible()
  await settings(page)
  await input.setInputFiles('public/sample-data.csv')
  await expect(page.getByText(/重复 3 笔/)).toBeVisible()
  await page.getByRole('button', { name: '确认入账' }).click()
  await expect(page.getByRole('dialog', { name: '导入结果' })).toBeVisible()
  await settings(page)
  await page.evaluate(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }))
  await page.getByRole('button', { name: '立即备份' }).click()
  await expect(page.getByRole('button', { name: '导出该备份到文件' }).first()).toBeVisible()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出该备份到文件' }).first().click()
  const path = await (await download).path()
  const fresh = await browser.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const other = await fresh.newPage()
    await settings(other)
    await other.getByLabel('选择备份文件').setInputFiles(path!)
    await other.getByRole('dialog').getByRole('button', { name: '恢复', exact: true }).click()
    await expect(other.getByText(/已恢复，刷新页面/)).toBeVisible()
    await other.getByLabel('选择账单文件').setInputFiles('public/sample-data.csv')
    await expect(other.getByText(/重复 3 笔/)).toBeVisible()
  } finally { await fresh.close() }
})

