import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { renameSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { recordHttp } from './trace-ch11.mjs'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'

const env = process.env
const api = new URL(env.CLINIC_TEST_API || 'http://127.0.0.1:18096')
const db = env.CLINIC_TEST_DB_NAME
const clockFile = env.CLINIC_TEST_CLOCK_FILE
const staffPassword = env.CLINIC_TEST_ADMIN_PASSWORD
function requireSandbox(chapter) {
  if (chapter === '23') assert.equal(db,'clinic_ch23_k11_w')
  assert.match(db || '', new RegExp('^clinic_ch' + chapter + '_[a-zA-Z0-9_]+$'), '请指定独立验收库')
  assert.match(api.href, /^http:\/\/127\.0\.0\.1:\d+\/$/)
  assert.notEqual(api.port, '8091')
  assert.equal(env.CLINIC_TEST_DB_HOST || '127.0.0.1', '127.0.0.1')
}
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

// 医生按 waiting 数组排列，个人前方人数仅在患者查询中计算。
export function doctorView(row) {
  return row.queue ? { ...row, queue: { ...row.queue, aheadCount: null } } : row
}

function mysql(query) {
  return execFileSync(mysqlExe, [...mysqlArgs, '-e', query], { encoding: 'utf8', windowsHide: true }).trim().replaceAll('\r\n', '\n')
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
          const result = JSON.parse(payload)
          recordHttp(method, path, response.statusCode, result)
          resolve({ http: response.statusCode, ...result })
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
// 仅用于需要已挂号的夹具。争锁、原键重放等场景仍直接调用 post。
async function bookConfirmed(token, body) {
  const response = await post(patientPath, token, body)
  if (response.data?.status !== 'PENDING') return response
  const confirmed = await post(`${patientPath}/${response.data.id}/confirm`, token)
  assert.equal(expect(confirmed, 200).status, 'BOOKED')
  return confirmed
}
export { bookConfirmed }
const cancel = (token, id) => post(`${patientPath}/${id}/cancel`, token)
const see = (token, id, round = 1) => post(`${doctorPath}/${id}/see`, token, { round })
const queue = (token, date) => get(`${doctorPath}?date=${date}`, token)

function expect(response, http) {
  assert.equal(response.http, http, response.msg || "响应与预期不符")
  assert.equal(response.code, http === 200 ? 1 : 0, response.msg || "响应与预期不符")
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
           SUM(CASE WHEN a.status = 'CANCELLED' THEN 1 ELSE 0 END),
           SUM(CASE WHEN a.status = 'PENDING' THEN 1 ELSE 0 END),
           SUM(CASE WHEN a.status = 'EXPIRED' THEN 1 ELSE 0 END)
    FROM clinic_slot s LEFT JOIN appointment a ON a.slot_id = s.id
    WHERE s.id = ${slot.id} GROUP BY s.id;
  `)
  assert.ok(result, '验收 API 和验收脚本应连接同一个独立库')
  const [capacity, remaining, rows, booked, seen, cancelled, pending, expired] = result.split('\t').map(Number)
  assert.equal(capacity, slot.capacity)
  assert.ok(remaining >= 0 && remaining <= capacity)
  assert.equal(capacity - remaining, pending + booked + seen)
  assert.equal(rows, pending + booked + seen + cancelled + expired)
  return { capacity, remaining, rows, booked, seen, cancelled, pending, expired }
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

// 通过替换时钟文件推进医院时间，精确验证开始前和开始时刻。
function setClock(date, time) {
  const temporary = clockFile + '.' + fixture
  writeFileSync(temporary, `${date}T${time}+08:00\n`, 'utf8')
  // Windows 上测试后端读取时钟时可能短暂阻止替换，仍只做原子改名。
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(temporary, clockFile)
      return
    } catch (error) {
      if (process.platform !== 'win32' || !['EPERM','EBUSY'].includes(error.code) || attempt >= 20) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)
    }
  }
}

// 独立连接持有行锁，通过控制释放顺序复现两个动作的竞争。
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

async function waitForLocks(table, id, expected, attempts = 60) {
  for (let attempt = 0; attempt < attempts; attempt++) {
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

export { requireSandbox, mysql, get, post, expect, snapshot, setClock, locked, waitForLocks, nextDate, followingDay, staff, patient, fixture, db, patientPath, doctorPath, cancel, see, queue, terminal, report }
