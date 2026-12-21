import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  requireSandbox, mysql, get, post, expect, snapshot, setClock, locked, waitForLocks,
  nextDate, staff, patient, fixture, db, patientPath, cancel, queue
} from './acceptance.mjs'

requireSandbox('10')
assert.ok(process.env.CLINIC_TEST_API)
const [phase, arg] = process.argv.slice(2)
const batch = Number(process.env.CLINIC_EXPIRY_BATCH_SIZE || 50)
assert.ok(Number.isSafeInteger(batch) && batch > 0 && batch <= 100)
const slots = '/api/admin/slots'
const scans = () => Number(mysql(`SELECT COALESCE(SUM(count_star),0)
  FROM performance_schema.events_statements_summary_by_digest WHERE schema_name=DATABASE()
  AND digest_text LIKE 'SELECT %slot_id%expires_at%FROM %appointment%expires_at%ORDER BY%LIMIT%'
  AND digest_text NOT LIKE '% OR %'`))
async function rerun() {
  const start = scans()
  for (let i = 0; i < 150; i++) {
    await delay(150)
    const count = scans() - start
    if (count >= 2) {
      console.log('首批查询新增次数', count)
      return
    }
  }
  assert.fail('未观察到两轮扫描，请检查任务及 performance_schema 语句摘要')
}

let a, b, admin, doctor
const confirm = (id, token = a, body) => post(`${patientPath}/${id}/confirm`, token, body)
const detail = async id => expect(await get(patientPath + '/' + id, a), 200)
const submit = data => post(patientPath, a, data)
const lookup = async s => expect(await get('/api/user/slots?departmentId=' + s.departmentId + '&date=' + s.date, a), 200)
const names = []
async function payload(s, i) {
  if (!names[i]) {
    const displayName = 'J10-' + fixture + '-' + i
    names[i] = expect(await post('/api/user/patients', a, { displayName }), 200).id
    assert.equal(mysql('SELECT display_name FROM patient_profile WHERE id=' + names[i]), displayName)
  }
  return { slotId: s.id, patientId: names[i], requestId: randomUUID() }
}
async function create(capacity = 1, time = '08:30:00', enabled = true, today) {
  const date = nextDate()
  setClock(today || date, time)
  const slot = expect(await post(slots, admin.token, { date, period: 'AM', doctorId: doctor.staffId, capacity }), 200)
  assert.equal(snapshot(slot).remaining, capacity)
  assert.equal((await lookup(slot)).find(r => r.id === slot.id).confirmationRequired, enabled)
  return slot
}
async function hold(s, index = 0, time = '08:30:00', end = '08:45:00') {
  const data = await payload(s, index)
  const row = expect(await submit(data), 200)
  const stamp = value => s.date + 'T' + value + '+08:00'
  assert.deepEqual([row.status, row.expiresAt, row.serverNow], ['PENDING', stamp(end), stamp(time)])
  assert.deepEqual(await detail(row.id), row)
  return { id: row.id, data, end: row.expiresAt }
}
async function audit(s, order, status, remaining) {
  const row = expect(await submit(order.data), 200)
  assert.deepEqual([row.id, row.status, row.expiresAt], [order.id, status, order.end])
  assert.deepEqual(await detail(row.id), row)
  assert.equal(snapshot(s).remaining, remaining)
  assert.equal(mysql(`SELECT status,active_patient_id IS NOT NULL FROM appointment WHERE id=${row.id}`),
    status + '\t' + Number(['PENDING','BOOKED','SEEN'].includes(status)))
  console.log('原键 200', s.id, row.id, row.expiresAt, status, '余号', remaining)
}
async function first() {
  const s = await create()
  const order = await hold(s)
  await audit(s, order, 'PENDING', 0)
  const retries = await Promise.all(Array.from({ length: 10 }, () => submit(order.data)))
  for (const r of retries) assert.equal(expect(r, 200).id, order.id)
  expect(await submit(await payload(s, 0)), 409)
  assert.equal(snapshot(s).rows, 1)
  assert.deepEqual(expect(await queue(doctor.token, s.date), 200), [])
  setClock(s.date, '08:44:59')
  for (let i = 0; i < 2; i++) assert.equal(expect(await confirm(order.id), 200).status, 'BOOKED')
  setClock(s.date, '09:01:00')
  await rerun()
  await audit(s, order, 'BOOKED', 0)
  assert.deepEqual(expect(await queue(doctor.token, s.date), 200).map(r => r.id), [order.id])
  console.log('J1 通过')
}

async function boundary(short) {
  const time = short ? '08:55:00' : '08:30:00'
  const end = short ? '09:00:00' : '08:45:00'
  const s = await create(1, time)
  const order = await hold(s, 0, time, end)
  await locked('clinic_slot', s.id, async release => {
    const one = confirm(order.id)
    await waitForLocks('clinic_slot', s.id, 1)
    const two = cancel(a, order.id)
    await waitForLocks('clinic_slot', s.id, 2)
    setClock(s.date, end)
    await waitForLocks('clinic_slot', s.id, 3)
    await audit(s, order, 'PENDING', 0)
    await release()
    expect(await one, 409)
    expect(await two, 409)
  })
  await rerun()
  await audit(s, order, 'EXPIRED', 1)
  expect(await confirm(order.id), 409)
  console.log('J2 通过', end)
}

async function race(wins) {
  const s = await create()
  const order = await hold(s)
  const table = wins ? 'appointment' : 'clinic_slot'
  const key = wins ? order.id : s.id
  setClock(s.date, '08:44:59')
  await locked(table, key, async release => {
    const request = confirm(order.id)
    // 锁预约时，确认已持有父行并进入条件更新。锁排班时，确认尚未读锁内时间。
    await waitForLocks(table, key, 1)
    setClock(s.date, '08:45:01')
    await waitForLocks('clinic_slot', s.id, wins ? 1 : 2)
    await release()
    expect(await request, wins ? 200 : 409)
  })
  await rerun()
  await audit(s, order, wins ? 'BOOKED' : 'EXPIRED', wins ? 0 : 1)
  console.log('J3 通过，确认拿排班锁', wins ? '08:44:59' : '08:45:01', '扫描拿锁 08:45:01')
}
async function cancelAndStop() {
  const s = await create()
  const old = await hold(s)
  for (let i = 0; i < 2; i++) {
    assert.equal(expect(await cancel(a, old.id), 200).cancelledBy, 'PATIENT')
    await audit(s, old, 'CANCELLED', 1)
  }
  expect(await confirm(old.id), 409)
  const fresh = await hold(s)
  assert.notEqual(fresh.id, old.id)
  await audit(s, fresh, 'PENDING', 0)
  expect(await cancel(a, fresh.id), 200)

  const mix = await create(3)
  const expired = await hold(mix, 0)
  setClock(mix.date, '08:40:00')
  const live = await hold(mix, 1, '08:40:00', '08:55:00')
  const booked = await hold(mix, 2, '08:40:00', '08:55:00')
  expect(await confirm(booked.id), 200)
  const path = slots + '/' + mix.id
  const preview = async () => expect(await get(path + '/suspension', admin.token), 200)
  assert.equal((await preview()).affected, 3)
  await locked('clinic_slot', mix.id, async release => {
    const stop = post(path + '/suspend', admin.token, { reason: 'J4 停诊' })
    await waitForLocks('clinic_slot', mix.id, 1)
    setClock(mix.date, '08:45:00')
    await waitForLocks('clinic_slot', mix.id, 2)
    const pre = await preview()
    assert.deepEqual([pre.affected, pre.unconfirmed, snapshot(mix).pending], [2, 1, 2])
    await release()
    const result = expect(await stop, 200)
    assert.deepEqual([result.affected, result.cancelled, result.pending], [2, 2, 2])
  })
  await rerun()
  await audit(mix, expired, 'EXPIRED', 3)
  for (const order of [live, booked]) {
    await audit(mix, order, 'CANCELLED', 3)
    assert.equal((await detail(order.id)).cancelledBy, 'ADMIN')
  }
  for (let i = 0; i < 50 && (await preview()).sent !== 2; i++) await delay(200)
  assert.equal(mysql(`SELECT GROUP_CONCAT(e.appointment_id ORDER BY e.appointment_id)
    FROM notification_event e JOIN notification n ON e.id=n.event_id WHERE e.event='SLOT_SUSPENDED' AND e.slot_id=${mix.id}`), live.id + ',' + booked.id)
  console.log('J4 通过', await preview())
}

async function failure() {
  const s = await create(batch + 1)
  const first = await hold(s)
  for (let i = 1; i <= batch; i++) await hold(s, i)
  const trigger = 'j10_' + fixture
  // 仅在验收库让第一笔违反外键，检查其余同截止时间的记录仍能翻页。
  mysql(`CREATE TRIGGER ${trigger} BEFORE UPDATE ON appointment FOR EACH ROW
    SET NEW.patient_id=IF(OLD.id=${first.id} AND NEW.status='EXPIRED', 0, OLD.patient_id)`)
  try {
    setClock(s.date, '08:45:00')
    await rerun()
    assert.equal(snapshot(s).expired, batch)
    await audit(s, first, 'PENDING', batch)
  } finally {
    mysql('DROP TRIGGER ' + trigger)
  }
  await rerun()
  await audit(s, first, 'EXPIRED', batch + 1)
  console.log('单条失败后续批次继续，移除故障后补齐', s.id)
}

async function beforeRestart() {
  const s = await create(batch * 2 + 2)
  for (let i = 0; i <= batch * 2; i++) await hold(s, i)
  setClock(s.date, '08:40:00')
  await hold(s, batch * 2 + 1, '08:40:00', '08:55:00')
  assert.equal(snapshot(s).pending, s.capacity)
  console.log('J5 停机前', s.id, snapshot(s), '停机后运行 --hold-restart', s.id)
}

function resumeSlot() {
  assert.match(arg || '', /^[1-9]\d*$/)
  const id = Number(arg)
  assert.ok(Number.isSafeInteger(id))
  const rows = mysql(`SELECT a.id,a.patient_id,a.request_id,p.display_name,s.service_date,
    DATE_FORMAT(expires_at,'%Y-%m-%dT%H:%i:%s+08:00')
    FROM appointment a JOIN patient_profile p ON p.id=a.patient_id JOIN clinic_slot s ON s.id=a.slot_id
    WHERE a.slot_id=${id} ORDER BY a.id`).split('\n').map(line => line.split('\t'))
  assert.match(rows[0][3] || '', /^J10-[a-f0-9]{8}-0$/)
  const orders = rows.map(([order, patientId, requestId, name, date, end], i) => {
    assert.equal(name, rows[0][3].slice(0, -1) + i)
    return { id: Number(order), data: { slotId: id, patientId: Number(patientId), requestId }, end }
  })
  return { s: { id, date: rows[0][4], capacity: orders.length }, orders }
}

async function restart() {
  const { s, orders } = resumeSlot()
  assert.equal(orders.length, batch * 2 + 2)
  if (phase === '--hold-restart') {
    assert.equal(snapshot(s).pending, orders.length)
    await locked('clinic_slot', s.id, async release => {
      setClock(s.date, '08:45:00')
      console.log('已锁排班，请启动两实例')
      await waitForLocks('clinic_slot', s.id, 2, 300)
      await release()
    })
    return
  }
  await rerun()
  const last = orders.pop()
  for (const order of orders) await audit(s, order, 'EXPIRED', orders.length)
  await audit(s, last, 'PENDING', orders.length)
  console.log('J5 通过', batch, s.id, snapshot(s))
}

async function history() {
  const rows = expect(await get(patientPath, a), 200).filter(r => r.patientName.startsWith('F5-历史'))
  assert.deepEqual(rows.map(r => [r.status, r.expiresAt, r.queue]).sort(), [
    ['BOOKED', null, null], ['CANCELLED', null, null], ['SEEN', null, null]
  ])
  console.log('J6 旧单', rows.map(r => [r.id, r.status]))
}

async function permissions() {
  await history()
  const s = await create(3)
  const order = await hold(s)
  await hold(s, 1)
  await hold(s, 2)
  const before = snapshot(s)
  assert.deepEqual(expect(await queue(doctor.token, s.date), 200), [])
  expect(await post(patientPath + '/' + order.id + '/check-in', a), 409)
  for (const [token, status] of [[undefined, 401], [doctor.token, 403], [admin.token, 403], [b, 404]]) {
    expect(await post(patientPath + '/' + order.id + '/confirm', token), status)
  }
  for (const id of [0, -1, 'bad']) expect(await confirm(id), 400)
  expect(await confirm(order.id, a, { owner: 1 }), 400)
  expect(await confirm(99999999), 404)
  assert.deepEqual(snapshot(s), before)
  await audit(s, order, 'PENDING', 0)
  console.log('J6 关闭开关并重启后执行 --off', s.id)
}

async function off() {
  const { s, orders } = resumeSlot()
  assert.equal(orders.length, 3)
  const direct = await create(1, '08:30:00', false, s.date)
  const data = await payload(direct, 0)
  const row = expect(await submit(data), 200)
  assert.deepEqual([row.status, row.expiresAt], ['BOOKED', null])
  setClock(s.date, '08:44:59')
  expect(await confirm(orders[0].id), 200)
  expect(await cancel(a, orders[1].id), 200)
  setClock(s.date, '08:45:00')
  expect(await confirm(orders[2].id), 409)
  await rerun()
  for (const [i, status] of ['BOOKED','CANCELLED','EXPIRED'].entries()) await audit(s, orders[i], status, 2)
  setClock(direct.date, '12:01:00')
  await rerun()
  await audit(direct, { id: row.id, data, end: null }, 'BOOKED', 0)
  await history()
  assert.equal(mysql("SELECT COUNT(*) FROM appointment WHERE status='EXPIRED' AND attendance IS NOT NULL"), '0')
  console.log('J6 通过')
}

console.log({ db, fixture, batch, phase })
if (phase === '--hold-restart') await restart()
else {
  ;[a, b, admin, doctor] = await Promise.all([patient('demo-a'), patient('demo-b'), staff('admin'), staff('doctor-a')])
  if (phase === '--after-restart') await restart()
  else if (phase === '--before-off') await permissions()
  else if (phase === '--off') await off()
  else {
    assert.equal(phase, undefined)
    await first()
    await boundary(true)
    await boundary(false)
    await race(true)
    await race(false)
    await cancelAndStop()
    await failure()
    await beforeRestart()
  }
}
