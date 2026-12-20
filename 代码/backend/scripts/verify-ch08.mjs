import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import {
  requireSandbox, mysql, get, post, expect, snapshot, setClock, locked, waitForLocks, nextDate,
  followingDay, staff, patient, fixture, db, patientPath, doctorPath, cancel, see, queue, bookConfirmed
} from './acceptance.mjs'

requireSandbox('08')
assert.ok(process.env.CLINIC_TEST_API)
const [phase, tag] = process.argv.slice(2)
const [admin, doctor, other, a] = await Promise.all([
  staff('admin'), staff('doctor-a'), staff('doctor-b'), patient('demo-a')
])
const doc = doctor.token
const check = id => post(`${patientPath}/${id}/check-in`, a)
const detail = async id => expect(await get(`${patientPath}/${id}`, a), 200)
const call = (slot, requestId = randomUUID(), token = doc) =>
  post(`/api/doctor/slots/${slot.id}/call-next`, token, { requestId })
const action = () => ({ requestId: randomUUID(), round: 1 })
const miss = (id, body = action()) => post(`${doctorPath}/${id}/miss`, doc, body)
const requeue = (id, body = action()) => post(`${patientPath}/${id}/requeue`, a, body)
const complete = (id, token = doc) => post(`${doctorPath}/${id}/complete`, token)
const review = (id, body, token = doc) => post(`${doctorPath}/${id}/review`, token, body)
const history = slot => mysql(`SELECT * FROM visit_queue WHERE slot_id=${slot.id} ORDER BY id;
  SELECT * FROM call_request WHERE slot_id=${slot.id} ORDER BY id`)
const audit = slot => mysql(`SELECT a.id,a.status,q.status,a.attendance,a.reviewed_by,a.reviewed_at,a.review_note
  FROM appointment a LEFT JOIN visit_queue q ON q.appointment_id=a.id WHERE a.slot_id=${slot.id} ORDER BY a.id`)
const policy = () => mysql('SELECT first_start FROM attendance_policy')
async function closed(slot) {
  for (let tries = 0; tries < 100; tries++) {
    if (mysql(`SELECT closed_at IS NOT NULL FROM clinic_slot WHERE id=${slot.id}`) === '1') return
    await delay(150)
  }
  assert.fail('未观察到收诊，请设置 CLINIC_CLOSING_DELAY_MS=2000 并检查任务日志')
}

async function publish(date, capacity, who = doctor, period = 'AM') {
  const slot = expect(await post('/api/admin/slots', admin.token, {
    date, period, doctorId: who.staffId, capacity
  }), 200)
  assert.equal(snapshot(slot).remaining, capacity)
  if (phase !== '--seed-legacy') {
    assert.equal(slot.startsAt, date + (period === 'AM' ? 'T09:00:00' : 'T14:00:00') + '+08:00')
    assert.equal(slot.endsAt, date + (period === 'AM' ? 'T12:00:00' : 'T17:00:00') + '+08:00')
  }
  return slot
}

async function book(slot, names) {
  const ids = []
  for (const name of names) {
    const displayName = `H8-${fixture}-${name}`
    const patientId = expect(await post('/api/user/patients', a, { displayName }), 200).id
    assert.equal(mysql(`SELECT display_name FROM patient_profile WHERE id=${patientId}`), displayName)
    const requestId = randomUUID()
    const row = expect(await bookConfirmed(a, { slotId: slot.id, patientId, requestId }), 200)
    assert.equal(mysql(`SELECT request_id FROM appointment WHERE id=${row.id} AND slot_id=${slot.id}`), requestId)
    assert.equal(row.endsAt, slot.endsAt)
    ids.push(row.id)
  }
  return ids
}

// 旧版本在两天各留一笔无签到依据的有效预约，第二天上午中途升级。
async function legacy() {
  assert.equal(mysql("SHOW TABLES LIKE 'attendance_policy'"), '')
  assert.equal(mysql('SELECT COUNT(*) FROM clinic_slot'), '0')
  for (const date of ['2035-01-01', '2035-01-02']) {
    setClock(date, '08:55:00')
    await book(await publish(date, 1), ['旧预约'])
  }
  setClock('2035-01-02', '10:00:00')
  console.log('旧库夹具', db, fixture, '停机执行 08 后按原时钟启动')
}

async function classify() {
  const date = nextDate()
  setClock(date, '08:55:00')
  const slot = await publish(date, 5)
  const second = await publish(date, 3, other)
  const [absent, waiting, missed, called] = await book(slot, ['未签', '等待', '过号', '已叫'])
  const [done, active, cancelled] = await book(second, ['完成', '接诊', '取消'])
  expect(await cancel(a, cancelled), 200)
  setClock(date, '09:00:00')
  for (const id of [missed, called, waiting, done, active]) expect(await check(id), 200)
  const key = randomUUID()
  const oldMiss = action()
  assert.equal(expect(await call(slot, key), 200).id, missed)
  expect(await miss(missed, oldMiss), 200)
  assert.equal(expect(await call(slot), 200).id, called)
  for (const id of [done, active]) {
    assert.equal(expect(await call(second, randomUUID(), other.token), 200).id, id)
    expect(await see(other.token, id), 200)
    if (id === done) expect(await complete(id, other.token), 200)
  }
  expect(await review(waiting, { note: '不能提前核对' }), 409)
  const before = [snapshot(slot), snapshot(second), history(slot), history(second)]
  setClock(date, '12:00:00')
  await closed(slot)
  await closed(second)
  const rows = expect(await queue(doc, date), 200)
  assert.deepEqual(rows.map(r => [r.id, r.queue?.status, r.attendance]), [
    [absent, undefined, 'NO_SHOW'], [waiting, 'WAITING', 'REVIEW_REQUIRED'],
    [missed, 'MISSED', 'REVIEW_REQUIRED'], [called, 'CALLED', 'REVIEW_REQUIRED']
  ])
  for (const row of rows) {
    assert.ok(row.ended)
    assert.deepEqual(await detail(row.id), row)
  }
  const unaffected = await Promise.all([done, active, cancelled].map(detail))
  assert.deepEqual(unaffected.map(r => [r.status, r.queue?.status, r.attendance]), [
    ['SEEN', 'COMPLETED', null], ['SEEN', 'IN_SERVICE', null], ['CANCELLED', undefined, null]
  ])
  assert.deepEqual(expect(await check(waiting), 200), rows[1])
  assert.deepEqual(expect(await call(slot, key), 200), rows[2])
  assert.deepEqual(expect(await miss(missed, oldMiss), 200), rows[2])
  expect(await review(absent, { note: '不能核对未到诊' }), 409)
  assert.deepEqual([snapshot(slot), snapshot(second), history(slot), history(second)], before)
  console.log('H1 收诊', slot.id, second.id, slot.endsAt, audit(slot), audit(second))
  assert.equal(expect(await complete(active, other.token), 200).queue.status, 'COMPLETED')
  expect(await complete(active, other.token), 200)
  assert.deepEqual([snapshot(slot), snapshot(second)], before.slice(0, 2))
  console.log('H1 完成后', audit(second), before.slice(0, 2))
}

async function boundary() {
  const date = nextDate()
  setClock(date, '08:55:00')
  const slot = await publish(date, 4)
  const free = await publish(date, 1, other)
  const [missed, called, early, late] = await book(slot, ['重排', '接诊边界', '提前', '跨界'])
  const [head] = await book(free, ['队首'])
  setClock(date, '11:59:58')
  for (const id of [missed, called, head]) expect(await check(id), 200)
  expect(await call(slot), 200)
  expect(await miss(missed), 200)
  const oldReturn = action()
  expect(await requeue(missed, oldReturn), 200)
  assert.equal(expect(await call(slot), 200).id, called)
  expect(await miss(called), 200)
  assert.equal(expect(await call(slot), 200).id, missed)
  setClock(date, '11:59:59')
  assert.equal(expect(await check(early), 200).queue.checkedInAt, date + 'T11:59:59+08:00')
  const before = history(slot)
  await locked('clinic_slot', slot.id, async release => {
    const pending = check(late)
    await waitForLocks('clinic_slot', slot.id, 1)
    setClock(date, '12:00:00')
    await release()
    expect(await pending, 409)
  })
  for (const response of [await check(late), await call(free, randomUUID(), other.token),
    await miss(missed, { ...action(), round: 2 }), await requeue(called), await see(doc, missed, 2)]) {
    expect(response, 409)
    assert.match(response.msg, /收诊/)
  }
  assert.equal(expect(await requeue(missed, oldReturn), 200).queue.round, 2)
  await closed(slot)
  await closed(free)
  assert.equal(history(slot), before)
  assert.equal((await detail(late)).attendance, 'NO_SHOW')
  assert.equal((await detail(early)).attendance, 'REVIEW_REQUIRED')
  assert.equal((await detail(head)).queue.status, 'WAITING')
  assert.deepEqual([snapshot(slot).remaining, snapshot(free).remaining], [0, 0])
  console.log('H2', slot.id, free.id, audit(slot), audit(free))
}

async function prepareRestart() {
  const date = nextDate()
  setClock(date, '13:55:00')
  const slot = await publish(date, 4, doctor, 'PM')
  const ids = await book(slot, ['小禾', '小雨', '未签到'])
  // 两个空场次分别作为两次任务执行的证据。
  const tomorrow = followingDay(date)
  await publish(tomorrow, 1)
  await publish(tomorrow, 1, doctor, 'PM')
  setClock(date, '16:59:59')
  expect(await check(ids[0]), 200)
  expect(await check(ids[1]), 200)
  expect(await call(slot), 200)
  expect(await miss(ids[0]), 200)
  expect(await call(slot), 200)
  expect(await see(doc, ids[1]), 200)
  assert.equal(snapshot(slot).remaining, 1)
  console.log('H3 停机前', date, slot.id, audit(slot), '首个完整时段', policy())
  console.log('停止后端，时钟改为', date + 'T17:00:00+08:00', '重启同库后执行 verify-ch08.mjs --after-restart', fixture)
}

async function resume() {
  assert.match(tag || '', /^[a-f0-9]{8}$/)
  const entries = mysql(`SELECT s.id,s.service_date,a.id,p.display_name FROM appointment a
    JOIN patient_profile p ON p.id=a.patient_id JOIN clinic_slot s ON s.id=a.slot_id
    WHERE p.display_name='H8-${tag}-小禾' AND s.period='PM' AND s.doctor_id=${doctor.staffId}`).split('\t')
  assert.equal(entries.length, 4)
  const slot = { id: Number(entries[0]), capacity: 4 }
  const date = entries[1]
  const id = Number(entries[2])
  assert.equal((await detail(id)).patientName, entries[3])
  await closed(slot)
  const list = async () => expect(await queue(doc, date), 200).filter(r => r.slotId === slot.id)
  const rows = await list()
  assert.deepEqual(rows.map(r => [r.patientName, r.queue?.status, r.attendance]), [
    [entries[3], 'MISSED', 'REVIEW_REQUIRED'], [`H8-${tag}-小雨`, 'IN_SERVICE', null],
    [`H8-${tag}-未签到`, undefined, 'NO_SHOW']
  ])
  assert.ok(rows.every(r => r.ended))
  const before = audit(slot)
  const original = history(slot)
  const note = { note: '已核实到院后离开' }
  expect(await review(id, note, null), 401)
  for (const wrong of [a, admin.token]) expect(await review(id, note, wrong), 403)
  expect(await review(id, note, other.token), 404)
  for (const bad of [undefined, {}, { note: '　 ' }, { note: 1 }, { note: '长'.repeat(501) },
    { ...note, doctorId: doctor.staffId }]) expect(await review(id, bad), 400)
  expect(await review('bad', note), 400)
  expect(await review(rows[1].id, note), 409)
  expect(await review(rows[2].id, note), 409)
  assert.equal(audit(slot), before)
  assert.equal(snapshot(slot).remaining, 1)
  console.log('H3 补扫、权限和拒绝后', slot.id, before)
  await locked('clinic_slot', slot.id, async release => {
    const batch = Promise.all([review(id, note), review(id, note)])
    await waitForLocks('clinic_slot', slot.id, 2)
    await release()
    for (const response of await batch) assert.equal(expect(response, 200).attendance, 'REVIEWED')
  })
  const proof = mysql(`SELECT reviewed_by,reviewed_at,review_note FROM appointment WHERE id=${id}`)
  assert.equal(proof, [doctor.staffId, date + ' 17:00:00.000000', note.note].join('\t'))
  const after = audit(slot)
  const next = followingDay(date)
  const count = () => mysql("SELECT COUNT(*) FROM appointment WHERE attendance='NO_SHOW'")
  const total = count()
  for (const period of ['AM', 'PM']) {
    const witness = Number(mysql(`SELECT id FROM clinic_slot WHERE service_date='${next}'
      AND doctor_id=${doctor.staffId} AND period='${period}' AND closed_at IS NULL`))
    assert.ok(witness > 0)
    setClock(next, period === 'AM' ? '12:00:00' : '17:00:00')
    await closed({ id: witness })
    expect(await review(id, note), 200)
    expect(await review(id, { note: '另一个结果' }), 409)
    assert.equal(audit(slot), after)
    assert.equal(history(slot), original)
    assert.equal(snapshot(slot).remaining, 1)
    assert.equal(count(), total)
    console.log('H3 重跑', witness, period, after, '未到诊总数', total, '余号 1')
  }
  const row = await detail(id)
  assert.equal(row.attendance, 'REVIEWED')
  assert.deepEqual(row, (await list())[0])
  assert.deepEqual(row, expect(await get(patientPath, a), 200).find(r => r.id === id))
  assert.ok(!Object.keys(row).some(k => /review|note/i.test(k)))
  assert.ok(!JSON.stringify(row).includes(note.note))
  const old = mysql(`SELECT a.status,a.attendance,s.remaining,s.closed_at IS NOT NULL FROM appointment a
    JOIN clinic_slot s ON s.id=a.slot_id JOIN patient_profile p ON p.id=a.patient_id
    WHERE p.display_name LIKE 'H8-%-旧预约' ORDER BY s.id`)
  if (old) {
    assert.equal(old, 'BOOKED\tNULL\t0\t1\nBOOKED\tNULL\t0\t1')
    assert.equal(policy(), '2035-01-02 14:00:00')
    console.log('H3 旧场次', old, policy())
  } else console.log('未验证旧场次，需要先在仅迁移至 07 的独立库执行 --seed-legacy')
}

if (phase === '--seed-legacy') await legacy()
else if (phase === '--after-restart') await resume()
else {
  assert.equal(phase, undefined)
  console.log({ db, fixture, firstStart: policy() })
  await classify()
  await boundary()
  await prepareRestart()
}
