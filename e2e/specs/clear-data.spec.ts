import { test, expect } from '@playwright/test'

// 危险区「清除所有数据」：清空交易 / 学习规则 / 缓存等，保留备份与设置
test.describe('设置页 危险区', () => {
  test('清除所有数据会清空交易与学习规则，保留已有备份', async ({ page }) => {
    // 准备：聊天记一笔（本地 NLP 回退，无需 LLM），生成交易 + manual 学习规则
    await page.goto('/')
    await page.getByLabel('和助手聊聊').fill('测试商户奶茶20')
    await page.getByRole('button', { name: '发送' }).click()
    await page.getByRole('button', { name: '确认记录' }).click()
    await page.getByText('已记录').waitFor()

    // 数据组：创建一份手动备份
    await page.goto('/settings')
    await page.getByRole('tab', { name: '数据', exact: true }).click()
    await page.getByRole('button', { name: '立即备份' }).click()
    await page.getByText('已创建备份').waitFor()
    await expect(page.getByText('手动', { exact: true })).toBeVisible()

    // AI 组：学习规则存在
    await page.getByRole('tab', { name: 'AI 与隐私', exact: true }).click()
    await expect(page.getByText('测试商户奶茶')).toBeVisible()

    // 危险区：入口文案说明范围 → 确认弹窗 → 清除
    await page.getByRole('tab', { name: '危险区', exact: true }).click()
    await expect(page.getByText(/保留分类、模板、去重策略、设置与备份/)).toBeVisible()
    await page.getByText('清除所有数据', { exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '清除所有数据' })
    await dialog.waitFor()
    await expect(dialog.getByText(/学习规则/)).toBeVisible()
    await dialog.getByRole('button', { name: '清除', exact: true }).click()
    await page.getByText('数据已清除').waitFor()

    // 学习规则已清空
    await page.getByRole('tab', { name: 'AI 与隐私', exact: true }).click()
    await expect(page.getByText('暂无已学规则')).toBeVisible()
    await expect(page.getByText('测试商户奶茶')).toHaveCount(0)

    // 数据组：交易记录数归零，备份仍在
    await page.getByRole('tab', { name: '数据', exact: true }).click()
    await expect(page.getByText('交易记录数').locator('..')).toContainText('0 笔')
    await expect(page.getByText('手动', { exact: true })).toBeVisible()

    // 明细页：交易已不存在（先等页面渲染完成，空列表的首屏文案才是有效证据）
    await page.goto('/history')
    await expect(page.getByText('暂无记录')).toBeVisible()
    await expect(page.getByText('测试商户奶茶')).toHaveCount(0)
  })
})
