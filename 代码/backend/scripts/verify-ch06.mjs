import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  requireSandbox, mysql, get, post, expect, snapshot, setClock, locked, waitForLocks, nextDate,
  staff, patient, fixture, db, patientPath, doctorPath, see, queue, bookConfirmed, doctorView
} from './acceptance.mjs'

requireSandbox('06')
assert.ok(process.env.CLINIC_TEST_API, '请指定隔离 API')
const admin = await staff('admin')
const doctor = await staff('doctor-a')
const other = await staff('doctor-b')
const a = await patient('demo-a')
const b = await patient('demo-b')
const doc = doctor.token
const check = (token, id) => post(`${patientPath}/${id}/check-in`, token)
const detail = (token, id) => get(`${patientPath}/${id}`, token)
const arrivals = (slot, token = doc) => get(`/api/doctor/slots/${slot}/queue`, token)
const call = (slot, requestId = randomUUID(), token = doc) =>
  post(`/api/doctor/slots/${slot}/call-next`, token, { requestId })
const complete = (id, token = doc) => post(`${doctorPath}/${id}/complete`, token)

async function person(token, name) {
  const displayName = `F6-${fixture}-${name}`
  const { id } = expect(await post('/api/user/patients', token, { displayName }), 200)
  assert.equal(mysql(`SELECT COUNT(*) FROM patient_profile WHERE id=${id} AND display_name='${displayName}'`), '1',
    'API 与 MySQL 必须指向同一隔离库')
  return id
}

const he = await person(a, '小禾')
const yu = await person(b, '小雨')
async function publish(date, period, capacity) {
  const slot = expect(await post('/api/admin/slots', admin.token, {
    date, period, capacity, doctorId: doctor.staffId
  }), 200)
  assert.equal(snapshot(slot).remaining, capacity)
  return slot
}

async function pair() {
  const date = nextDate()
  setClock(date, '08:55:00')
  const slot = await publish(date, 'AM', 2)
  async function book(token, patientId) {
    const requestId = randomUUID()
    const row = expect(await bookConfirmed(token, { slotId: slot.id, patientId, requestId }), 200)
    assert.equal(mysql(`SELECT request_id FROM appointment WHERE id=${row.id} AND slot_id=${slot.id}`), requestId)
    return row.id
  }
  const rain = await book(b, yu)
  const grain = await book(a, he)
  assert.equal(snapshot(slot).remaining, 0)
  return { slot, rain, grain, date }
}

function audit(label, slot, expected) {
  const rows = mysql(`SELECT a.id,a.status,q.queue_no,q.sort_seq,q.status FROM appointment a
    LEFT JOIN visit_queue q ON q.appointment_id=a.id WHERE a.slot_id=${slot.id} ORDER BY q.sort_seq,a.id`)
  assert.equal(rows, expected.join('\n'))
  const { remaining } = snapshot(slot)
  assert.equal(remaining, 0)
  console.log(label, { slot: slot.id, remaining, rows })
}
const waiting = (id, n) => [id, 'BOOKED', n, n, 'WAITING'].join('\t')
async function arrive({ date, grain, rain }) {
  setClock(date, '09:00:00')
  const first = expect(await check(a, grain), 200)
  const second = expect(await check(b, rain), 200)
  assert.deepEqual(first.queue, { number: 1, status: 'WAITING', round: 1, checkedInAt: date + 'T09:00:00+08:00', aheadCount: 0 })
  assert.deepEqual(second.queue, { ...first.queue, number: 2, aheadCount: 1 })
  return [first, second]
}

// F5 需要第一版准备的三条历史预约。未提供夹具时显式报告未执行。
if (process.argv.includes('--legacy')) {
  const date = '2035-01-01'
  const rows = expect(await get(patientPath, a), 200).filter(r => r.date === date && r.patientName.startsWith('F5-'))
  assert.deepEqual(rows.map(r => [r.patientName, r.status, r.queue]), [
    ['F5-历史取消', 'CANCELLED', null], ['F5-历史预约', 'BOOKED', null], ['F5-历史接诊', 'SEEN', null]
  ])
  const [cancelled, booked, seen] = rows
  const slot = { id: booked.slotId, capacity: 3 }
  assert.ok(rows.every(row => row.slotId === slot.id))
  const before = snapshot(slot)
  assert.equal(before.remaining, 1)
  setClock(date, '09:00:00')
  assert.deepEqual(expect(await post(`${doctorPath}/${seen.id}/see`, doc), 200), seen)
  expect(await call(slot.id), 409)
  expect(await check(a, cancelled.id), 409)
  const arrived = expect(await check(a, booked.id), 200)
  assert.deepEqual([arrived.queue.number, arrived.queue.status], [1, 'WAITING'])
  assert.equal(mysql(`SELECT appointment_id FROM visit_queue WHERE slot_id=${slot.id}`), String(booked.id))
  assert.deepEqual(snapshot(slot), before)
  console.log('F5', slot, rows.map(r => r.id), before)
} else console.log('F5 未运行，需旧版夹具升级后指定 --legacy')

// F1：先挂小雨，先签小禾。
{
  const data = await pair()
  const { slot, grain, rain, date } = data
  setClock(date, '08:59:59')
  expect(await check(a, grain), 409)
  assert.equal(mysql(`SELECT COUNT(*) FROM visit_queue WHERE slot_id=${slot.id}`), '0')
  const [first, second] = await arrive(data)
  assert.deepEqual(expect(await queue(doc, date), 200), [second, first].map(doctorView))
  assert.deepEqual(expect(await arrivals(slot.id), 200), { current: null, waiting: [first, second].map(doctorView), missed: [] })
  audit('F1', slot, [waiting(grain, 1), waiting(rain, 2)])
}

// F2：同一批独立 HTTP 连接起跑，默认连接池最多同时借出 10 条连接。
{
  const { slot, grain, rain, date } = await pair()
  setClock(date, '09:00:00')
  await locked('clinic_slot', slot.id, async release => {
    const batch = Promise.all([check(a, grain), check(b, rain), ...Array.from({ length: 9 }, () => check(a, grain))])
    await waitForLocks('clinic_slot', slot.id, 10)
    await release()
    const [first, second, ...rest] = (await batch).map(response => expect(response, 200))
    for (const row of rest) assert.deepEqual(row, first)
    assert.deepEqual(expect(await check(a, grain), 200), first)
    expect(await detail(b, grain), 404)
    const ordered = [first, second].sort((x, y) => x.queue.number - y.queue.number)
    assert.deepEqual(ordered.map(row => row.queue.number), [1, 2])
    audit('F2', slot, ordered.map(row => waiting(row.id, row.queue.number)))
  })
}

// F3：权限、格式拒绝均不得产生签到或叫号。
{
  const data = await pair()
  const { slot, date, grain, rain } = data
  const pm = await publish(date, 'PM', 1)
  setClock(date, '09:00:00')
  for (const [fn, wrong, foreign, id] of [
    [(t, id) => detail(t, id), doc, b, grain],
    [(t, id) => check(t, id), doc, b, grain],
    [(t, id) => arrivals(id, t), a, other.token, slot.id],
    [(t, id) => call(id, randomUUID(), t), a, other.token, slot.id],
    [(t, id) => see(t, id), a, other.token, grain],
    [(t, id) => complete(id, t), a, other.token, grain]
  ]) {
    expect(await fn(null, id), 401)
    expect(await fn(wrong, id), 403)
    expect(await fn(foreign, id), 404)
    expect(await fn(wrong === doc ? a : doc, 'bad'), 400)
  }
  expect(await call(slot.id, 'bad'), 400)
  expect(await post(`/api/doctor/slots/${slot.id}/call-next`, doc, { requestId: randomUUID(), patientId: he }), 400)
  assert.equal(mysql(`SELECT COUNT(*) FROM visit_queue WHERE slot_id=${slot.id}`), '0')
  await arrive(data)
  const keys = [randomUUID(), randomUUID()]
  await locked('clinic_slot', slot.id, async release => {
    const batch = Promise.all(keys.map(key => call(slot.id, key)))
    await waitForLocks('clinic_slot', slot.id, 2)
    await release()
    const responses = await batch
    const i = responses.findIndex(r => r.http === 200)
    assert.ok(i >= 0)
    const hit = expect(responses[i], 200)
    expect(responses[1 - i], 409)
    assert.equal(hit.id, grain)
    assert.deepEqual(expect(await call(slot.id, keys[i]), 200), hit)
    expect(await call(pm.id, keys[i]), 409)
    assert.equal(mysql(`SELECT request_id FROM call_request WHERE slot_id=${slot.id}`), keys[i])
    console.log('F3', keys, responses.map(r => r.http))
  })
  audit('F3', slot, [waiting(grain, 1).replace('WAITING', 'CALLED'), waiting(rain, 2)])
}

// F4：每一步比对双方查询与独立 SQL。
{
  const data = await pair()
  const { slot, date, grain, rain } = data
  await arrive(data)
  const key = randomUUID()
  const called = expect(await call(slot.id, key), 200)
  expect(await see(doc, rain), 409)
  expect(await complete(grain), 409)
  async function verify(row, status, progress) {
    assert.deepEqual([row.id, row.status, row.queue.status, row.queue.number], [grain, status, progress, 1])
    assert.deepEqual(expect(await detail(a, grain), 200), row)
    assert.deepEqual(expect(await get(patientPath, a), 200).find(r => r.id === grain), row)
    assert.deepEqual(expect(await queue(doc, date), 200).find(r => r.id === grain), row)
    assert.deepEqual(expect(await arrivals(slot.id), 200).current, progress === 'COMPLETED' ? null : row)
    audit('F4', slot, [[grain, status, 1, 1, progress].join('\t'), waiting(rain, 2)])
  }
  await verify(called, 'BOOKED', 'CALLED')
  const started = expect(await see(doc, grain), 200)
  assert.deepEqual(expect(await see(doc, grain), 200), started)
  expect(await call(slot.id), 409)
  await verify(started, 'SEEN', 'IN_SERVICE')
  const done = expect(await complete(grain), 200)
  assert.deepEqual(expect(await complete(grain), 200), done)
  assert.deepEqual(expect(await call(slot.id, key), 200), done)
  await verify(done, 'SEEN', 'COMPLETED')
  const next = expect(await call(slot.id), 200)
  assert.deepEqual([next.id, next.queue.number, next.queue.status], [rain, 2, 'CALLED'])
  assert.deepEqual(expect(await detail(b, rain), 200), next)
  const records = mysql(`SELECT request_id,appointment_id FROM call_request WHERE slot_id=${slot.id} ORDER BY appointment_id DESC`)
  assert.equal(records.split('\n').length, 2)
  console.log('F4', records)
}

console.log({ fixture, db, mysql: mysql('SELECT VERSION()') })
