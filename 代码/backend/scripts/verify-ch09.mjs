import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  requireSandbox, mysql, get, post, expect, snapshot, setClock, locked, waitForLocks, nextDate,
  followingDay, staff, patient, fixture, db, patientPath, cancel, queue, bookConfirmed
} from './acceptance.mjs'

// 只对独占的停诊测试库运行。I4、I5 临时创建触发器，需要 TRIGGER 权限。
requireSandbox('09')
assert.ok(process.env.CLINIC_TEST_API)
const [phase, arg] = process.argv.slice(2)
const [admin, doctor, a, b] = await Promise.all([
  staff('admin'), staff('doctor-a'), patient('demo-a'), patient('demo-b')
])
const root = '/api/admin/slots'
const reason = '医生临时外出会诊'
const preview = async s => expect(await get(root + '/' + s.id + '/suspension', admin.token), 200)
const stop = (s, text = reason, token = admin.token) => post(root + '/' + s.id + '/suspend', token, { reason: text })
const retry = s => post(root + '/' + s.id + '/suspension/retry', admin.token)
const inbox = '/api/user/notifications'
const slots = async (s, date = s.date) =>
  expect(await get('/api/user/slots?departmentId=' + s.departmentId + '&date=' + date, a), 200)
const detail = async id => expect(await get(patientPath + '/' + id, a), 200)
const book = body => post(patientPath, a, body)
const publish = (input, token = admin.token) => post(root, token, input)
const people = []
async function payload(slot, i) {
  if (!people[i]) {
    const displayName = 'I9-' + fixture + '-' + i
    people[i] = expect(await post('/api/user/patients', a, { displayName }), 200).id
    assert.equal(mysql('SELECT display_name FROM patient_profile WHERE id=' + people[i]), displayName)
  }
  return { patientId: people[i], slotId: slot.id, requestId: randomUUID() }
}

async function prepare(n, capacity = n, time = '08:55:00') {
  const date = nextDate()
  setClock(date, time)
  const input = { date, capacity, period: 'AM', doctorId: doctor.staffId }
  const s = expect(await publish(input), 200)
  assert.equal(s.status, 'OPEN')
  assert.equal(snapshot(s).remaining, capacity)
  const orders = []
  for (let i = 0; i < n; i++) {
    const data = await payload(s, i)
    orders.push({ data, row: expect(await bookConfirmed(a, data), 200) })
  }
  const pre = await preview(s)
  assert.deepEqual([pre.canSuspend, pre.affected, pre.cancelled], [true, n, 0])
  return { s, orders, input }
}

function counts(row) {
  assert.equal(row.cancelled, row.sent + row.pending + row.failed)
  return [row.sent, row.pending, row.failed]
}

async function delivered(s, n, failed = 0) {
  for (let i = 0; i < 100; i++) {
    const summary = await preview(s)
    if (summary.sent === n && summary.failed === failed && summary.pending === 0) {
      assert.deepEqual(counts(summary), [n, 0, failed])
      const totals = mysql(`SELECT COUNT(*),COUNT(DISTINCT e.appointment_id),COUNT(m.event_id),
        COUNT(DISTINCT m.event_id),SUM(e.recipient_id=a.owner_user_id AND a.cancelled_by='ADMIN'
        AND a.cancel_reason=s.suspend_reason AND a.cancelled_at=s.suspended_at)
        FROM notification_event e JOIN appointment a ON a.id=e.appointment_id
        JOIN clinic_slot s ON s.id=e.slot_id LEFT JOIN notification m ON m.event_id=e.id
        WHERE e.slot_id=${s.id} AND e.event='SLOT_SUSPENDED'`)
      assert.deepEqual(totals.split('\t').map(Number), [n + failed, n + failed, n, n, n + failed])
      console.log('投递核对', s.id, counts(summary), totals, summary.failureReason)
      return summary
    }
    await delay(150)
  }
  assert.fail(JSON.stringify(await preview(s)))
}

async function verify(s, result, n) {
  assert.deepEqual([result.status, result.affected, result.cancelled, result.reason, result.suspendedBy],
    ['SUSPENDED', n, n, reason, admin.staffId])
  assert.deepEqual(counts(result), [0, n, 0])
  const state = snapshot(s)
  assert.deepEqual([state.remaining, state.booked, state.seen], [s.capacity, 0, 0])
  assert.equal(mysql("SELECT COUNT(*) FROM notification_event WHERE event='SLOT_SUSPENDED' AND slot_id=" + s.id), String(n))
  assert.deepEqual(await slots(s), [])
  assert.deepEqual(expect(await queue(doctor.token, s.date), 200), [])
  assert.equal(expect(await get(root + '?date=' + s.date, admin.token), 200)[0].status, 'SUSPENDED')
  console.log('提交', s.id, state, result)
}

// 控制连接持排班锁，按顺序观察两个独立事务实际进入等待队列，再释放。
async function race(s, first, second) {
  let responses
  await locked('clinic_slot', s.id, async release => {
    const one = first()
    await waitForLocks('clinic_slot', s.id, 1)
    const two = second()
    await waitForLocks('clinic_slot', s.id, 2)
    await release()
    responses = await Promise.all([one, two])
  })
  console.log('竞争', s.id, responses.map(r => r.http))
  return responses
}

// I1–I3 按排班锁等待数控制先后。提前到默认提醒窗口外，避免定时任务被误计为业务请求。
const raceTime = '08:25:00'
async function bookingFirst(first) {
  const { s, orders } = await prepare(30, 31, raceTime)
  assert.equal((await slots(s))[0].remaining, 1)
  const extra = await payload(s, 30)
  const actions = [() => book(extra), () => stop(s)]
  const responses = await race(s, ...(first ? actions : actions.reverse()))
  const [booked, stopped] = first ? responses : responses.reverse()
  const n = first ? 31 : 30
  console.log(first ? 'I1' : 'I2', '预览 30')
  const last = expect(booked, first ? 200 : 409)
  const result = expect(stopped, 200)
  await verify(s, result, n)
  if (first) assert.equal((await detail(last.id)).cancelledBy, 'ADMIN')
  if (first) assert.equal(expect(await book(extra), 200).status, 'CANCELLED')
  expect(await book({ ...extra, requestId: randomUUID() }), 409)
  const replay = expect(await book(orders[0].data), 200)
  assert.equal(replay.id, orders[0].row.id)
  assert.deepEqual([replay.status, replay.cancelReason, replay.cancelledAt], ['CANCELLED', reason, result.suspendedAt])
  const again = expect(await stop(s, '不同原因'), 200)
  assert.deepEqual([again.reason, again.suspendedAt, again.cancelled], [reason, result.suspendedAt, n])
  assert.equal(snapshot(s).cancelled, n)
  await delivered(s, n)
}

async function cancelFirst(first) {
  const { s, orders } = await prepare(1, 1, raceTime)
  const id = orders[0].row.id
  const actions = [() => cancel(a, id), () => stop(s)]
  const responses = await race(s, ...(first ? actions : actions.reverse()))
  const [cancelled, stopped] = first ? responses : responses.reverse()
  await verify(s, expect(stopped, 200), first ? 0 : 1)
  const row = expect(cancelled, 200)
  assert.deepEqual(row, await detail(id))
  assert.deepEqual([row.cancelledBy, row.cancelReason], first ? ['PATIENT', null] : ['ADMIN', reason])
  console.log('I3', id, row.cancelledBy, row.cancelReason)
}

async function boundary() {
  const { s, input } = await prepare(0, 2)
  expect(await publish(input), 409)
  const [{ confirmationRequired, ...visible }] = await slots(s)
  assert.equal(typeof confirmationRequired, 'boolean')
  assert.deepEqual(visible, s)
  assert.deepEqual(await slots(s, followingDay(s.date)), [])
  expect(await publish({ ...input, capacity: 0 }), 400)
  expect(await publish(input, doctor.token), 403)
  for (let i = 0; i < 2; i++) expect(await bookConfirmed(a, await payload(s, i)), 200)
  assert.equal((await slots(s))[0].remaining, 0)
  for (const text of [' ', '　', '', 3, null, '字'.repeat(501)]) expect(await stop(s, text), 400)
  expect(await stop(s, reason, doctor.token), 403)
  expect(await stop(s, reason, a), 403)
  expect(await stop(s, reason, null), 401)
  const path = root + '/' + s.id
  for (const [token, status] of [[null, 401], [a, 403], [doctor.token, 403]]) {
    expect(await get(path + '/suspension', token), status)
    expect(await post(path + '/suspension/retry', token), status)
  }
  for (const [id, status] of [['-1', 400], ['bad', 400], ['9223372036854775807', 404]]) {
    expect(await get(root + '/' + id + '/suspension', admin.token), status)
    expect(await stop({ id }), status)
    expect(await retry({ id }), status)
  }
  for (const body of [undefined, {}, { reason, suspendedBy: doctor.staffId }]) {
    expect(await post(path + '/suspend', admin.token, body), 400)
  }
  expect(await get(inbox, doctor.token), 403)
  expect(await get(inbox, admin.token), 403)
  expect(await get(inbox, null), 401)
  expect(await retry(s), 409)
  assert.deepEqual(counts(await preview(s)), [0, 0, 0])
  setClock(s.date, '08:59:59')
  await locked('clinic_slot', s.id, async release => {
    const request = stop(s)
    await waitForLocks('clinic_slot', s.id, 1)
    setClock(s.date, '09:00:00')
    await release()
    expect(await request, 409)
  })
  expect(await stop(s), 409)
  expect(await publish({ ...input, doctorId: (await staff('doctor-b')).staffId }), 409)
  assert.deepEqual(await slots(s), [])
  assert.equal((await preview(s)).canSuspend, false)
  assert.equal(snapshot(s).booked, 2)
  console.log('B1 B2 I3 边界与权限', s.id, snapshot(s))
}

async function fault(table, clause, work) {
  const trigger = 'test_i9_' + fixture
  mysql('CREATE TRIGGER ' + trigger + ' BEFORE INSERT ON ' + table + ' FOR EACH ROW ' + clause)
  try { await work() } finally { mysql('DROP TRIGGER ' + trigger) }
}

async function failedDelivery() {
  const { s, orders } = await prepare(3)
  const id = orders[1].row.id
  // 只对第二笔触发外键错误，另外两笔必须独立提交。
  await fault('notification', `SET NEW.event_id=IF((SELECT appointment_id FROM notification_event
    WHERE id=NEW.event_id AND event='SLOT_SUSPENDED')=${id},-1,NEW.event_id)`, async () => {
    await verify(s, expect(await stop(s), 200), 3)
    assert.ok((await delivered(s, 2, 1)).failureReason)
    assert.equal(mysql(`SELECT attempts, next_retry_at IS NOT NULL FROM notification_event
      WHERE appointment_id=${id} AND event='SLOT_SUSPENDED' AND status='FAILED'`), '1\t1')
    assert.equal((await detail(id)).cancelReason, reason)
  })
  for (const n of [1, 0]) assert.equal(expect(await retry(s), 200), n)
  await delivered(s, 3)
  const attempts = mysql("SELECT attempts FROM notification_event WHERE event='SLOT_SUSPENDED' AND slot_id=" + s.id + ' ORDER BY appointment_id')
  assert.equal(attempts, '1\n2\n1')
  const ids = orders.map(o => o.row.id)
  const letters = expect(await get(inbox, a), 200).filter(l => l.event === 'SLOT_SUSPENDED' && ids.includes(l.appointmentId))
  assert.equal(letters.length, 3)
  assert.ok(letters.every(l => l.content.includes(reason) && l.event === 'SLOT_SUSPENDED' && l.sentAt))
  assert.ok(!expect(await get(inbox, b), 200).some(l => ids.includes(l.appointmentId)))
  expect(await get(patientPath + '/' + id, b), 404)
  console.log('I4 失败项', id, '重试 1、0，尝试次数', attempts, 'A 收信', letters.length, 'B 0')
}

async function rollback() {
  const { s, orders } = await prepare(2, 3)
  const before = snapshot(s)
  const pre = await preview(s)
  await fault('notification_event', "SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='I5 rollback'", async () => {
    expect(await stop(s), 500)
    assert.deepEqual(snapshot(s), before)
    assert.deepEqual(await preview(s), pre)
    assert.equal(mysql("SELECT COUNT(*) FROM notification_event WHERE event='SLOT_SUSPENDED' AND slot_id=" + s.id), '0')
    for (const order of orders) assert.deepEqual(await detail(order.row.id), order.row)
    console.log('I5 回滚', s.id, before, pre)
  })
  const result = expect(await stop(s), 200)
  await verify(s, result, 2)
  for (const order of orders) assert.equal((await detail(order.row.id)).cancelReason, result.reason)
  await delivered(s, 2)
}

console.log({ db, fixture, mysql: mysql('SELECT VERSION()') })
if (phase === '--before-restart') {
  const { s } = await prepare(3)
  await verify(s, expect(await stop(s), 200), 3)
  assert.deepEqual(counts(await preview(s)), [0, 3, 0])
  console.log('I4 停止后端，去掉 CLINIC_NOTIFY_INITIAL_MS，重启后执行 verify-ch09.mjs --after-restart', s.id)
} else if (phase === '--after-restart') {
  assert.match(arg, /^[1-9]\d*$/)
  const s = { id: Number(arg), capacity: 3 }
  await delivered(s, 3)
  assert.equal(expect(await retry(s), 200), 0)
  assert.equal(snapshot(s).remaining, 3)
  assert.equal(mysql("SELECT SUM(attempts) FROM notification_event WHERE event='SLOT_SUSPENDED' AND slot_id=" + s.id), '3')
  console.log('I4 重启补发通过')
} else {
  assert.equal(phase, undefined)
  await bookingFirst(true)
  await bookingFirst(false)
  await cancelFirst(true)
  await cancelFirst(false)
  await boundary()
  await failedDelivery()
  await rollback()
  console.log('I1–I5 主流程通过，另用 --before-restart 和 --after-restart 验证 I4 停机补发')
}
