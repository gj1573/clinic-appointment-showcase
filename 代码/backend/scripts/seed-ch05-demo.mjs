// 通过本地隔离 API 准备上午两笔待签到、下午仍有号的演示数据。
const date = process.argv[2]
const api = process.env.CLINIC_TEST_API
const password = process.env.CLINIC_TEST_ADMIN_PASSWORD

if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !api || !password) {
  throw new Error('用法：设置 CLINIC_TEST_API 和 CLINIC_TEST_ADMIN_PASSWORD 后执行 node backend/scripts/seed-ch05-demo.mjs YYYY-MM-DD')
}
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(api)) {
  throw new Error('CLINIC_TEST_API 必须指向本机隔离演示后端')
}

async function request(path, token, body) {
  const response = await fetch(api + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(token && { Authorization: 'Bearer ' + token }),
      ...(body !== undefined && { 'Content-Type': 'application/json' })
    },
    body: body == null ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  })
  const result = await response.json()
  if (!response.ok || result.code !== 1) {
    throw new Error(`${path} HTTP ${response.status} ${result.msg}`)
  }
  return result.data
}

async function ensurePatient(token, name) {
  const patients = await request('/api/user/patients', token)
  return patients.find(patient => patient.displayName === name)
    ?? request('/api/user/patients', token, { displayName: name })
}

const { token: admin } = await request('/api/staff/login', '', { username: 'admin', password })
const doctors = await request('/api/admin/doctors', admin)
const doctor = doctors.find(row => row.name === '林医生')
if (!doctor) throw new Error('请先以演示配置启动后端，初始化员工账号')

const slotsPath = '/api/admin/slots'
const slots = await request(`${slotsPath}?date=${date}`, admin)
async function ensureSlot(period, capacity) {
  const slot = slots.find(row => row.doctorId === doctor.id && row.period === period)
  if (!slot) return request(slotsPath, admin, { doctorId: doctor.id, date, period, capacity })
  if (slot.capacity !== capacity) throw new Error(`排班 ${slot.id} 的容量已有变化，请换一个空日期`)
  return slot
}

const afternoon = await ensureSlot('PM', 1)
if (afternoon.remaining !== 1) throw new Error(`下午排班 ${afternoon.id} 已有预约，请换一个空日期`)
const morning = await ensureSlot('AM', 2)
const { token: patientA } = await request('/api/user/login', '', { demoAccount: 'demo-a' })
const { token: patientB } = await request('/api/user/login', '', { demoAccount: 'demo-b' })
const he = await ensurePatient(patientA, '演示小禾')
const yu = await ensurePatient(patientB, '演示小雨')
// 先挂小雨，后挂小禾。日期和账号确定各自的重放键。
async function book(token, patient, prefix) {
  const requestId = prefix + '-0000-4000-8000-' + date.replaceAll('-', '').padStart(12, '0')
  let row = await request('/api/user/appointments', token, {
    patientId: patient.id, slotId: morning.id, requestId
  })
  if (row.status === 'PENDING') row = await request(`/api/user/appointments/${row.id}/confirm`, token, null)
  if (row.status !== 'BOOKED' || row.queue) throw new Error(`预约 ${row.id} 已使用，请换一个空日期`)
  return row
}
const rain = await book(patientB, yu, 'b5e00000')
const grain = await book(patientA, he, 'a6e00000')
console.log(JSON.stringify({ date, pendingAppointments: [rain, grain], futureSlot: afternoon }, null, 2))
console.log(`时钟推进到 ${date}T09:01:00+08:00，A 先签小禾，B 再签小雨。doctor-a 刷新名单，按候诊号叫号、接诊、完成。`)
