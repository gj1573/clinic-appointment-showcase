import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const { chromium } = createRequire(import.meta.url)('playwright')

export async function browserAhead({ out, demo, date, write, reordering, A, B, slot,
  afterCall, returnToQueue, callOffline, close }) {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL })
  const record = !reordering && process.env.CLINIC_RECORD_QUEUE === '1'
  const deviceScaleFactor = record ? 2 : 1
  const patient = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor })
  const doc = await browser.newPage({ timezoneId: 'Asia/Shanghai', deviceScaleFactor })
  const capture = (locator, name) => locator.screenshot({ path: join(out, name + '.png') })
  const click = (page, text) => page.getByText(text, { exact: true }).first().click()
  const visible = (page, text) => page.getByText(text).first().waitFor({ state: 'visible', timeout: 12000 })
  const shot = label => patient.screenshot({ path: join(out, label + '.png'), fullPage: true })
  const id = reordering ? A : B
  const path = '**/api/user/appointments/' + id
  const frames = [], reads = []
  const zero = '前方无人等待，请留意叫号'
  const one = '前方还有 1 人等待'
  const two = '前方还有 2 人等待'
  const order = async names => {
    const rows = doc.locator('.arrival tr:not(.current) .patient-name')
    await rows.nth(names.length - 1).waitFor()
    assert.deepEqual(await rows.allInnerTexts(), names)
  }
  const background = hidden => patient.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: value ? 'hidden' : 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  try {
    patient.on('request', r => {
      if (r.method() === 'GET' && /\/user\/appointments(\/\d+)?$/.test(r.url())) reads.push(r.url())
    })
    patient.on('websocket', ws => ws.on('framereceived', ({ payload }) => {
      const event = JSON.parse(payload)
      if (event.type === 'visit.changed') frames.push(event)
    }))
    await patient.addInitScript(() => {
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args)
          window.visits = this
        }
      }
    })
    await doc.clock.setFixedTime(new Date(date + 'T09:00:00+08:00'))
    await doc.goto('http://localhost:15611')
    await doc.fill('#username', 'doctor-a')
    await doc.fill('#password', demo)
    await doc.locator('.login-button').click()
    await visible(doc, '实时连接正常')
    await order(['小禾','小雨','小溪'])
    await patient.goto('http://localhost:15612')
    await click(patient, reordering ? '患者 A' : '患者 B')
    await click(patient, '我的预约')
    await visible(patient, '实时连接正常')
    const card = patient.locator('.appointment').filter({ hasText: '预约号 ' + id + ' ·' })
    await visible(card, reordering ? zero : one)
    if (reordering) await visible(patient, two)
    const readDetail = () => patient.waitForResponse(r => r.url().endsWith('/user/appointments/' + B))
    const before = record && readDetail()
    await click(card, '预约详情')
    await visible(patient, '第 1 轮')
    await visible(patient, reordering ? zero : one)
    if (record) {
      await capture(card, 'patient-before')
      await doc.getByText('叫下一位', { exact: true }).hover()
      await capture(doc.locator('.arrival'), 'doctor-before')
    }
    const after = record && readDetail()
    const response = doc.waitForResponse(r => r.url().endsWith('/slots/' + slot + '/call-next'))
    const start = Date.now()
    await click(doc, '叫下一位')
    const calledRow = (await (await response).json()).data
    assert.equal(calledRow.id, A)
    const called = Date.now()
    if (record) {
      await visible(doc.locator('.arrival .current'), '已叫号')
      await capture(doc.locator('.arrival'), 'doctor-called')
    }
    await visible(patient, reordering ? '请前往诊室' : zero)
    const shown = Date.now()
    if (!reordering) {
      assert.ok(shown - start <= 12000)
      assert.deepEqual(frames, [])
      write('S2 H5 B 自动更新', { browser: browser.version(), start, called, shown, ms: shown-start, frames })
      await shot('B队首')
      if (record) {
        await capture(card, 'patient-after')
        for (const [request, id, status, count] of [
          [before, B, 'WAITING', 1], [response, A, 'CALLED', null], [after, B, 'WAITING', 0]
        ]) {
          const res = await request
          const row = (await res.json()).data
          const fields = [res.status(), row.slotId, row.id, row.queue.number, row.queue.status, row.queue.aheadCount]
          assert.deepEqual(fields, [200, slot, id, id === A ? 1 : 2, status, count])
          write('S2 录制', { method: res.request().method(), path: new URL(res.url()).pathname, fields })
        }
      }
      await afterCall()
      return
    }
    assert.equal(await patient.locator('.ahead').count(), 0)
    await afterCall()
    await visible(patient, '重新排队')
    assert.equal(await patient.locator('.ahead').count(), 0)
    await returnToQueue()
    await visible(patient, two)
    await visible(patient, '第 2 轮')
    await order(['小雨','小溪','小禾'])
    await shot('A重排')
    for (const [i, version] of [4,5,6].entries()) {
      assert.deepEqual(frames[i], { type: 'visit.changed', id: A, version })
    }
    write('S4 A 收帧', frames)
    await patient.route(path, async route => {
      const result = await (await route.fetch()).json()
      result.data.queue.aheadCount = null
      await route.fulfill({ json: result })
    }, { times: 1 })
    await click(patient, '刷新详情')
    await visible(patient, '前方人数暂不可用')
    await patient.route(path, route => route.abort(), { times: 1 })
    await click(patient, '刷新详情')
    await visible(patient, '预约更新失败')
    await click(patient, '重新加载')
    await visible(patient, two)
    const ready = Promise.withResolvers(), release = Promise.withResolvers()
    await patient.route(path, async route => {
      const response = await route.fetch()
      ready.resolve((await response.json()).data.queue.aheadCount)
      await release.promise
      await route.fulfill({ response })
    }, { times: 1 })
    await click(patient, '刷新详情')
    await visible(patient, '正在查询预约')
    assert.equal(await ready.promise, 2)
    await background(true)
    await patient.context().setOffline(true)
    await patient.evaluate(() => window.visits.close())
    await visible(patient, '实时连接中断')
    const initial = reads.length
    await callOffline()
    await patient.waitForTimeout(10500)
    assert.equal(reads.length, initial)
    await patient.context().setOffline(false)
    await background(false)
    await visible(patient, one)
    await visible(patient, '实时连接正常')
    release.resolve()
    await patient.waitForTimeout(400)
    await visible(patient, one)
    assert.equal(frames.length, 3)
    write('S5 未知、失败重试、后台断网、重连及旧响应', { hiddenReads: 0, before: 2, after: 1 })
    await close()
    await visible(patient, '本场已收诊')
    assert.equal(await patient.locator('.ahead').count(), 0)
    await shot('A收诊')
    await click(patient, '退出登录')
    await patient.waitForFunction(() => window.visits.readyState === 3)
    await click(patient, '患者 B')
    await click(patient, '我的预约')
    await visible(patient, '就诊人 小雨')
    assert.doesNotMatch(await patient.locator('body').innerText(), /小禾|小溪|小林/)
    await patient.route('**/api/user/appointments', route =>
      route.fulfill({ json: { code: 1, msg: null, data: [] } }), { times: 1 })
    await click(patient, '刷新预约')
    await visible(patient, '暂无预约')
    await click(patient, '刷新预约')
    await visible(patient, '就诊人 小雨')
    await click(patient, '退出登录')
    await patient.waitForFunction(() => window.visits.readyState === 3)
    const last = reads.length
    await patient.waitForTimeout(10500)
    assert.equal(reads.length, last)
    write('S5 收诊、换号、模拟空列表、离页', { aheadVisible: false, oldData: false, extraReads: 0 })
  } catch (error) {
    for (const page of [patient,doc]) console.error((await page.locator('body').innerText()).slice(-420))
    throw error
  } finally {
    await browser.close()
  }
}
