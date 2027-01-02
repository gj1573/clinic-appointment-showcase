import assert from 'node:assert/strict'
import {browser,select} from './selection-web.mjs'
export const story='US2', cases=['W19','W20']
export async function run(f) {
  for(const phase of ['success','rejected','unknown']){
    const {B,original}=await f.sample()
    await browser(async page=>{
      await select(page,original,B)
      if(phase==='rejected') await f.book(B,await f.profile())
      const posts=[]
      await page.route('**/reschedule',async route=>{
        posts.push(route.request().postDataJSON())
        if(posts.length>1) return route.continue()
        if(phase!=='unknown') await route.fetch()
        await route.abort()
      })
      const query=page.waitForResponse('**/reschedules/requests/**')
      await page.getByText('确认改签',{exact:true}).click()
      await query
      assert.equal(posts.length,1)
      if(phase==='unknown'){
        await page.getByText('重试原改签',{exact:true}).first().click()
        await page.getByText(/改签成功/).first().waitFor()
        assert.deepEqual(posts[0],posts[1])
      } else await page.getByText(phase==='success'?/改签成功/:/目标排班已满/).first().waitFor()
    })
  }
}
