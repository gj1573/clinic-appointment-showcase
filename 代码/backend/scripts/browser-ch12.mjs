import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const { chromium } = createRequire(import.meta.url)('playwright')

export async function browserVisits({out,demo,write,firstCall,disconnected,grain,rain,slot,date}) {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  const pages = []
  const click = (page,text) => page.getByText(text,{exact:true}).first().click()
  const see = (page,text) => page.getByText(text).first().waitFor({state:'visible'})
  const shot = (page,label) => page.screenshot({path:join(out,label+'.png'),fullPage:true})
  async function open(mobile) {
    const page = await browser.newPage({timezoneId:'Asia/Shanghai',viewport:mobile?
      {width:390,height:844}:{width:1280,height:920}})
    pages.push(page)
    page.setDefaultTimeout(15000)
    await page.clock.setFixedTime(new Date(date+'T09:00:00+08:00'))
    await page.addInitScript(()=>{
      window.channels = []
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args)
          if (!this.url.endsWith('/ws/visits')) return
          window.channels.push(this)
          if (window.pauseVisits) this.close()
        }
      }
    })
    await page.goto('http://localhost:'+(mobile?15612:15611))
    return page
  }

  try {
    const a = await open(true), doc = await open(false)
    await click(a,'患者 A')
    await click(a,'我的预约')
    await see(a,'实时连接正常')
    await click(a,'预约详情')
    await see(a,'第 1 轮')
    await doc.fill('#username','doctor-a')
    await doc.fill('#password',demo)
    await doc.locator('.login-button').click()
    await see(doc,'实时连接正常')
    await see(doc,'叫下一位')
    await firstCall()
    await see(a,'请前往诊室')
    await see(doc,'标记过号')
    write('L2 自动重查',{browser:browser.version(),grain,slot})
    const pending = []
    for (const page of pages) {
      const ready = Promise.withResolvers(), release = Promise.withResolvers(), sent = Promise.withResolvers()
      const path = page===a ? /\/user\/appointments\/\d+$/ : /\/doctor\/appointments\?/
      await page.route(path,async route=>{
        const response = await route.fetch()
        ready.resolve((await response.text()).includes('CALLED'))
        await release.promise
        await route.fulfill({response})
        sent.resolve()
      },{times:1})
      await click(page,page===a?'刷新详情':'刷新名单')
      assert.equal(await ready.promise,true)
      pending.push({release,sent})
      await page.evaluate(()=>{
        window.pauseVisits = true
        window.channels.at(-1).close()
      })
      await see(page,'实时连接中断')
    }
    await disconnected()
    for(const page of pages) await page.evaluate(()=>{window.pauseVisits=false})
    for(const page of pages) await see(page,'实时连接正常')
    const order = async () => {
      await see(a,'第 2 轮')
      await see(a,'等待叫号')
      await see(doc,'叫下一位')
      const rows = doc.locator('.arrival tbody tr')
      assert.equal(await rows.count(),2)
      assert.deepEqual(await rows.locator('.patient-name').allInnerTexts(),['小雨','小禾'])
      assert.deepEqual(await rows.locator('.badge + .muted').allInnerTexts(),['第 1 轮','第 2 轮'])
      return rows.allInnerTexts()
    }
    write('L2 双端断线恢复',await order())
    for (const {release,sent} of pending) {
      release.resolve()
      await sent.promise
    }
    await a.waitForTimeout(300)
    write('L2 迟到的 CALLED 响应后',await order())
    for (const page of pages) {
      for (const version of [5,5,3]) {
        const result = page.waitForResponse(r=>r.request().method()==='GET' && r.status()===200 &&
          (page===a?r.url().endsWith('/appointments/'+grain):r.url().endsWith('/queue')))
        await page.evaluate(event=>window.channels.at(-1).dispatchEvent(
          new MessageEvent('message',{data:JSON.stringify(event)})),
          {type:'visit.changed',id:page===a?grain:slot,version})
        await result
      }
    }
    write('L2 重复倒序 5/5/3 后',await order())
    for (const page of pages) {
      const result = page.waitForResponse(r=>r.request().method()==='GET' && r.status()===200 &&
        (page===a?r.url().endsWith('/appointments/'+grain):r.url().endsWith('/queue')))
      await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
      await result
    }
    write('L2 页面恢复重查后',await order())
    await shot(a,'患者恢复')
    await shot(doc,'医生恢复')
    for(const page of pages) {
      await click(page,'退出登录')
      await page.waitForFunction(()=>window.channels.every(s=>s.readyState===3))
    }
    await click(a,'患者 B')
    await click(a,'我的预约')
    await see(a,'实时连接正常')
    await see(a,'就诊人 小雨')
    assert.doesNotMatch(await a.locator('body').innerText(),/小禾/)
    await doc.fill('#username','doctor-b')
    await doc.fill('#password',demo)
    await doc.locator('.login-button').click()
    await see(doc,'实时连接正常')
    await see(doc,'该日暂无接诊记录')
    assert.doesNotMatch(await doc.locator('body').innerText(),/小禾|小雨/)
    write('L2 所有旧连接关闭，切换账号',{patientB:rain,doctorB:[]})
  } catch(error) {
    for (const [i,page] of pages.entries()) {
      console.error((await page.locator('body').innerText()).slice(-450))
      await shot(page,'failure-'+i)
    }
    throw error
  } finally {
    await browser.close()
  }
}
