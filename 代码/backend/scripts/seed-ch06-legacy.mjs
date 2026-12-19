// 只连接执行完 01–03、仍运行第一版后端的专用空库。
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { requireSandbox, mysql, setClock, staff, patient, post, expect, patientPath, doctorPath, cancel } from './acceptance.mjs'

requireSandbox('06')
assert.equal(mysql("SHOW TABLES LIKE 'visit_queue'"), '')
assert.equal(mysql('SELECT COUNT(*) FROM clinic_slot'), '0')
const date = '2035-01-01'
const admin = await staff('admin')
const doctor = await staff('doctor-a')
const token = await patient('demo-a')
const person = async displayName => expect(await post('/api/user/patients', token, { displayName }), 200).id
const first = await person('F5-历史接诊')
assert.equal(mysql(`SELECT COUNT(*) FROM patient_profile WHERE id=${first} AND display_name='F5-历史接诊'`), '1')
setClock(date, '08:55:00')
const slot = expect(await post('/api/admin/slots', admin.token, {
  doctorId: doctor.staffId, date, period: 'AM', capacity: 3
}), 200)
const book = async patientId => expect(await post(patientPath, token, {
  patientId, slotId: slot.id, requestId: randomUUID()
}), 200)
const seen = await book(first)
const booked = await book(await person('F5-历史预约'))
const cancelled = await book(await person('F5-历史取消'))
assert.equal(expect(await cancel(token, cancelled.id), 200).status, 'CANCELLED')
setClock(date, '09:00:00')
assert.equal(expect(await post(`${doctorPath}/${seen.id}/see`, doctor.token), 200).status, 'SEEN')
console.log({ slotId: slot.id, seen: seen.id, booked: booked.id, cancelled: cancelled.id })
