import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { renameSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const env = process.env
const api = new URL(env.CLINIC_TEST_API || 'http://127.0.0.1:18096')
const db = env.CLINIC_TEST_DB_NAME
const clockFile = env.CLINIC_TEST_CLOCK_FILE
const staffPassword = env.CLINIC_TEST_ADMIN_PASSWORD
assert.match(db || '', /^clinic_ch04_[a-zA-Z0-9_]+$/, '请指定独立验收库 CLINIC_TEST_DB_NAME')
assert.ok(clockFile && staffPassword, '请设置 CLINIC_TEST_CLOCK_FILE 和 CLINIC_TEST_ADMIN_PASSWORD')
const mysqlExe = env.CLINIC_TEST_MYSQL || 'mysql'
const mysqlArgs = [
  '-h', env.CLINIC_TEST_DB_HOST || '127.0.0.1', '-P', env.CLINIC_TEST_DB_PORT || '3306',
  '-u', env.CLINIC_TEST_DB_USER || 'root', '--default-character-set=utf8mb4',
  '--batch', '--skip-column-names', db
]
const patientPath = '/api/user/appointments'
const doctorPath = '/api/doctor/appointments'
const fixture = randomUUID().slice(0, 8)

function mysql(query) {
  return execFileSync(mysqlExe, [...mysqlArgs, '-e', query], { encoding: 'utf8', windowsHide: true }).trim()
}

function call(method, path, token, body) {
  const data = body === undefined ? undefined : JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, api), {
      method,
      agent: false,
      headers: {
        ...(token && { Authorization: 'Bearer ' + token }),
        ...(data !== undefined && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) })
      }
    }, response => {
      response.setEncoding('utf8')
      let payload = ''
      response.on('data', chunk => { payload += chunk })
      response.on('error', reject)
      response.on('end', () => {
        try {
          resolve({ http: response.statusCode, ...JSON.parse(payload) })
        } catch (error) {
          reject(new Error('非 JSON 响应，HTTP ' + response.statusCode, { cause: error }))
        }
      })
    })
    req.on('error', reject)
    req.setTimeout(25000, () => req.destroy(new Error('HTTP 请求超时')))
    req.end(data)
  })
}

const get = (path, token) => call('GET', path, token)
const post = (path, token, body) => call('POST', path, token, body)
const cancel = (token, id) => post(`${patientPath}/${id}/cancel`, token)
const see = (token, id) => post(`${doctorPath}/${id}/see`, token)
const queue = (token, date) => get(`${doctorPath}?date=${date}`, token)

function expect(response, http) {
  assert.equal(response.http, http, JSON.stringify(response))
  assert.equal(response.code, http === 200 ? 1 : 0, JSON.stringify(response))
  return response.data
}

function terminal(response, appointment, status) {
  assert.deepEqual(expect(response, 200), { ...appointment, status })
}

function snapshot(slot) {
  const result = mysql(`
    SELECT s.capacity, s.remaining, COUNT(a.id),
           SUM(CASE WHEN a.status = 'BOOKED' THEN 1 ELSE 0 END),
           SUM(CASE WHEN a.status = 'SEEN' THEN 1 ELSE 0 END),
           SUM(CASE WHEN a.status = 'CANCELLED' THEN 1 ELSE 0 END)
    FROM clinic_slot s LEFT JOIN appointment a ON a.slot_id = s.id
    WHERE s.id = ${slot.id} GROUP BY s.id;
  `)
  assert.ok(result, '验收 API 和验收脚本应连接同一个独立库')
  const [capacity, remaining, rows, booked, seen, cancelled] = result.split('\t').map(Number)
  assert.equal(capacity, slot.capacity)
  assert.ok(remaining >= 0 && remaining <= capacity)
  assert.equal(capacity - remaining, booked + seen)
  assert.equal(rows, booked + seen + cancelled)
  return { capacity, remaining, rows, booked, seen, cancelled }
}

function report(name, slot, before, responses, ids) {
  const statuses = {}
  for (const response of responses) statuses[response.http] = (statuses[response.http] || 0) + 1
  const final = snapshot(slot)
  const records = mysql(`SELECT id, status FROM appointment WHERE slot_id = ${slot.id} ORDER BY id`)
    .split(/\r?\n/).filter(Boolean).map(row => {
      const [id, status] = row.split('\t')
      return { id: Number(id), status }
    })
  console.log(JSON.stringify({ name, slotId: slot.id, startsAt: slot.startsAt, statuses,
    appointmentIds: ids, before: before.remaining, final, records }))
  return final
}

function setClock(date, time) {
  const temporary = clockFile + '.' + fixture
  writeFileSync(temporary, `${date}T${time}+08:00\n`, 'utf8')
  renameSync(temporary, clockFile)
}

async function locked(table, id, work) {
  const locker = spawn(mysqlExe, [...mysqlArgs, '--unbuffered'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'inherit']
  })
  const lines = createInterface({ input: locker.stdout })
  const closed = once(locker, 'close')
  const ready = once(lines, 'line', { signal: AbortSignal.timeout(8000) })
  let released = false
  function release(sql = 'ROLLBACK;') {
    if (!released) locker.stdin.end(sql + '\n')
    released = true
    return closed
  }
  locker.stdin.write(`START TRANSACTION;\nSELECT 'locked' FROM ${table} WHERE id = ${id} FOR UPDATE;\n`)
  try {
    assert.deepEqual(await ready, ['locked'])
    await work(release)
  } finally {
    const [exit] = await release()
    assert.equal(exit, 0)
  }
}

async function waitForLocks(table, id, expected) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const waiting = Number(mysql(`
      SELECT COUNT(DISTINCT w.REQUESTING_ENGINE_TRANSACTION_ID)
      FROM performance_schema.data_lock_waits w
      JOIN performance_schema.data_locks l
        ON l.ENGINE_LOCK_ID = w.REQUESTING_ENGINE_LOCK_ID AND l.ENGINE = w.ENGINE
      WHERE l.OBJECT_SCHEMA = DATABASE() AND l.OBJECT_NAME = '${table}'
        AND l.INDEX_NAME = 'PRIMARY' AND l.LOCK_DATA = '${id}';
    `))
    if (waiting >= expected) {
      console.log(JSON.stringify({ name: '锁等待', table, id, waitingTransactions: waiting }))
      return
    }
    await delay(100)
  }
  assert.fail(`未观察到 ${expected} 个事务等待 ${table} 主键 ${id}`)
}

let days = 0
function nextDate() {
  for (let attempts = 0; attempts < 3660; attempts++) {
    const date = new Date(Date.UTC(2035, 0, ++days)).toISOString().slice(0, 10)
    if (mysql(`SELECT COUNT(*) FROM clinic_slot WHERE service_date = '${date}'`) === '0') return date
  }
  throw new Error('没有可用的独立验收排班日期')
}

function followingDay(date) {
  return new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10)
}

async function staff(username) {
  return expect(await post('/api/staff/login', null, { username, password: staffPassword }), 200)
}

async function patient(demoAccount) {
  return expect(await post('/api/user/login', null, { demoAccount }), 200).token
}

const admin = await staff('admin')
const doctorA = await staff('doctor-a')
const doctorB = await staff('doctor-b')
const a = await patient('demo-a')
const b = await patient('demo-b')
const patientA = expect(await post('/api/user/patients', a, { displayName: `D4-${fixture}-A` }), 200).id
const patientA2 = expect(await post('/api/user/patients', a, { displayName: `D4-${fixture}-A2` }), 200).id

async function publish(date, capacity = 1, period = 'AM', doctor = doctorA) {
  const slot = expect(await post('/api/admin/slots', admin.token, {
    doctorId: doctor.staffId, date, period, capacity
  }), 200)
  assert.equal(snapshot(slot).remaining, capacity)
  return slot
}

function bookPayload(slot, patientId = patientA) {
  return { slotId: slot.id, patientId, requestId: randomUUID() }
}

async function book(slot, patientId) {
  return expect(await post(patientPath, a, bookPayload(slot, patientId)), 200)
}

const d1Date = nextDate()
setClock(d1Date, '08:00:00')
const d1 = await publish(d1Date)
const original = bookPayload(d1)
const booked = expect(await post(patientPath, a, original), 200)
const d1Before = snapshot(d1)
assert.equal(d1Before.remaining, 0)
const sequential = [await cancel(a, booked.id), await cancel(a, booked.id)]
const retries = await Promise.all(Array.from({ length: 8 }, () => cancel(a, booked.id)))
const replay = await post(patientPath, a, original)
for (const response of [...sequential, ...retries, replay]) terminal(response, booked, 'CANCELLED')
const refilled = report('D1 连续取消、并发重试、原请求键', d1, d1Before,
  [...sequential, ...retries, replay], [booked.id])
assert.equal(refilled.remaining, 1)
const rebooking = await post(patientPath, a, bookPayload(d1))
const rebooked = expect(rebooking, 200)
assert.notEqual(rebooked.id, booked.id)
assert.equal(rebooked.status, 'BOOKED')
const patientList = expect(await get(patientPath, a), 200)
assert.deepEqual(patientList.find(row => row.id === booked.id), { ...booked, status: 'CANCELLED' })
assert.deepEqual(patientList.find(row => row.id === rebooked.id), rebooked)
assert.equal(report('D1 换键重约', d1, refilled, [rebooking], [booked.id, rebooked.id]).remaining, 0)

const d1RaceDate = nextDate()
setClock(d1RaceDate, '08:00:00')
const d1Race = await publish(d1RaceDate)
const d1Old = await book(d1Race)
const d1RaceBefore = snapshot(d1Race)
await locked('appointment', d1Old.id, async release => {
  const cancellations = [cancel(a, d1Old.id)]
  await waitForLocks('appointment', d1Old.id, 1)
  const newBooking = post(patientPath, a, bookPayload(d1Race))
  cancellations.push(...Array.from({ length: 4 }, () => cancel(a, d1Old.id)))
  await waitForLocks('clinic_slot', d1Race.id, 5)
  await release()
  const outcomes = await Promise.all(cancellations)
  for (const response of outcomes) terminal(response, d1Old, 'CANCELLED')
  const response = await newBooking
  const newRecord = expect(response, 200)
  assert.notEqual(newRecord.id, d1Old.id)
  assert.equal(newRecord.status, 'BOOKED')
  const final = report('D1 首次取消与重约并发', d1Race, d1RaceBefore, [...outcomes, response],
    [d1Old.id, newRecord.id])
  assert.deepEqual([final.remaining, final.booked, final.cancelled], [0, 1, 1])
})

const d2Date = nextDate()
setClock(d2Date, '08:00:00')
const d2am = await publish(d2Date, 3)
const d2pm = await publish(d2Date, 1, 'PM')
const d2Other = await publish(d2Date, 1, 'AM', doctorB)
const d2OtherDate = await publish(nextDate())
const pm = await book(d2pm)
const own = await book(d2am)
const waiting = await book(d2am, patientA2)
const differentDoctor = await book(d2Other)
const differentDate = await book(d2OtherDate)
const d2Before = snapshot(d2am)
const denied = [
  [await cancel(b, own.id), 404], [await see(doctorB.token, own.id), 404],
  [await see(admin.token, own.id), 403], [await cancel(doctorA.token, own.id), 403],
  [await see(a, own.id), 403], [await cancel(null, own.id), 401], [await see(null, own.id), 401],
  [await queue(null, d2Date), 401], [await queue(admin.token, d2Date), 403],
  [await queue(doctorA.token, '2035-02-30'), 400], [await get(doctorPath, doctorA.token), 400]
]
for (const [response, status] of denied) expect(response, status)
assert.deepEqual(report('D2 权限拒绝', d2am, d2Before, denied.map(([response]) => response), [own.id, waiting.id]), d2Before)
assert.deepEqual(expect(await queue(doctorA.token, d2Date), 200).map(row => row.id), [own.id, waiting.id, pm.id])
const cancelled = await cancel(a, pm.id)
terminal(cancelled, pm, 'CANCELLED')
setClock(d2Date, '14:00:00')
const seen = await see(doctorA.token, own.id)
terminal(seen, own, 'SEEN')
const ownQueue = await queue(doctorA.token, d2Date)
assert.deepEqual(expect(ownQueue, 200), [{ ...own, status: 'SEEN' }, waiting])
assert.deepEqual(expect(await queue(doctorB.token, d2Date), 200), [differentDoctor])
assert.deepEqual(expect(await queue(doctorA.token, d2OtherDate.date), 200), [differentDate])
assert.equal(report('D2 医生名单及排序', d2am, d2Before, [seen, ownQueue], [own.id, waiting.id]).remaining, d2Before.remaining)
assert.equal(report('D2 已取消从名单移除', d2pm, { remaining: 0 }, [cancelled, ownQueue], [pm.id]).remaining, 1)
snapshot(d2Other)
snapshot(d2OtherDate)

const boundaryDate = nextDate()
setClock(boundaryDate, '08:00:00')
const beforeStart = await publish(boundaryDate, 1, 'AM')
const nextDay = await publish(boundaryDate, 1, 'AM', doctorB)
const early = await book(beforeStart)
const late = await book(nextDay)
setClock(boundaryDate, '08:59:59')
const tooEarly = await see(doctorA.token, early.id)
expect(tooEarly, 409)
const earlyCancel = await cancel(a, early.id)
terminal(earlyCancel, early, 'CANCELLED')
setClock(boundaryDate, '09:00:00')
const cancelReplay = await cancel(a, early.id)
terminal(cancelReplay, early, 'CANCELLED')
const seeCancelled = await see(doctorA.token, early.id)
expect(seeCancelled, 409)
assert.equal(report('D3 08:59:59 取消，跨窗重试', beforeStart, { remaining: 0 },
  [tooEarly, earlyCancel, cancelReplay, seeCancelled], [early.id]).remaining, 1)
setClock(followingDay(boundaryDate), '09:00:00')
const tooLateToSee = await see(doctorB.token, late.id)
expect(tooLateToSee, 409)
const d3Next = report('D3 隔日首次接诊', nextDay, { remaining: 0 }, [tooLateToSee], [late.id])
assert.deepEqual([d3Next.booked, d3Next.remaining], [1, 0])

// Use an independent AM appointment so both sides of the 09:00 boundary are exact.
const atNineDate = nextDate()
setClock(atNineDate, '08:59:59')
const atNine = await publish(atNineDate)
const nine = await book(atNine)
const nineBefore = snapshot(atNine)
setClock(atNineDate, '09:00:00')
const tooLateToCancel = await cancel(a, nine.id)
expect(tooLateToCancel, 409)
const atNineSeen = await see(doctorA.token, nine.id)
terminal(atNineSeen, nine, 'SEEN')
const cancelSeen = await cancel(a, nine.id)
expect(cancelSeen, 409)
assert.equal(report('D3 09:00:00 接诊', atNine, nineBefore,
  [tooLateToCancel, atNineSeen, cancelSeen], [nine.id]).remaining, 0)
setClock(followingDay(atNineDate), '09:00:00')
const repeatSeen = await see(doctorA.token, nine.id)
terminal(repeatSeen, nine, 'SEEN')
assert.equal(report('D3 隔日重复接诊', atNine, nineBefore, [repeatSeen], [nine.id]).seen, 1)

for (const winner of ['CANCELLED', 'SEEN']) {
  const date = nextDate()
  setClock(date, '08:59:59')
  const slot = await publish(date)
  const appointment = await book(slot)
  const before = snapshot(slot)
  const cancelWins = winner === 'CANCELLED'
  await locked(cancelWins ? 'appointment' : 'clinic_slot', cancelWins ? appointment.id : slot.id, async release => {
    const cancellation = cancel(a, appointment.id)
    if (cancelWins) await waitForLocks('appointment', appointment.id, 1)
    else await waitForLocks('clinic_slot', slot.id, 1)
    setClock(date, '09:00:00')
    const consultation = see(doctorA.token, appointment.id)
    await waitForLocks('clinic_slot', slot.id, cancelWins ? 1 : 2)
    await release()
    const outcomes = await Promise.all([cancellation, consultation])
    terminal(outcomes[cancelWins ? 0 : 1], appointment, winner)
    expect(outcomes[cancelWins ? 1 : 0], 409)
    const repeat = cancelWins ? await cancel(a, appointment.id) : await see(doctorA.token, appointment.id)
    terminal(repeat, appointment, winner)
    assert.deepEqual(expect(await get(patientPath, a), 200).find(row => row.id === appointment.id),
      { ...appointment, status: winner })
    const final = report(`D3 跨开始边界竞争，${winner} 获胜`, slot, before, [...outcomes, repeat], [appointment.id])
    assert.deepEqual([final.rows, final.remaining, final.seen, final.cancelled],
      cancelWins ? [1, 1, 0, 1] : [1, 0, 1, 0])
  })
}

// An independent writer that holds only the appointment row forces the conditional UPDATE to match zero.
const changedDate = nextDate()
setClock(changedDate, '08:59:59')
const changedSlot = await publish(changedDate)
const changedAppointment = await book(changedSlot)
const changedBefore = snapshot(changedSlot)
await locked('appointment', changedAppointment.id, async release => {
  const cancellation = cancel(a, changedAppointment.id)
  await waitForLocks('appointment', changedAppointment.id, 1)
  await release(`UPDATE appointment SET status = 'SEEN' WHERE id = ${changedAppointment.id};\nCOMMIT;`)
  const response = await cancellation
  expect(response, 409)
  assert.equal(response.msg, '预约已接诊')
  const final = report('D3 条件更新零行后读取最新状态', changedSlot, changedBefore, [response], [changedAppointment.id])
  assert.deepEqual([final.remaining, final.seen], [0, 1])
})

console.log(JSON.stringify({ fixture, mysql: mysql('SELECT VERSION()'), db, result: 'D1–D3 passed' }))
