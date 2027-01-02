import assert from 'node:assert/strict'
import { browser,select } from './selection-web.mjs'
export const story='US2', cases=['W21']
export async function run(f) {
  for (const reverse of [false,true]) {
    const {B,C,original}=await f.sample()
    await browser(async (page,context)=>{
      const other=await context.newPage()
      await other.goto('http://localhost:15612')
      await other.locator('.nav-item').filter({hasText:'我的预约'}).click()
      await Promise.all([select(page,original,B),select(other,original,C)])
      // 让服务端真实提交，拦住两个自动核实响应，再交换响应到达顺序。
      const gates=[Promise.withResolvers(),Promise.withResolvers()]
      const arrived=[Promise.withResolvers(),Promise.withResolvers()]
      await context.route('**/reschedules/requests/**',async route=>{
        const n=Number(new URL(route.request().url()).searchParams.get('targetSlotId'))===B.id?0:1
        arrived[n].resolve()
        await gates[n].promise
        await route.continue()
      })
      await context.route('**/reschedule',async route=>{await route.fetch();await route.abort()})
      const count=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('clinic-move:')).length)
      await Promise.all([page,other].map(p=>p.getByText('确认改签',{exact:true}).click()))
      await Promise.all(arrived.map(a=>a.promise))
      assert.equal(await count(),2)
      const first=Number(reverse)
      gates[first].resolve()
      await page.waitForFunction(()=>Object.keys(localStorage).filter(k=>k.startsWith('clinic-move:')).length===1)
      gates[1-first].resolve()
      await page.waitForFunction(()=>!Object.keys(localStorage).some(k=>k.startsWith('clinic-move:')))
      assert.equal(f.inventory(B,C).reduce((a,b)=>a+b),1)
      assert.equal(f.sql('SELECT COUNT(*) FROM appointment_reschedule WHERE source_appointment_id='+original.id),'2')
    })
  }
}
