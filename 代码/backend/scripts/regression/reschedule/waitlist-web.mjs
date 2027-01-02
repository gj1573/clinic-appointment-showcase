import assert from 'node:assert/strict'
import {browser} from './selection-web.mjs'
import {setup} from './waitlist.mjs'
export const story='US3',cases=['W9','W11']
export async function run(f) {
  const {A,first,second,go,row,original}=await setup(f)
  f.expect(await go(),200)
  await browser(async (page,context)=>{
    await page.locator('.appointment').filter({hasText:'预约号 '+original.id+' ·'}).getByText('已改签').waitFor()
    const list=()=>page.locator('.nav-item').filter({hasText:'我的候补'}).click()
    await list()
    const entry=id=>page.locator('.entry').filter({hasText:'候补 '+id+' ·'})
    await entry(second.id).getByText('等待递补').waitFor()
    assert.equal(await entry(first.id).count(),0)
    await page.locator('.logout').click()
    await page.locator('.account').last().click()
    await list()
    await entry(first.id).getByText('已预留').waitFor()
    assert.equal(await entry(second.id).count(),0)
    f.expect(await f.get(f.patientPath+'/'+row(first)[1],f.a),404)
    const web=await context.newPage()
    await web.setViewportSize({width:1280,height:920})
    await web.clock.setFixedTime(new Date(A.date+'T08:00:00+08:00'))
    await web.goto('http://localhost:15611')
    await web.fill('#username','admin')
    await web.fill('#password',f.demo)
    await web.locator('.login-button').click()
    await web.locator('tr').filter({hasText:'排班 '+A.id}).getByText('排班详情').first().click()
    await web.getByText('等待 1 人 · 已预留 1 人').first().waitFor()
  })
}
