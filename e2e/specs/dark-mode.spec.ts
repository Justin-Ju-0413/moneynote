import { test, expect, type Page, type Locator } from '@playwright/test'

async function checkContrast(control: Locator) {
  await expect(control).toBeVisible()
  await expect.poll(() => control.evaluate(el => {
    function luminance(color: string) {
      const channels = color.match(/[\d.]+/g)?.map(value => Number(value) / 255) ?? []
      const [r, g, b] = channels.map(n => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const style = getComputedStyle(el)
    if (style.backgroundColor === 'rgba(0, 0, 0, 0)') return 0
    const fg = luminance(style.color)
    const bg = luminance(style.backgroundColor)
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
  })).toBeGreaterThanOrEqual(4.5)
}

for (const colorScheme of ['dark', 'light'] as const) {
  test(colorScheme + ' 主题的导航、快记、筛选和月报主按钮保持清晰', async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme)
    await checkContrast(page.locator('aside a[aria-current="page"]'))
    await page.getByRole('button', { name: '快速记账' }).click()
    const dialog = page.getByRole('dialog', { name: '快速记账' })
    await checkContrast(dialog.getByRole('button', { name: '支出', exact: true }))
    await dialog.getByRole('button', { name: '取消' }).click()
    await page.getByRole('link', { name: '本月报告' }).click()
    const download = page.getByRole('button', { name: '导出月报' })
    await checkContrast(download)
    await download.hover()
    await checkContrast(download)
    await page.getByRole('link', { name: '查看整月明细' }).click()
    await checkContrast(page.getByRole('button', { name: '本月', exact: true }))
  })
}

/** 设置页切到「外观」组并等外观卡渲染 */
async function openAppearance(page: Page): Promise<void> {
  await page.goto('/settings')
  await page.getByRole('tab', { name: '外观', exact: true }).click()
  await page.getByText('选择浅色、深色或跟随系统自动切换').waitFor()
}

test.describe('深色模式', () => {
  test('三态切换写入 data-theme,清除 localStorage 后跟随系统', async ({ page }) => {
    await openAppearance(page)

    // 切深色 → html[data-theme="dark"]，chip 呈选中态
    await page.getByRole('button', { name: '深色', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.getByRole('button', { name: '深色', exact: true })).toHaveAttribute('aria-pressed', 'true')

    // 切回浅色 → light，且偏好写入 localStorage
    await page.getByRole('button', { name: '浅色', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await page.evaluate(() => localStorage.getItem('appearance'))).toBe('light')

    // 删除 localStorage → 跟随系统：emulateMedia dark + 重载后自动应用深色
    await page.evaluate(() => localStorage.removeItem('appearance'))
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // 系统切回亮色仍为「跟随系统」态 → 重载后回到 light
    await page.emulateMedia({ colorScheme: 'light' })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    // 跟随系统 chip 恢复选中（localStorage 已清，默认态即 system）
    await page.getByRole('tab', { name: '外观', exact: true }).click()
    await expect(page.getByRole('button', { name: '跟随系统' })).toHaveAttribute('aria-pressed', 'true')
  })
})
