import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const { chromium } = createRequire(import.meta.url)('playwright')

export async function browser(run) {
  const instance=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  try {
    const context=await instance.newContext({viewport:{width:390,height:844}})
    const page=await context.newPage()
    page.setDefaultTimeout(8000)
    await page.goto('http://localhost:15612')
    await page.locator('.account').first().click()
    await page.locator('.nav-item').filter({hasText:'我的预约'}).click()
    await run(page,context)
  } finally { await instance.close() }
}

export async function select(page,o,B){
  const card=page.locator('.appointment').filter({hasText:'预约号 '+o.id+' ·'})
  await card.getByText('预约详情',{exact:true}).click()
  await page.getByText('改签预约',{exact:true}).click()
  await page.locator('.move-option').filter({hasText:'排班 '+B.id+' '}).first().click()
  await page.getByText(/原号.*释放/).first().waitFor()
}

export const story='US1', cases=['W1','W2','W3','W4']
export async function run(f){
  const {A,B,original}=await f.sample()
  await browser(async page=>{
    await page.route('**/reschedule-options',route=>route.abort(),{times:1})
    await page.locator('.appointment').filter({hasText:'预约号 '+original.id+' ·'}).getByText('预约详情').click()
    await page.getByText('改签预约',{exact:true}).click()
    await page.getByText('重新查号',{exact:true}).click()
    await page.locator('.move-option').first().waitFor()
    await page.getByText('放弃改签',{exact:true}).click()
    assert.deepEqual(f.inventory(A,B),[0,1])
    await page.getByText('改签预约',{exact:true}).click()
    await page.locator('.move-option').filter({hasText:'排班 '+B.id+' '}).first().click()
    await page.getByText(/原号.*释放/).first().waitFor()
    await page.getByText('确认改签',{exact:true}).click()
    await page.getByText(/改签成功/).first().waitFor()
    assert.deepEqual(f.inventory(A,B),[1,0])
  })
}
