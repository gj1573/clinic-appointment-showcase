import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  requireSandbox, mysql, get, post, expect, snapshot, setClock, locked, waitForLocks, nextDate,
  staff, patient, fixture, db, patientPath, doctorPath, see, bookConfirmed, doctorView
} from './acceptance.mjs'

requireSandbox('07')
assert.ok(process.env.CLINIC_TEST_API, '请指定隔离 API')
const [phase, target] = process.argv.slice(2)
const doctor = await staff('doctor-a')
const doc = doctor.token
const a = await patient('demo-a')
const b = await patient('demo-b')
const input = (round = 1) => ({ requestId: randomUUID(), round })
const miss = (id, body = input()) => post(`${doctorPath}/${id}/miss`, doc, body)
const requeue = (id, body = input()) => post(`${patientPath}/${id}/requeue`, a, body)
const call = (slot, requestId = randomUUID()) =>
  post(`/api/doctor/slots/${slot.id}/call-next`, doc, { requestId })
const arrivals = async slot => expect(await get(`/api/doctor/slots/${slot.id}/queue`, doc), 200)
const detail = async (token, id) => expect(await get(`${patientPath}/${id}`, token), 200)
const compact = row => [row.id, row.status, row.queue.number, row.queue.round, row.queue.status]
const history = slot => mysql(`SELECT appointment_id,round_no,action,created_at FROM call_request
  WHERE slot_id=${slot.id} ORDER BY id`)

async function pair() {
  const date = nextDate()
  setClock(date, '08:55:00')
  const admin = await staff('admin')
  const slot = expect(await post('/api/admin/slots', admin.token, {
    date, period: 'AM', capacity: 2, doctorId: doctor.staffId
  }), 200)
  async function book(token, name) {
    const displayName = `G7-${fixture}-${name}`
    const { id: patientId } = expect(await post('/api/user/patients', token, { displayName }), 200)
    assert.equal(mysql(`SELECT display_name FROM patient_profile WHERE id=${patientId}`), displayName)
    const requestId = randomUUID()
    const row = expect(await bookConfirmed(token, { slotId: slot.id, patientId, requestId }), 200)
    assert.equal(mysql(`SELECT request_id FROM appointment WHERE id=${row.id} AND slot_id=${slot.id}`), requestId)
    return row.id
  }
  const rain = await book(b, '小雨')
  const grain = await book(a, '小禾')
  setClock(date, '09:00:00')
  for (const [token, id, number] of [[a, grain, 1], [b, rain, 2]]) {
    const row = expect(await post(`${patientPath}/${id}/check-in`, token), 200)
    assert.deepEqual(compact(row), [id, 'BOOKED', number, 1, 'WAITING'])
  }
  const key = randomUUID()
  assert.equal(expect(await call(slot, key), 200).id, grain)
  return { date, slot, grain, rain, key }
}

async function race(slot, requests) {
  let responses
  await locked('clinic_slot', slot.id, async release => {
    const batch = Promise.all(requests.map(run => run()))
    await waitForLocks('clinic_slot', slot.id, requests.length)
    await release()
    responses = await batch
  })
  return responses
}

// 每次独立从 MySQL、医生队列和患者详情读取，输出重启前后同一组字段。
async function audit(label, { slot, grain, rain }, called = false) {
  const sql = mysql(`SELECT a.id,a.status,q.queue_no,q.sort_seq,q.round_no,q.status FROM appointment a
    JOIN visit_queue q ON a.id=q.appointment_id WHERE a.slot_id=${slot.id} ORDER BY q.sort_seq,q.id`)
  assert.equal(sql, [ [rain,'BOOKED',2,2,1,called ? 'CALLED' : 'WAITING'], [grain,'BOOKED',1,3,2,'WAITING'] ]
    .map(row => row.join('\t')).join('\n'))
  const queue = await arrivals(slot)
  const first = await detail(b, rain)
  const second = await detail(a, grain)
  assert.deepEqual([first.queue.aheadCount, second.queue.aheadCount], called ? [null, 0] : [0, 1])
  assert.deepEqual(queue, { current: called ? first : null, waiting: (called ? [second] : [first, second]).map(doctorView), missed: [] })
  assert.deepEqual(compact(second), [grain,'BOOKED',1,2,'WAITING'])
  assert.deepEqual(compact(first), [rain,'BOOKED',2,1,called ? 'CALLED' : 'WAITING'])
  assert.equal(snapshot(slot).remaining, 0)
  console.log(JSON.stringify({ label, slotId: slot.id, sql, current: queue.current && compact(queue.current),
    waiting: queue.waiting.map(compact), missed: queue.missed, remaining: 0 }))
}

async function guard({ slot, grain, rain, key }) {
  const other = await staff('doctor-b')
  const before = history(slot)
  const queue = await arrivals(slot)
  for (const [path, own, wrong, foreign] of [
    [`${doctorPath}/${grain}/miss`, doc, a, other.token],
    [`${patientPath}/${grain}/requeue`, a, doc, b]
  ]) {
    expect(await post(path, null, input()), 401)
    expect(await post(path, wrong, input()), 403)
    expect(await post(path, foreign, input()), 404)
    for (const bad of [{}, { ...input(), requestId: 'bad' }, input(0), input(1.5), input('1'),
      { ...input(), doctorId: doctor.staffId }]) expect(await post(path, own, bad), 400)
  }
  expect(await post(`${doctorPath}/${grain}/see`, doc), 400)
  expect(await see(doc, grain, '1'), 400)
  expect(await miss(grain, { requestId: key, round: 1 }), 409)
  expect(await miss(rain), 409)
  expect(await requeue(grain), 409)
  assert.deepEqual(await arrivals(slot), queue)
  assert.equal(history(slot), before)
  console.log('G 权限、格式、动作冲突及无写入', slot.id)
}

async function firstRound(data, concurrent) {
  const { date, slot, grain, rain } = data
  const oldMiss = input()
  const oldReturn = input()
  setClock(date, '09:01:00')
  const missed = expect(await miss(grain, oldMiss), 200)
  assert.deepEqual(compact(missed), [grain,'BOOKED',1,1,'MISSED'])
  assert.deepEqual(await arrivals(slot), { current: null, waiting: [doctorView(await detail(b, rain))], missed: [missed] })
  assert.deepEqual(await detail(a, grain), missed)
  expect(await miss(rain, oldMiss), 409)
  expect(await call(slot, oldMiss.requestId), 409)
  assert.equal(snapshot(slot).booked, 2)
  setClock(date, '09:02:00')
  const submit = () => requeue(grain, oldReturn)
  const responses = concurrent ? await race(slot, Array(10).fill(submit)) : [await submit()]
  const returned = expect(responses[0], 200)
  for (const response of responses) assert.deepEqual(expect(response, 200), returned)
  assert.equal(returned.queue.checkedInAt, missed.queue.checkedInAt)
  assert.deepEqual(expect(await miss(grain, oldMiss), 200), doctorView(returned))
  assert.deepEqual(expect(await post(`${patientPath}/${grain}/check-in`, a), 200), returned)
  assert.equal(history(slot), ['CALL_NEXT','MISS','REQUEUE'].map((action, i) =>
    `${grain}\t1\t${action}\t${date} 09:0${i}:00.000000`).join('\n'))
  await audit(concurrent ? 'G2 ×10' : 'G1 / G4 重启前', data)
  return { oldMiss, oldReturn }
}

async function twoRounds() {
  const data = await pair()
  const { slot, date, grain, rain } = data
  await guard(data)
  const { oldMiss, oldReturn } = await firstRound(data, true)
  assert.equal(expect(await call(slot), 200).id, rain)
  expect(await see(doc, rain), 200)
  expect(await post(`${doctorPath}/${rain}/complete`, doc), 200)
  setClock(date, '09:03:00')
  const called = expect(await call(slot), 200)
  assert.deepEqual(compact(called), [grain,'BOOKED',1,2,'CALLED'])
  expect(await see(doc, grain, 1), 409)
  expect(await miss(grain, input(1)), 409)
  expect(await miss(grain, { ...oldMiss, round: 2 }), 409)
  assert.deepEqual(expect(await miss(grain, oldMiss), 200), called)
  setClock(date, '09:04:00')
  const missed = expect(await miss(grain, input(2)), 200)
  assert.deepEqual(compact(missed), [grain,'BOOKED',1,2,'MISSED'])
  const before = history(slot)
  assert.deepEqual(expect(await requeue(grain, oldReturn), 200), missed)
  expect(await requeue(grain, input(1)), 409)
  expect(await requeue(grain, { ...oldReturn, round: 2 }), 409)
  expect(await call(slot), 409)
  assert.equal(history(slot), before)
  assert.deepEqual(await arrivals(slot), { current: null, waiting: [], missed: [missed] })
  assert.equal(mysql(`SELECT sort_seq FROM visit_queue WHERE appointment_id=${grain}`), '3')
  setClock(date, '09:05:00')
  const next = expect(await requeue(grain, input(2)), 200)
  assert.deepEqual(compact(next), [grain,'BOOKED',1,3,'WAITING'])
  assert.deepEqual(expect(await requeue(grain, oldReturn), 200), next)
  assert.equal(mysql(`SELECT sort_seq FROM visit_queue WHERE appointment_id=${grain}`), '4')
  assert.equal(snapshot(slot).remaining, 0)
  console.log('G2', { slotId: slot.id, oldMiss, oldReturn, history: history(slot) })
}

async function competingActions() {
  const { slot, grain } = await pair()
  const [missed, started] = await race(slot, [() => miss(grain), () => see(doc, grain)])
  const won = missed.http === 200
  const row = expect(won ? missed : started, 200)
  expect(won ? started : missed, 409)
  const status = won ? 'BOOKED' : 'SEEN'
  const progress = won ? 'MISSED' : 'IN_SERVICE'
  assert.deepEqual(compact(row), [grain, status, 1, 1, progress])
  assert.deepEqual(await detail(a, grain), row)
  const sql = mysql(`SELECT a.status,q.status,q.started_at IS NOT NULL FROM appointment a
    JOIN visit_queue q ON q.appointment_id=a.id WHERE a.id=${grain}`)
  assert.equal(sql, [status, progress, Number(!won)].join('\t'))
  assert.equal(mysql(`SELECT COUNT(*) FROM call_request WHERE slot_id=${slot.id} AND action='MISS'`), String(Number(won)))
  assert.equal(snapshot(slot).remaining, 0)
  console.log('G3', { slotId: slot.id, grain, miss: missed.http, see: started.http, sql, remaining: 0 })
}

async function resume() {
  assert.ok(['--after-requeue', '--after-call'].includes(phase))
  assert.match(target || '', /^[1-9]\d*$/)
  const slot = { id: Number(target), capacity: 2 }
  assert.ok(Number.isSafeInteger(slot.id))
  const rows = mysql(`SELECT a.id,p.display_name FROM appointment a JOIN patient_profile p ON a.patient_id=p.id
    WHERE a.slot_id=${slot.id} ORDER BY a.id`).split('\n').map(row => row.split('\t'))
  assert.equal(rows.length, 2)
  const [[rain, name], [grain, other]] = rows
  assert.match(name, /^G7-[a-f0-9]{8}-小雨$/)
  assert.equal(other, name.replace('小雨', '小禾'))
  const data = { slot, grain: Number(grain), rain: Number(rain) }
  assert.equal((await detail(a, data.grain)).patientName, other)
  assert.equal((await detail(b, data.rain)).patientName, name)
  if (phase === '--after-requeue') {
    await audit('G4 第一次重启后', data)
    assert.equal(expect(await call(slot), 200).id, data.rain)
    await audit('G4 第二次重启前', data, true)
    console.log('再次重启同库后执行 node backend/scripts/verify-ch07.mjs --after-call', slot.id)
  } else {
    await audit('G4 第二次重启后', data, true)
    const before = history(slot)
    expect(await call(slot), 409)
    assert.equal(history(slot), before)
    await audit('G4 新键叫号 409 后', data, true)
  }
}

if (phase) await resume()
else {
  await twoRounds()
  await competingActions()
  const data = await pair()
  await firstRound(data, false)
  console.log({ fixture, db })
  console.log('重启同库后执行 node backend/scripts/verify-ch07.mjs --after-requeue', data.slot.id)
}
