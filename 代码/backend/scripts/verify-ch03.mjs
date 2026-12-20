import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer, request } from 'node:http'
import { recordHttp } from './trace-ch11.mjs'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

// 默认验证挂号正确性。设置第二个 API 地址后，用相同数据库比较 Redis 准入前后。
const api = new URL(process.env.CLINIC_TEST_API)
const db = process.env.CLINIC_TEST_DB_NAME
const adminPassword = process.env.CLINIC_TEST_ADMIN_PASSWORD
assert.ok(adminPassword, '请设置 CLINIC_TEST_ADMIN_PASSWORD')
assert.match(db, /^clinic_ch\d{2}_[a-zA-Z0-9_]+$/)
assert.equal(process.env.CLINIC_TEST_DB_HOST || '127.0.0.1', '127.0.0.1')
for (const endpoint of [api.href, process.env.CLINIC_TEST_REDIS_API].filter(Boolean)) {
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+\/?$/)
  assert.notEqual(new URL(endpoint).port, '8091')
}

const mysqlArgs = [
  '-h', process.env.CLINIC_TEST_DB_HOST || '127.0.0.1',
  '-P', process.env.CLINIC_TEST_DB_PORT || '3306',
  '-u', process.env.CLINIC_TEST_DB_USER || 'root',
  '--default-character-set=utf8mb4', '--batch', '--skip-column-names', db
]
const fixture = randomUUID().slice(0, 8)
const appointmentPath = '/api/user/appointments'

function mysql(query) {
  return execFileSync(process.env.CLINIC_TEST_MYSQL || 'mysql', [...mysqlArgs, '-e', query], {
    encoding: 'utf8',
    windowsHide: true
  }).trim()
}

function httpCall(origin, path, token, body) {
  // undefined 表示 GET，null 表示空体 POST。
  const data = body == null ? null : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, origin), {
      method: body === undefined ? 'GET' : 'POST',
      agent: false,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(data !== null && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) })
      }
    }, response => {
      response.setEncoding('utf8')
      let payload = ''
      response.on('data', chunk => { payload += chunk })
      response.on('error', reject)
      response.on('end', () => {
        try {
          const result = JSON.parse(payload)
          recordHttp(body === undefined ? 'GET' : 'POST', path, response.statusCode, result)
          resolve({ status: response.statusCode, retryAfter: response.headers['retry-after'], ...result })
        } catch (error) {
          reject(new Error('接口返回非 JSON，HTTP ' + response.statusCode, { cause: error }))
        }
      })
    })
    req.on('error', reject)
    req.setTimeout(20000, () => req.destroy(new Error('HTTP 请求超时')))
    req.end(data)
  })
}

function call(path, token, body) {
  return httpCall(api, path, token, body)
}

function ok(response) {
  assert.equal(response.status, 200, JSON.stringify(response))
  assert.equal(response.code, 1, JSON.stringify(response))
  return response.data
}

function distribution(responses) {
  const counts = {}
  for (const { status } of responses) counts[status] = (counts[status] || 0) + 1
  return counts
}

// 直接读数据库核对余号与有效预约数，避免只根据 HTTP 成功响应判断。
function snapshot(slotId) {
  const result = mysql(`
    SELECT s.capacity, s.remaining, COUNT(a.id), COUNT(a.active_patient_id)
    FROM clinic_slot s LEFT JOIN appointment a ON a.slot_id = s.id
    WHERE s.id = ${slotId} GROUP BY s.id;
  `)
  assert.ok(result, '测试排班未在指定数据库中找到')
  const [capacity, remaining, rows, activeRows] = result.split('\t').map(Number)
  return { capacity, remaining, rows, activeRows }
}

function report(name, slot, responses, expected, booked) {
  const statuses = distribution(responses)
  assert.deepEqual(statuses, expected, JSON.stringify(responses))
  const ids = [...new Set(responses.filter(r => r.status === 200).map(r => ok(r).id))]
  assert.equal(ids.length, booked)
  const database = snapshot(slot.id)
  assert.deepEqual(database, {
    capacity: slot.capacity, remaining: slot.capacity - booked, rows: booked, activeRows: booked
  })
  console.log(JSON.stringify({
    name, slotId: slot.id, startsAt: slot.startsAt, requests: responses.length,
    statuses, appointmentIds: ids, ...database
  }))
  return ids
}

// 代理先让后端完成挂号，再断开下游响应，模拟客户端结果未知后用原键重试。
async function loseFirstResponse(token, payload) {
  let upstreamResult
  const proxy = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      upstreamResult = await call(req.url, token, JSON.parse(Buffer.concat(chunks).toString('utf8')))
      res.destroy()
    } catch (error) {
      res.writeHead(502).end(JSON.stringify({ msg: error.message }))
    }
  }).listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  try {
    await assert.rejects(
      httpCall(`http://127.0.0.1:${proxy.address().port}`, appointmentPath, token, payload),
      { code: 'ECONNRESET' }
    )
    assert.ok(upstreamResult)
    return upstreamResult
  } finally {
    await new Promise(resolve => proxy.close(resolve))
  }
}

function startTogether(token, payloads) {
  let start
  const gate = new Promise(resolve => { start = resolve })
  const responses = payloads.map(async payload => {
    await gate
    return call(appointmentPath, token, payload)
  })
  start()
  return Promise.all(responses)
}

// 用独立 MySQL 连接暂时锁住排班，让并发请求进入可观测的等待状态。
async function withLockedSlot(slotId, run) {
  const locker = spawn(process.env.CLINIC_TEST_MYSQL || 'mysql', [...mysqlArgs, '--unbuffered'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'inherit']
  })
  const lines = createInterface({ input: locker.stdout })
  const closed = once(locker, 'close')
  const ready = once(lines, 'line', { signal: AbortSignal.timeout(5000) })
  locker.stdin.write(`START TRANSACTION;\nSELECT 'locked' FROM clinic_slot WHERE id = ${slotId} FOR UPDATE;\n`)
  try {
    assert.deepEqual(await ready, ['locked'])
    await run()
  } finally {
    locker.stdin.end('ROLLBACK;\n')
    const [exit] = await closed
    assert.equal(exit, 0)
  }
}

function waitingForSlot(slotId) {
  return Number(mysql(`
    SELECT COUNT(DISTINCT w.REQUESTING_ENGINE_TRANSACTION_ID)
    FROM performance_schema.data_lock_waits w
    JOIN performance_schema.data_locks l
      ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID AND l.ENGINE = w.ENGINE
    WHERE l.OBJECT_SCHEMA = DATABASE() AND l.OBJECT_NAME = 'clinic_slot'
      AND l.INDEX_NAME = 'PRIMARY' AND l.LOCK_DATA = '${slotId}';
  `))
}

async function raceReplays(token, payload) {
  let responses
  let waiting = 0
  await withLockedSlot(payload.slotId, async () => {
    responses = startTogether(token, Array(10).fill(payload))
    for (let attempt = 0; attempt < 30; attempt++) {
      waiting = waitingForSlot(payload.slotId)
      if (waiting === 10) break
      await delay(100)
    }
  })
  const result = await responses
  assert.ok(waiting >= 2, '未观察到独立 MySQL 事务等待同一排班锁')
  console.log(JSON.stringify({ name: 'C3 锁等待', slotId: payload.slotId, waitingTransactions: waiting }))
  return result
}

const dateBase = Date.now() + 8 * 60 * 60 * 1000
let dateOffset = 1
async function publish(admin, doctor, capacity, period = 'AM') {
  for (let attempts = 0; attempts < 366; attempts++) {
    const date = new Date(dateBase + dateOffset++ * 86400000).toISOString().slice(0, 10)
    const response = await call('/api/admin/slots', admin, { doctorId: doctor.id, date, period, capacity })
    if (response.status === 409 && response.msg === '该医生同一时段已经发布') continue
    const slot = ok(response)
    assert.deepEqual(snapshot(slot.id), { capacity, remaining: capacity, rows: 0, activeRows: 0 })
    return slot
  }
  throw new Error('未找到可发布的测试排班日期')
}

async function addPatient(token, suffix) {
  return ok(await call('/api/user/patients', token, { displayName: `C3-${fixture}-${suffix}` })).id
}

const admin = ok(await call('/api/staff/login', null, { username: 'admin', password: adminPassword })).token
const a = ok(await call('/api/user/login', null, { demoAccount: 'demo-a' })).token
const b = ok(await call('/api/user/login', null, { demoAccount: 'demo-b' })).token
const doctor = ok(await call('/api/admin/doctors', admin))[0]
assert.ok(doctor)
assert.equal((await call(appointmentPath)).status, 401)
assert.equal((await call(appointmentPath, admin)).status, 403)
const patientA = await addPatient(a, 'A')
const anotherA = await addPatient(a, 'A2')
const patientB = await addPatient(b, 'B')
const book = (token, payload) => call(appointmentPath, token, payload)
const newBooking = (patientId, slotId) => ({ patientId, slotId, requestId: randomUUID() })

// 两个后端进程共用隔离 MySQL，分别通过不同的 HTTP 地址访问。
async function compareAdmission(otherEndpoint) {
  const gated = new URL(otherEndpoint)
  assert.notEqual(gated.origin, api.origin)
  const gatedToken = ok(await httpCall(gated, '/api/user/login', null, { demoAccount: 'demo-a' })).token
  const contenderIds = await Promise.all(Array.from({ length: 20 }, (_, i) => addPatient(a, 'burst-' + i)))
  for (const [name, endpoint, token] of [['MySQL', api, a], ['Redis + MySQL', gated, gatedToken]]) {
    const warmup = await publish(admin, doctor, 1)
    ok(await httpCall(endpoint, appointmentPath, token, newBooking(patientA, warmup.id)))
    const slot = await publish(admin, doctor, 1)
    // 另一条排班用于测量连接池被热点请求占据时，对正常挂号的影响。
    const coldSlot = await publish(admin, doctor, 1)
    const payloads = contenderIds.map(patientId => newBooking(patientId, slot.id))
    let batch
    let coldBooking
    let peakWaiting = 0
    let releasedAt
    await withLockedSlot(slot.id, async () => {
      const measure = async payload => {
        const started = performance.now()
        const response = await httpCall(endpoint, appointmentPath, token, payload)
        const arrived = performance.now()
        return { ...response, payload, arrived, elapsed: arrived - started }
      }
      batch = Promise.all(payloads.map(measure))
      batch.catch(() => {}) // 先登记拒绝处理器，锁释放后 await batch 仍会抛出失败。
      const started = performance.now()
      do {
        await delay(50)
        peakWaiting = Math.max(peakWaiting, waitingForSlot(slot.id))
        if (!coldBooking && performance.now() - started >= 400) {
          coldBooking = measure(newBooking(patientA, coldSlot.id))
          coldBooking.catch(() => {})
        }
      } while (performance.now() - started < 1000)
      releasedAt = performance.now()
    })
    const responses = await batch
    const baseline = endpoint === api
    const expected = baseline ? { 200: 1, 409: 19 } : { 200: 1, 409: 3, 503: 16 }
    const [winner] = report(name, slot, responses, expected, 1)
    const busy = responses.filter(response => response.status === 503)
    const responsesBeforeUnlock = responses.filter(response => response.arrived < releasedAt).length
    const coldResponse = await coldBooking
    ok(coldResponse)
    const coldBeforeUnlock = coldResponse.arrived < releasedAt
    if (baseline) {
      assert.ok(peakWaiting > 4, '基线需要超过 4 条 MySQL 锁等待，检查连接池上限')
      assert.equal(responsesBeforeUnlock, 0)
    } else {
      assert.equal(peakWaiting, 4)
      assert.equal(responsesBeforeUnlock, 16)
      assert.ok(coldBeforeUnlock, '另一个排班应能在热排班行锁释放前完成挂号')
      assert.ok(busy.every(response => response.retryAfter === '1'))
      ok(await httpCall(gated, `${appointmentPath}/${winner}/cancel`, gatedToken, {}))
      const retried = ok(await httpCall(gated, appointmentPath, gatedToken, busy[0].payload))
      assert.equal(ok(await httpCall(gated, appointmentPath, gatedToken, busy[0].payload)).id, retried.id)
      assert.deepEqual(snapshot(slot.id), { capacity: 1, remaining: 0, rows: 2, activeRows: 1 })
    }
    console.log(JSON.stringify({
      name, slotId: slot.id, otherSlotId: coldSlot.id, peakWaiting,
      p95Ms: Object.fromEntries([200, 409, 503].map(status => {
        const samples = responses.filter(response => response.status === status)
        return [status, samples.length ? p95(samples) : null]
      })),
      responsesBeforeUnlock,
      batchP95Ms: p95(responses),
      acceptedMs: Math.round(responses.find(response => response.status === 200).elapsed),
      busyP95Ms: busy.length ? p95(busy) : null,
      otherSlotMs: Math.round(coldResponse.elapsed),
      otherSlotCompletedBeforeUnlock: coldBeforeUnlock
    }))
  }
}

function p95(responses) {
  const sorted = responses.map(response => response.elapsed).sort((left, right) => left - right)
  return Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1])
}

if (process.env.CLINIC_TEST_REDIS_API) {
  await compareAdmission(process.env.CLINIC_TEST_REDIS_API)
} else {
  await verifyBooking()
}

async function verifyBooking() {
  const pending = process.env.CLINIC_CONFIRMATION_ENABLED === 'true'
  async function verifyStatus(slot, id) {
    const detail = appointmentPath + '/' + id
    const before = ok(await call(detail, a))
    assert.equal(before.status, pending ? 'PENDING' : 'BOOKED')
    if (!pending) return
    assert.ok(before.expiresAt && before.serverNow)
    const occupied = snapshot(slot.id)
    const confirmed = ok(await call(detail + '/confirm', a, null))
    assert.deepEqual([confirmed.id, confirmed.status], [id, 'BOOKED'])
    assert.deepEqual(snapshot(slot.id), occupied)
    console.log('确认不再扣号', slot.id, id, before.expiresAt, occupied.remaining)
  }
  const c1 = await publish(admin, doctor, 1)
  const changedSlot = await publish(admin, doctor, 1)
  const original = newBooking(patientA, c1.id)
  const committed = await loseFirstResponse(a, original)
  assert.deepEqual(snapshot(c1.id), { capacity: 1, remaining: 0, rows: 1, activeRows: 1 })
  const replay = await book(a, original)
  const { serverNow, ...current } = ok(replay)
  const { serverNow: originalTime, ...saved } = ok(committed)
  assert.deepEqual(current, saved)
  assert.equal(current.status, pending ? 'PENDING' : 'BOOKED')
  if (pending) assert.ok(Date.parse(serverNow) >= Date.parse(originalTime))
  assert.equal(replay.data.startsAt, c1.startsAt)
  const duplicate = await book(a, newBooking(patientA, c1.id))
  assert.equal(duplicate.msg, '该就诊人已有此排班的预约')
  const changePatient = await book(a, { ...original, patientId: anotherA })
  const changeSlot = await book(a, { ...original, slotId: changedSlot.id })
  assert.equal(changePatient.msg, '同一请求键不能用于不同的预约')
  assert.equal(changeSlot.msg, changePatient.msg)
  report('C1（首个 200 仅代理收到，客户端断开）', c1,
    [committed, replay, duplicate, changePatient, changeSlot], { 200: 2, 409: 3 }, 1)
  assert.deepEqual(snapshot(changedSlot.id), { capacity: 1, remaining: 1, rows: 0, activeRows: 0 })
  await verifyStatus(c1, replay.data.id)

  const c2 = await publish(admin, doctor, 1, 'PM')
  const contenders = await Promise.all(Array.from({ length: 20 }, (_, index) => addPatient(a, 'R' + index)))
  assert.equal(new Set(contenders).size, 20)
  const c2Payloads = contenders.map(patientId => newBooking(patientId, c2.id))
  assert.equal(new Set(c2Payloads.map(payload => payload.requestId)).size, 20)
  const [c2Id] = report('C2', c2, await startTogether(a, c2Payloads), { 200: 1, 409: 19 }, 1)
  await verifyStatus(c2, c2Id)

  const foreign = await publish(admin, doctor, 1)
  report('C3 归属', foreign, [await book(a, newBooking(patientB, foreign.id))], { 404: 1 }, 0)

  const c3 = await publish(admin, doctor, 1)
  const c3Payload = newBooking(anotherA, c3.id)
  const [c3Id] = report('C3 同键并发', c3,
    await raceReplays(a, c3Payload), { 200: 10 }, 1)
  await verifyStatus(c3, c3Id)

  const aRecords = ok(await call(appointmentPath, a))
  assert.deepEqual(aRecords.slice(0, 3).map(row => row.id), [c3Id, c2Id, replay.data.id])
  assert.ok(aRecords.every(row => row.patientId !== patientB))
  const bRecords = ok(await call(appointmentPath, b))
  assert.ok(bRecords.every(row => ![c3Id, c2Id, replay.data.id].includes(row.id)))
  const visible = ok(await call(`/api/user/slots?departmentId=${doctor.departmentId}&date=${c1.date}`, a))
  assert.equal(visible.find(slot => slot.id === c1.id)?.remaining, 0)

  let past
  for (let days = 1; days <= 366; days++) {
    const date = new Date(dateBase - days * 86400000).toISOString().slice(0, 10)
    const id = Number(mysql(`
      INSERT INTO clinic_slot (doctor_id, service_date, period, capacity, remaining)
      SELECT ${doctor.id}, '${date}', 'AM', 1, 1
      WHERE NOT EXISTS (
        SELECT 1 FROM clinic_slot WHERE doctor_id = ${doctor.id} AND service_date = '${date}' AND period = 'AM'
      );
      SELECT LAST_INSERT_ID();
    `))
    if (id) {
      past = { id, capacity: 1, startsAt: date + 'T09:00:00+08:00' }
      break
    }
  }
  assert.ok(past, '未找到可创建已开始测试夹具的日期')
  report('补充：新挂已开始的排班', past, [await book(a, newBooking(patientA, past.id))], { 409: 1 }, 0)
  console.log(JSON.stringify({ fixture, mysql: mysql('SELECT VERSION()'), listOrder: [c3Id, c2Id, replay.data.id] }))
}
