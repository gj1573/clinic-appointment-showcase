import assert from 'node:assert/strict'
import { requireSandbox, get, post, mysql, staff, patient, expect, db } from './acceptance.mjs'

requireSandbox('11')
const path = '/api/user/patients'
const login = '/api/user/login'
const mode = process.argv[2]
if (mode === '--disabled') {
  expect(await post(login, null, {demoAccount:'demo-a'}), 400)
  assert.equal(mysql('SELECT COUNT(*) FROM user_account'), '0')
  console.log('A1 demo 关闭，400，账号数 0')
} else {
  assert.ok(['--probe','--identity'].includes(mode))
  const a = await patient('demo-a')
  const b = await patient('demo-b')
  const before = expect(await get(path, a), 200)
  assert.deepEqual(expect(await get(path, b), 200), [])
  if (!before.length) expect(await post(path, a, {displayName:'小禾'}), 200)
  const rows = expect(await get(path, a), 200)
  assert.deepEqual(rows.map(r=>r.displayName), ['小禾'])
  assert.deepEqual(expect(await get(path, b), 200), [])
  assert.equal((await staff('admin')).role, 'ADMIN')
  assert.equal((await staff('doctor-a')).role, 'DOCTOR')
  const errors = [await get(path), await get('/api/admin/doctors', a),
    await post('/api/staff/login', null, {username:'admin',password:'wrong'}),
    await post(path, a, {displayName:'   '})]
  const count = Number(mysql('SELECT COUNT(*) FROM patient_profile'))
  console.log('A1/A2', db, errors.map(r=>[r.http,r.msg]), 'patient_profile', count)
  assert.equal(count, 1)
  errors.forEach((r,i)=>expect(r, [401,403,401,400][i]))
  if (mode === '--probe') assert.equal(count, 2, 'K3/A2 故意失败，预期错误行数 2')
}
