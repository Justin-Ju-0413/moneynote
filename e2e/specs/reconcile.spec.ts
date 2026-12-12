import { test, expect } from '@playwright/test'

test('同额同向消费进核对列表，预览、合并和撤销均更新统计',async({page})=>{
  await page.goto('/')
  for(const note of ['咖啡','咖啡店']){
    await page.getByRole('button',{name:'快速记账'}).click()
    const form=page.getByRole('dialog')
    await form.getByLabel('记账金额').fill('28')
    await form.getByLabel('记账备注').fill(note)
    await form.getByRole('button',{name:'餐饮',exact:true}).click()
    await form.getByRole('button',{name:'确认入账'}).click()
    await expect(form).toHaveCount(0)
  }
  await page.getByRole('link',{name:/疑似重复/}).click()
  await expect(page.getByText('本月支出减少',{exact:false})).toBeVisible()
  await page.getByRole('button',{name:'预览合并'}).click()
  await expect(page.getByRole('dialog')).toContainText('删除')
  await page.getByRole('button',{name:'确认合并'}).click()
  await expect(page.getByText('没有待处理事项')).toBeVisible()
  await page.getByRole('button',{name:'撤销'}).click()
  await expect(page.getByRole('button',{name:'预览合并'})).toBeVisible()
})
