// 启动 staff-web 的 dev 和 patient-mini 的 dev:h5 -- --mode demo，再运行 node tests/ui-smoke.mjs。
// Playwright 复用《演示与验证》的 NODE_PATH、BROWSER_CHANNEL。可设 UI_SHOTS 指定截图目录，--admin 只测排班。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const { UI_SHOTS, BROWSER_CHANNEL } = process.env
const date = '2035-01-01'
const at = time => date + 'T' + time + ':00+08:00'
const click = (root, text) => root.getByText(text, { exact: true }).first().click()
const see = (root, text) => root.getByText(text).first().waitFor({ state: 'visible' })

// 同一个模拟排班依次经过三个角色。所有业务 HTTP 和候诊 WebSocket 均在浏览器内应答。
async function mockClinic(context) {
  const doctor = { id: 10, name: '林医生', departmentId: 1, departmentName: '内科' }
  const slot = {
    id: 21, doctorId: doctor.id, doctorName: doctor.name, departmentId: 1, departmentName: '内科',
    date, period: 'AM', startsAt: at('09:00'), endsAt: at('12:00'), capacity: 3, remaining: 3, status: 'OPEN'
  }
  const full = { ...slot, id: 22, remaining: 0, period: 'PM', startsAt: at('14:00'), endsAt: at('17:00') }
  let published = false, patient, appointment
  await context.routeWebSocket('**/ws/visits', socket => {
    socket.onMessage(message => socket.send(JSON.stringify({ type: JSON.parse(message).type === 'auth' ? 'ready' : 'pong' })))
  })
  await context.route(url => url.pathname.startsWith('/api/'), route => {
    const request = route.request()
    const body = request.postDataJSON()
    const send = (data, msg = null) => route.fulfill({
      status: msg ? 401 : 200, json: { code: msg ? 0 : 1, msg, data }
    })
    const action = request.method() + ' ' + new URL(request.url()).pathname
    switch (action) {
      case 'POST /api/staff/login':
        if (body.username === 'invalid') return send(null, '工号或口令错误')
        return send(body.username === 'admin'
          ? { token: 'test-admin', role: 'ADMIN', name: '管理员', staffId: 1 }
          : { token: 'test-doctor', role: 'DOCTOR', name: doctor.name, staffId: doctor.id })
      case 'GET /api/admin/doctors': return send([doctor])
      case 'GET /api/admin/slots':
        if (new URL(request.url()).searchParams.get('date') !== date) return send([])
        return send(published ? [slot, full] : [full])
      case 'POST /api/admin/slots':
        assert.deepEqual(body, { doctorId: 10, date, period: 'AM', capacity: 3 })
        published = true
        return send(slot)
      case 'GET /api/admin/slots/21/suspension':
        return send({ slotId: 21, status: 'OPEN', canSuspend: true, affected: 0, unconfirmed: 0 })
      case 'GET /api/admin/slots/21/waitlist': return send({ waiting: 0, offered: 0 })
      case 'GET /api/admin/slots/21/reminders': return send([])
      case 'POST /api/user/login':
        return body.demoAccount === 'demo-b' ? send(null, '演示登录失败') : send({ token: 'test-a', userId: 1 })
      case 'GET /api/user/departments': return send([{ id: 1, name: '内科' }])
      case 'GET /api/user/slots': {
        const day = new URL(request.url()).searchParams.get('date')
        if (day === '2035-01-03') return route.fulfill({ status: 503, json: { code: 0, msg: '排班查询暂不可用' } })
        return send(day === date ? [slot, full].map(row => ({ ...row, confirmationRequired: true })) : [])
      }
      case 'GET /api/user/waitlist':
      case 'GET /api/user/notifications': return send([])
      case 'GET /api/user/patients': return send(patient ? [patient] : [])
      case 'POST /api/user/patients':
        patient = { id: 11, displayName: body.displayName }
        return send(patient)
      case 'POST /api/user/appointments':
        assert.equal(body.patientId, patient.id)
        assert.equal(body.slotId, slot.id)
        assert.ok(body.requestId)
        appointment = {
          ...slot, id: 31, slotId: slot.id, patientId: patient.id, patientName: patient.displayName,
          status: 'PENDING', queue: null, ended: false, serverNow: at('08:30'), expiresAt: at('08:45')
        }
        return send(appointment)
      case 'GET /api/user/appointments/31': return send(appointment)
      case 'POST /api/user/appointments/31/confirm':
        appointment.status = 'BOOKED'
        appointment.serverNow = null
        return send(appointment)
      case 'GET /api/user/appointments':
      case 'GET /api/doctor/appointments': return send(appointment ? [appointment] : [])
      case 'POST /api/user/appointments/31/check-in':
        appointment.queue = { number: 1, round: 1, status: 'WAITING', checkedInAt: at('09:01') }
        appointment.canCheckIn = false
        return send(appointment)
      case 'GET /api/doctor/slots/21/queue': {
        const { status } = appointment.queue
        const current = ['CALLED', 'IN_SERVICE'].includes(status) ? appointment : null
        return send({ current, waiting: status === 'WAITING' ? [appointment] : [], missed: [] })
      }
      case 'POST /api/doctor/slots/21/call-next':
        assert.ok(body.requestId)
        appointment.queue.status = 'CALLED'
        return send(appointment)
      case 'POST /api/doctor/appointments/31/see':
        assert.equal(body.round, 1)
        appointment.status = 'SEEN'
        appointment.queue.status = 'IN_SERVICE'
        return send(appointment)
      case 'POST /api/doctor/appointments/31/complete':
        appointment.queue.status = 'COMPLETED'
        return send(appointment)
      default: throw new Error('未模拟的请求 ' + action)
    }
  })
  return () => { appointment.canCheckIn = true }
}

async function run(context, width) {
  const openClinic = await mockClinic(context)
  const errors = []
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', response => {
    if (response.request().resourceType() === 'image' && !response.ok()) errors.push(response.url())
  })
  page.setDefaultTimeout(12000)
  await page.clock.setFixedTime(new Date(at('08:30')))

  async function check(name) {
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    if (UI_SHOTS) {
      // 避开 uni-app 的短时按压态。排班详情是固定的抽屉，只截取当前视口。
      await page.mouse.move(0, 0)
      await page.waitForFunction(() => !document.querySelector('uni-button.button-hover'))
      await page.screenshot({
        path: join(UI_SHOTS, width + '-' + name + '.png'), animations: 'disabled', fullPage: name !== 'admin-detail'
      })
    }
    assert.ok(overflow <= 1, name + ' 页面横向溢出 ' + overflow + 'px')
    assert.deepEqual(errors, [])
  }
  async function login(username) {
    await page.fill('#username', username)
    await page.fill('#password', 'mock')
    await page.locator('.login-button').click()
  }

  await page.goto('http://localhost:5173')
  await see(page, '员工登录')
  await check('staff-login')
  await click(page, '登录帮助')
  await page.locator('#help').waitFor()
  await click(page, '登录帮助')
  await login('invalid')
  await see(page, '工号或口令错误')
  await page.getByRole('button', { name: '显示口令' }).click()
  assert.equal(await page.locator('#password').getAttribute('type'), 'text')
  await page.getByRole('button', { name: '隐藏口令' }).click()
  await page.getByLabel('记住工号').check()
  await login('admin')
  await page.locator('.publish-form select').first().selectOption('10')
  await page.locator('input[type=number]').fill('3')
  await page.locator('.publish-form button').click()
  const morning = page.locator('tr').filter({ hasText: '09:00–' })
  await see(morning, '林医生')
  assert.deepEqual(await page.locator('.metrics dd').allTextContents(), ['2场', '1位', '6个', '3个'])
  await check('admin')
  const day = page.getByLabel('查看日期')
  await page.getByRole('button', { name: '前一天' }).click()
  await see(page, '当天尚未发布排班')
  assert.equal(await day.inputValue(), '2034-12-31')
  await page.getByRole('button', { name: '后一天' }).click()
  await see(morning, '林医生')
  await day.fill('2035-01-02')
  await see(page, '当天尚未发布排班')
  await check('admin-empty')
  await click(page, '今天')
  await see(morning, '林医生')
  assert.equal(await day.inputValue(), date)
  const search = page.getByLabel('搜索医生或科室')
  await search.fill('内科')
  await click(page, '下午')
  await see(page.locator('tbody'), '已约满')
  assert.equal(await page.locator('tbody tr').count(), 1)
  await search.fill('外科')
  await see(page, '未找到符合条件的排班')
  await click(page, '清除筛选')
  await see(morning, '林医生')
  assert.equal(await search.inputValue(), '')
  assert.equal(await page.locator('tbody tr').count(), 2)
  await click(morning, '排班详情')
  await see(page, '本场暂无就诊提醒')
  await check('admin-detail')
  await page.getByRole('button', { name: /收起|关闭/ }).first().click()
  await page.getByText('本场暂无就诊提醒').waitFor({ state: 'hidden' })
  if (process.argv.includes('--admin')) return

  await page.goto('http://localhost:5174')
  await see(page, '患者登录')
  await check('patient-login')
  await click(page, '患者 B')
  await see(page, '演示登录失败')
  await click(page, '患者 A')
  await see(page, '登记候补')
  await check('slots')
  await page.getByLabel('2035-01-02').click()
  await see(page, '该科室当天暂无可预约时段')
  await click(page, '查看下一天')
  await see(page, '排班查询暂不可用')
  await see(page, '重新查询')
  await page.getByLabel(date).click()
  await see(page, '登记候补')
  await click(page, '我的预约')
  await see(page, '暂无预约')
  await click(page, '我的候补')
  await see(page, '暂无候补记录')
  await click(page, '站内信')
  await see(page, '暂无站内信')
  await click(page, '我的就诊人')
  await see(page, '暂无就诊人')
  await page.locator('input').first().fill('小禾')
  await click(page, '添加')
  await see(page, '小禾')
  await check('profile')
  await click(page, '排班查询')
  await click(page.locator('.slot-row').filter({ hasText: '09:00' }), '选择')
  await see(page.locator('.picker-value:visible'), '小禾')
  await check('confirm')
  await click(page, '提交占号')
  await see(page, '确认截止')
  await check('pending')
  await click(page, '确认预约')
  await see(page, '预约已确认')
  await page.clock.setFixedTime(new Date(at('09:01')))
  openClinic()
  await click(page, '刷新详情')
  await click(page, '到院签到')
  await see(page, '等待叫号')
  await check('waiting')

  await page.goto('http://localhost:5173')
  assert.equal(await page.locator('#username').inputValue(), 'admin')
  assert.equal(await page.locator('#password').inputValue(), '')
  await page.getByLabel('记住工号').uncheck()
  await login('doctor')
  const queue = page.locator('.arrival')
  await see(queue, '等待叫号')
  assert.deepEqual(await page.locator('.metrics dd').allTextContents(), ['1笔', '1人', '0人', '0人'])
  await check('doctor')
  await click(queue, '叫下一位')
  await see(queue, '开始接诊')
  assert.equal(await queue.locator('.current td').nth(1).innerText(), '31')
  await check('called')
  await click(queue, '开始接诊')
  await click(queue, '完成就诊')
  await see(page.locator('tbody').first(), '已完成就诊')
  assert.deepEqual(await page.locator('.metrics dd').allTextContents(), ['1笔', '0人', '0人', '1人'])
  assert.ok(await queue.getByRole('button', { name: '叫下一位' }).isDisabled())
  await click(page, '退出登录')
  await see(page, '员工登录')
  assert.equal(await page.locator('#username').inputValue(), '')
  assert.deepEqual(errors, [])
}

const browser = await chromium.launch({ channel: BROWSER_CHANNEL })
try {
  const widths = process.argv.includes('--all-widths') ? [320, 390, 768, 1024, 1152, 1280] : [1280, 390]
  for (const width of widths) {
    const context = await browser.newContext({ timezoneId: 'Asia/Shanghai', viewport: { width, height: 844 } })
    try { await run(context, width) } finally { await context.close() }
    console.log(width + 'px 模拟接口冒烟通过')
  }
} finally {
  await browser.close()
}
