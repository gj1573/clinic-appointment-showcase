import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, appendFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

if (process.argv.length !== 2) throw Error('演示验收不接受参数')
const backend = resolve(import.meta.dirname, '..')
const root = resolve(backend, '../..')
const project = 'clinic16-' + randomBytes(5).toString('hex')
const out = join(backend, '.local', project)
const { chromium } = createRequire(import.meta.url)('playwright')
const up = ['up', '--build', '-d', '--wait']
const reuseImages = ['up', '-d', '--wait']
const down = ['down', '--timeout', '20']
mkdirSync(out, { recursive: true })

function log(message) {
  console.log(message)
  appendFileSync(join(out, 'P.txt'), message + '\n')
}

async function listen() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

async function close(server) {
  await new Promise((done, reject) => server.close(error => error ? reject(error) : done()))
}

function docker(args, { input, env = process.env, failure = false } = {}) {
  const result = spawnSync('docker', args, {
    cwd: root, input, env, windowsHide: true, encoding: 'utf8',
    timeout: 720000, maxBuffer: 8 * 1024 * 1024
  })
  const output = result.stdout?.trim().replaceAll('\r\n', '\n') || ''
  const diagnostics = (result.stderr + '\n' + output).replace(/\b[a-f0-9]{48,64}\b/g, '[redacted]')
  if (result.error) throw result.error
  if (failure) {
    assert.ok(result.status > 0, 'Compose failure was expected')
    return { status: result.status, diagnostics }
  }
  if (result.status !== 0) throw Error(diagnostics.slice(-4000))
  return output
}

function composeFor(name, ports, extra = []) {
  const env = { ...process.env, HTTP_PORT: ports[0], STAFF_PORT: ports[1], PATIENT_PORT: ports[2] }
  return (args, options) => docker(['compose', '-f', '代码/backend/compose.demo.yaml', ...extra, '-p', name, ...args],
    { ...options, env })
}

function database(compose, query) {
  return compose(['exec', '-T', 'mysql', 'sh', '-ec',
    'MYSQL_PWD="$(cat /run/clinic-demo/root)" mysql -uroot -BN --default-character-set=utf8mb4 clinic_ch11_demo'],
  { input: query })
}

function hostRequest(url, options = {}) {
  return fetch(url, {
    ...options, headers: { Connection: 'close', ...options.headers }, signal: AbortSignal.timeout(3000)
  })
}

const audit = `SELECT s.id,s.capacity,s.remaining,a.id,a.status FROM clinic_slot s
  JOIN appointment a ON a.slot_id=s.id ORDER BY s.id,a.id;
  SELECT COUNT(*) FROM department; SELECT COUNT(*) FROM staff;
  SELECT COUNT(*) FROM user_account; SELECT COUNT(*) FROM patient_profile; SELECT COUNT(*) FROM visit_queue;`

async function ready(compose, ports) {
  for (const port of ports) {
    const url = `http://127.0.0.1:${port}/ready`
    let status
    for (let attempt = 0; attempt < 10; attempt++) {
      const response = await hostRequest(url).catch(() => null)
      status = response?.status
      if (status === 200) break
      await delay(300)
    }
    assert.equal(status, 200, url)
  }
  for (const port of ports.slice(1)) {
    const response = await hostRequest(`http://127.0.0.1:${port}/`)
    assert.equal(response.status, 200)
    assert.match(await response.text(), /<script[^>]+src=/)
  }
  const state = compose(['ps', '-a', '--format', '{{.Service}} {{.State}} {{.Health}}'])
  for (const service of ['mysql', 'redis', 'api', 'staff-web', 'patient-h5']) {
    assert.ok(state.includes(service + ' running healthy'), state)
  }
  for (const task of ['credentials', 'migrate']) {
    const container = compose(['ps', '-a', '-q', task])
    assert.equal(docker(['inspect', '-f', '{{.State.ExitCode}}', container]), '0')
  }
}

async function loginThroughApi(origin, path, body) {
  const response = await hostRequest(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.equal(result.code, 1)
  return result.data
}

async function browserFlow(compose, ports, password) {
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL })
  const click = (page, text) => page.getByText(text, { exact: true }).first().click()
  const see = (page, text) => page.getByText(text).first().waitFor({ state: 'visible' })
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(Date.now() + 86400000)
  const traces = []

  async function open(label, port, mobile = false) {
    const origin = 'http://127.0.0.1:' + port
    const page = await browser.newPage({ timezoneId: 'Asia/Shanghai',
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 920 } })
    page.setDefaultTimeout(25000)
    const sockets = new Map()
    const api = []
    const session = await page.context().newCDPSession(page)
    await session.send('Network.enable')
    page.on('response', response => {
      const url = new URL(response.url())
      if (url.pathname.startsWith('/api/')) api.push({
        origin: url.origin, path: url.pathname, http: response.status(), method: response.request().method()
      })
    })
    session.on('Network.webSocketCreated', ({ requestId, url }) => {
      sockets.set(requestId, { url })
    })
    session.on('Network.webSocketHandshakeResponseReceived', ({ requestId, response }) => {
      sockets.get(requestId).http = response.status
    })
    session.on('Network.webSocketFrameSent', ({ requestId, response }) => {
      if (response.opcode === 1 && JSON.parse(response.payloadData).type === 'auth') sockets.get(requestId).authenticated = true
    })
    session.on('Network.webSocketFrameReceived', ({ requestId, response }) => {
      if (response.opcode === 1 && JSON.parse(response.payloadData).type === 'ready') sockets.get(requestId).ready = true
    })
    await page.goto(origin)
    const trace = { label, page, origin, sockets, api }
    traces.push(trace)
    return trace
  }

  async function staffLogin(page, account) {
    await see(page, '员工登录')
    await page.fill('#username', account)
    await page.fill('#password', password).catch(() => {
      throw new Error('Could not enter the employee demo password')
    })
    await page.locator('.login-button').click()
  }

  function action(page, path, method = 'POST') {
    return page.waitForResponse(response => {
      const url = new URL(response.url())
      return url.pathname === path && response.request().method() === method
    }).then(async response => {
      assert.equal(response.status(), 200)
      const body = await response.json()
      assert.equal(body.code, 1)
      return body.data
    })
  }

  function connected(trace) {
    return [...trace.sockets.values()].filter(socket => socket.ready && socket.authenticated && socket.http === 101
      && socket.url === trace.origin.replace('http:', 'ws:') + '/ws/visits').length
  }

  try {
    const { page: admin } = await open('admin', ports[1])
    await staffLogin(admin, 'admin')
    await see(admin, '当天尚未发布排班')
    await admin.locator('.publish-form select').first().selectOption({ index: 1 })
    await admin.locator('.publish-form input[type=date]').fill(day)
    await admin.locator('.publish-form input[type=number]').fill('1')
    const publish = action(admin, '/api/admin/slots')
    await admin.locator('.publish-form button').click()
    const slot = await publish
    assert.equal(slot.remaining, 1)
    await see(admin.locator('tbody'), '09:00–')

    const patient = await open('patient', ports[2], true)
    const a = patient.page
    await click(a, '患者 A')
    await see(a, '该科室当天暂无可预约时段')
    await click(a, '我的就诊人')
    await see(a, '暂无就诊人')
    await a.locator('input').first().fill('演示小禾')
    await click(a, '添加')
    await see(a, '演示小禾')
    await click(a, '排班查询')
    await a.locator(`.day[aria-label="${day}"]`).click()
    await a.locator('.slot-row').getByText('选择', { exact: true }).click()
    const hold = action(a, '/api/user/appointments')
    await click(a, '提交占号')
    const pending = await hold
    assert.equal(pending.status, 'PENDING')
    await see(a, '确认截止')
    const confirm = action(a, `/api/user/appointments/${pending.id}/confirm`)
    await click(a, '确认预约')
    const booked = await confirm
    assert.equal(booked.status, 'BOOKED')
    assert.equal(booked.id, pending.id)
    await see(a, '预约已确认')
    await see(a, '实时连接正常')

    const doctor = await open('doctor', ports[1])
    const d = doctor.page
    await staffLogin(d, 'doctor-a')
    await see(d, '该日暂无接诊记录')
    const list = action(d, '/api/doctor/appointments', 'GET')
    await d.getByRole('button', { name: '后一天' }).click()
    const roster = await list
    assert.ok(roster.some(row => row.id === booked.id && row.status === 'BOOKED'))
    await see(d, '演示小禾')
    await see(d, '实时连接正常')
    const initialConnections = [connected(patient), connected(doctor)]
    assert.ok(initialConnections.every(count => count >= 1))

    compose(['stop', 'api'])
    await Promise.all([see(a, '实时连接中断'), see(d, '实时连接中断')])
    compose(['start', 'api'])
    await Promise.all([see(a, '实时连接正常'), see(d, '实时连接正常')])
    assert.ok(connected(patient) > initialConnections[0] && connected(doctor) > initialConnections[1])
    await see(d, '演示小禾')
    await see(a, '已预约')
    await d.screenshot({ path: join(out, 'P2-doctor.png') })
    await a.screenshot({ path: join(out, 'P2-patient.png') })
    for (const trace of traces) {
      assert.ok(trace.api.length && trace.api.every(row => row.origin === trace.origin))
      const login = trace.label === 'patient' ? '/api/user/login' : '/api/staff/login'
      assert.ok(trace.api.some(row => row.path === login && row.method === 'POST' && row.http === 200))
      log(`P2 ${trace.label} API same origin (${trace.api.length}), WebSocket 101/auth/ready x${connected(trace)}`)
    }
    log(`P2 browser ${browser.version()} ${day} slot=${slot.id} appointment=${booked.id} ${booked.status}`)
    return { slot: slot.id, appointment: booked.id }
  } finally {
    await browser.close()
  }
}

async function checkFailures(ports) {
  const name = project + '-failure'
  const blocker = name + '-port'
  const plain = composeFor(name, ports)
  // 由同一个 Docker 引擎占用端口，Docker Desktop 与 Linux 的绑定检查一致。
  docker(['run', '-d', '--rm', '--name', blocker, '-p', `127.0.0.1:${ports[2]}:80`,
    'alpine:3.22', 'sleep', '900'])
  try {
    try {
      const failed = plain(up, { failure: true })
      assert.match(failed.diagnostics, /address already in use|port is already allocated|access a socket|ports are not available/i)
      log(`P4 occupied patient port ${ports[2]} exit=${failed.status}`)
    } finally {
      docker(['stop', '--time', '1', blocker])
    }
    // 绑定失败时重建容器，仍保留已初始化的数据和凭据卷。
    plain(down)
    plain(reuseImages)
    await ready(plain, ports)
    log('P4 port recovery ready')
    plain(down)

    const sql = join(out, 'failure-sql')
    cpSync(join(backend, 'sql'), sql, { recursive: true })
    const lastMigration = join(sql, '23-reschedule.sql')
    const cleanSql = readFileSync(lastMigration, 'utf8')
    appendFileSync(lastMigration, '\nSELECT * FROM ch16_intentionally_missing;\n')
    const override = join(out, 'compose.failure.json')
    writeFileSync(override, JSON.stringify({ services: { migrate: { volumes: [
      { type: 'bind', source: sql, target: '/sql', read_only: true }
    ] } } }))
    const broken = composeFor(name, ports, ['-f', override])
    const failed = broken(reuseImages, { failure: true })
    assert.match(failed.diagnostics, /migrate/i)
    const migrationLog = broken(['logs', 'migrate'])
    assert.match(migrationLog, /ch16_intentionally_missing.*doesn't exist/)
    const api = await hostRequest(`http://127.0.0.1:${ports[0]}/ready`).catch(() => null)
    assert.notEqual(api?.status, 200)
    log(`P4 migration exit=${failed.status}, MySQL missing table, API not ready`)
    writeFileSync(lastMigration, cleanSql)
    broken(reuseImages)
    await ready(broken, ports)
    log('P4 migration recovery ready')
  } finally {
    plain([...down, '--volumes'])
  }
}

if (process.env.CLINIC_CH16_CLEAN === '1') {
  for (const path of ['../../.env', '.env', 'clinic-server/target', '../staff-web/node_modules', '../staff-web/dist',
    '../patient-mini/node_modules', '../patient-mini/dist']) assert.ok(!existsSync(join(backend, path)), path)
}
const reserved = [await listen(), await listen(), await listen()]
const ports = reserved.map(server => server.address().port)
await Promise.all(reserved.map(close))
const compose = composeFor(project, ports)
try {
  log(docker(['compose', 'version']))
  log('Docker Engine ' + docker(['version', '--format', '{{.Server.Version}}']))
  log(`${project} API/staff/patient ports ${ports.join('/')}`)
  const config = JSON.parse(compose(['config', '--format', 'json']))
  for (const service of ['mysql', 'redis', 'migrate', 'credentials']) assert.ok(!config.services[service].ports)
  for (const service of ['api', 'staff-web', 'patient-h5']) {
    assert.deepEqual(config.services[service].ports.map(port => port.host_ip), ['127.0.0.1'])
  }
  const start = performance.now()
  compose(up)
  await ready(compose, ports)
  log(`P1 first up ${((performance.now() - start) / 1000).toFixed(1)} s, 5 healthy, 2 exited 0, /ready x3 HTTP 200`)
  const readPassword = () => compose(['exec', '-T', 'api', 'cat', '/run/clinic-demo/clinic.auth.demo-password'])
  const password = readPassword()
  assert.ok(/^[a-f0-9]{64}$/.test(password), 'Demo password should be generated')
  const appointment = await browserFlow(compose, ports, password)
  const original = database(compose, audit)
  assert.ok(original.startsWith(`${appointment.slot}\t1\t0\t${appointment.appointment}\tBOOKED\n`), original)
  assert.equal(database(compose, "SELECT COUNT(*) FROM staff WHERE password_hash LIKE '$2%';"), '3')
  const patientOrigin = 'http://127.0.0.1:' + ports[2]
  const credentials = { demoAccount: 'demo-a' }
  const originalAccount = await loginThroughApi(patientOrigin, '/api/user/login', credentials)
  for (const restart of ['repeat up', 'down and up']) {
    if (restart === 'down and up') {
      compose(down)
      compose(reuseImages)
    } else {
      compose(up)
    }
    await ready(compose, ports)
    assert.ok(password === readPassword(), 'Demo password changed across ' + restart)
    for (const username of ['admin', 'doctor-a']) {
      await loginThroughApi('http://127.0.0.1:' + ports[1], '/api/staff/login', { username, password })
    }
    const account = await loginThroughApi(patientOrigin, '/api/user/login', credentials)
    assert.equal(account.userId, originalAccount.userId)
    const current = await hostRequest(patientOrigin + `/api/user/appointments/${appointment.appointment}`, {
      headers: { Authorization: 'Bearer ' + originalAccount.token }
    })
    assert.equal(current.status, 200)
    assert.equal((await current.json()).data.status, 'BOOKED')
    assert.equal(database(compose, audit), original)
    log(`P3 ${restart}, original accounts, JWT and SQL unchanged`)
  }
  log('P3 slot/capacity/remaining/appointment/status, departments/staff/accounts/profiles/queue\n' + original)
} finally {
  compose([...down, '--volumes'])
}
await checkFailures(ports)
log('P1–P4 demo Compose checks OK')
