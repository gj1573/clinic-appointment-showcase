import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  requireSandbox, mysql, get, post, expect, snapshot, setClock, locked, waitForLocks, bookConfirmed,
  nextDate, followingDay, staff, patient, fixture, db, patientPath, doctorPath, cancel, see, queue, report, doctorView
} from './acceptance.mjs'

requireSandbox('04')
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
  return expect(await bookConfirmed(a, bookPayload(slot, patientId)), 200)
}

const checkIn = id => post(`${patientPath}/${id}/check-in`, a)
const callNext = (slot, doctor = doctorA) =>
  post(`/api/doctor/slots/${slot.id}/call-next`, doctor.token, { requestId: randomUUID() })
const arrivals = async slot => expect(await get(`/api/doctor/slots/${slot.id}/queue`, doctorA.token), 200)
async function callFirst(slot, row, doctor = doctorA) {
  const called = expect(await callNext(slot, doctor), 200)
  assert.deepEqual(called, { ...row, queue: { ...row.queue, status: 'CALLED', aheadCount: null } })
  return { ...called, status: 'SEEN', queue: { ...called.queue, status: 'IN_SERVICE' } }
}

function patientCancellation(row, time = '08:00:00') {
  return { ...row, status: 'CANCELLED', cancelledBy: 'PATIENT', cancelReason: null,
    cancelledAt: row.date + 'T' + time + '+08:00' }
}

function terminal(response, row, time) {
  assert.deepEqual(expect(response, 200), patientCancellation(row, time))
}

const d1Date = nextDate()
setClock(d1Date, '08:00:00')
const d1 = await publish(d1Date)
const original = bookPayload(d1)
const booked = expect(await bookConfirmed(a, original), 200)
const d1Before = snapshot(d1)
assert.equal(d1Before.remaining, 0)
const sequential = [await cancel(a, booked.id), await cancel(a, booked.id)]
// 重复取消后对照数据库余号，确保只有一次回补。
const retries = await Promise.all(Array.from({ length: 8 }, () => cancel(a, booked.id)))
const replay = await post(patientPath, a, original)
for (const response of [...sequential, ...retries, replay]) terminal(response, booked)
const refilled = report('D1 连续取消、并发重试、原请求键', d1, d1Before,
  [...sequential, ...retries, replay], [booked.id])
assert.equal(refilled.remaining, 1)
const rebooking = await bookConfirmed(a, bookPayload(d1))
const rebooked = expect(rebooking, 200)
assert.notEqual(rebooked.id, booked.id)
assert.equal(rebooked.status, 'BOOKED')
const patientList = expect(await get(patientPath, a), 200)
assert.deepEqual(patientList.find(row => row.id === booked.id), patientCancellation(booked))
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
  const newBooking = bookConfirmed(a, bookPayload(d1Race))
  cancellations.push(...Array.from({ length: 4 }, () => cancel(a, d1Old.id)))
  await waitForLocks('clinic_slot', d1Race.id, 5)
  await release()
  const outcomes = await Promise.all(cancellations)
  for (const response of outcomes) terminal(response, d1Old)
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
terminal(cancelled, pm)
setClock(d2Date, '09:00:00')
assert.deepEqual(await arrivals(d2am), { current: null, waiting: [], missed: [] })
const arrived = expect(await checkIn(own.id), 200)
assert.equal(arrived.queue.status, 'WAITING')
assert.deepEqual((await arrivals(d2am)).waiting, [doctorView(arrived)])
const inService = await callFirst(d2am, arrived)
const seen = await see(doctorA.token, own.id)
assert.deepEqual(expect(seen, 200), inService)
assert.deepEqual((await arrivals(d2am)).current, inService)
const ownQueue = await queue(doctorA.token, d2Date)
assert.deepEqual(expect(ownQueue, 200), [inService, { ...waiting, canCheckIn: true }])
assert.deepEqual(expect(await queue(doctorB.token, d2Date), 200), [{ ...differentDoctor, canCheckIn: true }])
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
expect(await checkIn(early.id), 409)
expect(await callNext(beforeStart), 409)
const earlyCancel = await cancel(a, early.id)
terminal(earlyCancel, early, '08:59:59')
setClock(boundaryDate, '09:00:00')
const cancelReplay = await cancel(a, early.id)
terminal(cancelReplay, early, '08:59:59')
const seeCancelled = await see(doctorA.token, early.id)
expect(seeCancelled, 409)
assert.equal(report('D3 08:59:59 取消，跨窗重试', beforeStart, { remaining: 0 },
  [tooEarly, earlyCancel, cancelReplay, seeCancelled], [early.id]).remaining, 1)
await callFirst(nextDay, expect(await checkIn(late.id), 200), doctorB)
setClock(followingDay(boundaryDate), '09:00:00')
const tooLateToSee = await see(doctorB.token, late.id)
expect(tooLateToSee, 409)
const d3Next = report('D3 隔日首次接诊', nextDay, { remaining: 0 }, [tooLateToSee], [late.id])
assert.deepEqual([d3Next.booked, d3Next.remaining], [1, 0])

const atNineDate = nextDate()
setClock(atNineDate, '08:59:59')
// 使用单独的预约检查开诊瞬间，覆盖取消截止和接诊起点。
const atNine = await publish(atNineDate)
const nine = await book(atNine)
const nineBefore = snapshot(atNine)
setClock(atNineDate, '09:00:00')
const tooLateToCancel = await cancel(a, nine.id)
expect(tooLateToCancel, 409)
expect(await see(doctorA.token, nine.id), 409)
const nineSeen = await callFirst(atNine, expect(await checkIn(nine.id), 200))
const atNineSeen = await see(doctorA.token, nine.id)
assert.deepEqual(expect(atNineSeen, 200), nineSeen)
const cancelSeen = await cancel(a, nine.id)
expect(cancelSeen, 409)
assert.equal(report('D3 09:00:00 接诊', atNine, nineBefore,
  [tooLateToCancel, atNineSeen, cancelSeen], [nine.id]).remaining, 0)
setClock(followingDay(atNineDate), '09:00:00')
const repeatSeen = await see(doctorA.token, nine.id)
assert.deepEqual(expect(repeatSeen, 200), { ...nineSeen, ended: true })
assert.equal(report('D3 隔日重复接诊', atNine, nineBefore, [repeatSeen], [nine.id]).seen, 1)

for (const winner of ['CANCELLED', 'SEEN']) {
  const date = nextDate()
  setClock(date, '08:59:59')
  const slot = await publish(date)
  const appointment = await book(slot)
  const before = snapshot(slot)
  const cancelWins = winner === 'CANCELLED'
  await locked(cancelWins ? 'appointment' : 'clinic_slot', cancelWins ? appointment.id : slot.id, async release => {
    // 取消先持排班锁时阻塞其预约更新。反向场景先让签到排在排班锁前，再提交取消。
    const first = cancelWins ? cancel(a, appointment.id) : checkIn(appointment.id)
    if (cancelWins) await waitForLocks('appointment', appointment.id, 1)
    else await waitForLocks('clinic_slot', slot.id, 1)
    if (cancelWins) setClock(date, '09:00:00')
    const second = cancelWins ? checkIn(appointment.id) : cancel(a, appointment.id)
    await waitForLocks('clinic_slot', slot.id, cancelWins ? 1 : 2)
    setClock(date, '09:00:00')
    await release()
    const outcomes = await Promise.all([first, second])
    expect(outcomes[1], 409)
    const result = expect(outcomes[0], 200)
    let expected
    if (cancelWins) {
      assert.equal(mysql(`SELECT COUNT(*) FROM visit_queue WHERE appointment_id=${appointment.id}`), '0')
      expected = patientCancellation(appointment, '08:59:59')
      assert.deepEqual(result, expected)
    } else {
      assert.equal(result.queue.status, 'WAITING')
      expected = await callFirst(slot, result)
      const started = await see(doctorA.token, appointment.id)
      assert.deepEqual(expect(started, 200), expected)
      outcomes.push(started)
    }
    const repeat = cancelWins ? await cancel(a, appointment.id) : await see(doctorA.token, appointment.id)
    assert.deepEqual(expect(repeat, 200), expected)
    assert.deepEqual(expect(await get(patientPath, a), 200).find(row => row.id === appointment.id), expected)
    const final = report(`D3 跨开始边界竞争，${cancelWins ? '取消' : '签到'} 获胜`, slot, before, [...outcomes, repeat], [appointment.id])
    assert.deepEqual([final.rows, final.remaining, final.seen, final.cancelled],
      cancelWins ? [1, 1, 0, 1] : [1, 0, 1, 0])
  })
}

// 独立事务只锁预约行并先修改状态，使业务事务的条件 UPDATE 命中 0 行。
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
