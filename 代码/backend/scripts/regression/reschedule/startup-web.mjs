import assert from 'node:assert/strict'
import {browser,select} from './selection-web.mjs'
export const story='US2', cases=['W22']
export async function run(f) {
  const {B,original}=await f.sample()
  await browser(async page=>{
    await select(page,original,B)
    let posts=0
    await page.route('**/reschedule',route=>{posts++;return route.abort()})
    await page.evaluate(()=>{
      const save=Storage.prototype.setItem
      Storage.prototype.setItem=function(k,v){
        if(k.startsWith('clinic-move:')) throw new Error('storage full')
        return save.call(this,k,v)
      }
      window.restoreStorage=()=>{ Storage.prototype.setItem=save }
    })
    await page.getByText('确认改签',{exact:true}).click()
    await page.getByText(/无法保存本次改签/).waitFor()
    assert.equal(posts,0)
    await page.evaluate(()=>window.restoreStorage())
    await page.getByText('重新查号',{exact:true}).click()
    await page.locator('.move-option').filter({hasText:'排班 '+B.id+' '}).first().click()
    await page.getByText('确认改签',{exact:true}).click()
    await page.getByText('查询结果',{exact:true}).first().waitFor()
    await page.evaluate(()=>{
      localStorage.removeItem('clinic-patient-account')
      localStorage.setItem('clinic-patient-token','expired')
      localStorage.setItem('clinic-move:other:999:123:invalid','{}')
    })
    await page.reload()
    await page.locator('.account').last().click()
    await page.locator('.nav-item').filter({hasText:'我的预约'}).click()
    await page.locator('.connection').waitFor()
    assert.equal(await page.getByText('重试原改签').count(),0)
    await page.reload()
    const query=page.waitForResponse('**/reschedules/requests/**')
    await page.locator('.account').first().click()
    await query
    await page.getByText('重试原改签',{exact:true}).first().waitFor()
    assert.equal(posts,1)
  })
}
