import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { Agent, request } from 'node:http'
import { availableParallelism, cpus, platform, release, totalmem } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { writeSummary } from './summarize-ch17.mjs'

const exec = promisify(execFile)
const api = 'http://127.0.0.1:18617'
const database = 'clinic_ch17_k11_q'
const defaultLevels = [1, 5, 10, 20, 50]
const readWindowMs = 1000
const errorLimit = 0.05
const metricsIntervalMs = 2000
const bookingPath = '/api/user/appointments'

export function loadOptions(args) {
  const options = new Map()
  for (const arg of args) {
    if (arg === '--chapter17') continue
    const parsed = /^--(mode|levels|rounds|batches|warmup-ms|measure-ms|timeout-ms|api|database|expect-read-rows)=(.+)$/.exec(arg)
    assert.ok(parsed && !options.has(parsed[1]), '未知、空白或重复的第 17 章参数')
    options.set(parsed[1], parsed[2])
  }
  assert.equal(options.get('api') ?? api, api, '仅允许本运行器启动的回环 API')
  assert.equal(options.get('database') ?? database, database, '仅允许第 17 章独立库')
  const mode = options.get('mode') ?? 'smoke'
  assert.ok(mode === 'smoke' || mode === 'full', 'mode 必须为 smoke 或 full')
  const full = mode === 'full'
  const levelText = options.get('levels') ?? (full ? defaultLevels.join(',') : '1,5')
  assert.match(levelText, /^\d{1,2}(,\d{1,2}){0,49}$/, '并发档位必须为逗号分隔的整数')
  const levels = levelText.split(',').map(Number)
  assert.ok(levels.every((level, i) => level >= 1 && level <= 50 && (!i || level > levels[i - 1])),
    '并发档位须严格递增且在 1–50 内')
  function number(key, fallback, min, max) {
    const value = options.get(key) ?? String(fallback)
    assert.match(value, /^\d{1,6}$/)
    assert.ok(Number(value) >= min && Number(value) <= max, key + ' 超出范围')
    return Number(value)
  }
  return {
    mode, levels, rounds: number('rounds', full ? 3 : 1, 1, 5),
    batches: number('batches', full ? 5 : 1, 1, 20), warmupBatches: 1,
    warmupMs: number('warmup-ms', full ? 10000 : 200, 100, 60000),
    measureMs: number('measure-ms', full ? 30000 : 500, 100, 60000),
    timeoutMs: number('timeout-ms', 5000, 100, 30000),
    readRows: number('expect-read-rows', 2, 1, 20),
    stop: { windowMs: readWindowMs, anomalyRateGreaterThan: errorLimit, consecutiveWindows: 2 },
    api, database
  }
}

export async function http(path, { token, body, agent = false, timeoutMs, second = false }) {
  const signal = AbortSignal.timeout(timeoutMs)
  let status = null
  let retryAfter = null
  try {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    const response = await new Promise((resolve, reject) => {
      const req = request((second ? 'http://127.0.0.1:18618' : api) + path, {
        agent, signal, method: payload === undefined ? 'GET' : 'POST',
        headers: {
          ...(token && { Authorization: 'Bearer ' + token }),
          ...(payload !== undefined && {
            'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload)
          })
        }
      }, resolve)
      req.on('error', reject)
      req.end(payload)
    })
    status = response.statusCode
    retryAfter = response.headers['retry-after'] === '1' ? '1' : null
    const chunks = []
    let length = 0
    for await (const chunk of response) {
      length += chunk.length
      assert.ok(length <= 1_048_576)
      chunks.push(chunk)
    }
    if (status === 200 && path === '/ready') return { status }
    const decoded = JSON.parse(Buffer.concat(chunks))
    return { status, retryAfter, body: decoded }
  } catch {
    return { status, retryAfter, failure: signal.aborted ? 'timeout' : 'transport_or_invalid_body' }
  }
}

export function classify(response, { scenario, baseline, patientId, slotId }) {
  const { status, retryAfter, failure, body } = response
  if (failure === 'timeout') return { result: 'timeout', reason: failure, anomaly: true }
  if (failure) return { result: 'error', reason: failure, anomaly: true }
  if (status === 200 && body?.code === 1) {
    const data = body.data
    const valid = scenario === 'queue' ? JSON.stringify(data) === baseline.json : scenario === 'read'
      ? Array.isArray(data) && data.length === baseline.rows && JSON.stringify(data) === baseline.json
      : Number.isSafeInteger(data?.id) && data.id > 0 && data.patientId === patientId
        && data.slotId === slotId && data.status === 'BOOKED'
    return valid
      ? { result: 'success', reason: null, anomaly: false }
      : { result: 'error', reason: 'content_mismatch', anomaly: true }
  }
  if (scenario === 'write' && body?.code === 0 && body.data === null) {
    if (status === 409 && body.msg === '该排班已约满或已开始，请重新选择') {
      return { result: 'conflict', reason: 'slot_unavailable', anomaly: false }
    }
    if (status === 503 && retryAfter === '1' && body.msg === '挂号请求较多，请稍后重试') {
      return { result: 'admission', reason: 'unexpected_admission_with_limit_off', anomaly: true }
    }
  }
  return { result: 'error', reason: 'unexpected_response', anomaly: true }
}

function ok(response, operation) {
  assert.ok(response.status === 200 && response.body?.code === 1, operation + ' 失败，HTTP ' + response.status)
  return response.body.data
}

// 用本轮随机密钥为已入库的虚构账号签发测试会话。公开演示登录只提供两个身份。
function fixtureToken(userId, secret) {
  const encode = object => Buffer.from(JSON.stringify(object)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const data = encode({ alg: 'HS384' }) + '.' + encode({
    iss: 'clinic-appointment', sub: String(userId), role: 'PATIENT', demo: true,
    iat: now, exp: now + 7200
  })
  return data + '.' + createHmac('sha384', secret).update(data).digest('base64url')
}

async function processMetrics(pids) {
  if (platform() === 'win32') {
    const script = `Get-Process -Id ${pids.join(',')} | ForEach-Object { [Console]::WriteLine(
      '{0} {1} {2}', $_.Id, $_.TotalProcessorTime.TotalMilliseconds.ToString([cultureinfo]::InvariantCulture), $_.WorkingSet64) }`
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 4000, windowsHide: true })
    const rows = new Map(stdout.trim().split(/\r?\n/).map(line => {
      const [pid, cpuMs, rssBytes] = line.trim().split(/\s+/).map(Number)
      return [pid, { cpuMs, rssBytes }]
    }))
    return pids.map(pid => rows.get(pid) ?? null)
  }
  // Linux ps 的 cputimes 为累计整秒，RSS 单位为 KiB。
  const { stdout } = await exec('ps', ['-p', pids.join(','), '-o', 'pid=,cputimes=,rss='],
    { timeout: 4000, windowsHide: true })
  const rows = new Map(stdout.trim().split('\n').map(line => {
    const [pid, cpuSeconds, rssKiB] = line.trim().split(/\s+/).map(Number)
    return [pid, { cpuMs: cpuSeconds * 1000, rssBytes: rssKiB * 1024 }]
  }))
  return pids.map(pid => rows.get(pid) ?? null)
}

async function mysqlMetrics(mysql, schema) {
  const { stdout } = await exec('mysql', [
    '--no-defaults', '--protocol=TCP', '-h127.0.0.1', '-P' + mysql.port, '-u' + mysql.user, '-BN',
    '-e', `SHOW GLOBAL STATUS WHERE Variable_name IN ('Innodb_row_lock_waits','Innodb_row_lock_time','Threads_connected');
      SELECT COUNT(*), COALESCE(SUM(PROCESSLIST_COMMAND <> 'Sleep'),0)
      FROM performance_schema.threads WHERE PROCESSLIST_USER='app';
      SELECT COUNT(*) FROM performance_schema.data_lock_waits w
        JOIN performance_schema.data_locks l ON l.ENGINE_LOCK_ID=w.REQUESTING_ENGINE_LOCK_ID AND l.ENGINE=w.ENGINE
      WHERE l.OBJECT_SCHEMA='${schema}' AND l.OBJECT_NAME='clinic_slot' AND l.INDEX_NAME='PRIMARY';`
  ], { timeout: 4000, encoding: 'utf8', windowsHide: true, env: { ...process.env, MYSQL_PWD: mysql.password } })
  const rows = stdout.trim().split(/\r?\n/).map(line => line.split('\t'))
  assert.equal(rows.length, 5)
  const status = Object.fromEntries(rows.slice(0, 3).map(([name, value]) => [name.toLowerCase(), Number(value)]))
  return { ...status, appConnections: Number(rows[3][0]), appExecuting: Number(rows[3][1]),
    slotPrimaryWaiters: Number(rows[4][0]) }
}

// 在排空在途请求后也检查尾窗。短冒烟必须逐条成功，不能等第二个整秒。
export function readHealth({ mode, stop }) {
  let consecutive = 0
  let successes = 0
  let failed = false
  return (finished, anomalies, final = false) => {
    successes += finished - anomalies
    consecutive = finished && anomalies / finished > stop.anomalyRateGreaterThan ? consecutive + 1 : 0
    failed ||= consecutive >= stop.consecutiveWindows || (mode === 'smoke' && anomalies > 0)
      || (final && !successes)
    return failed
  }
}

// 查号和候诊共用采样窗口、停止条件、计时边界及原始样本格式。
export function createSampler(config, env) {
  const { out, db, mysql, apiPid, mysqlPid } = env
  assert.ok(db === database || db === 'clinic_ch18_k11_r')
  const origin = performance.now()
  const run = basename(out)
  const now = () => performance.now() - origin
  const path = name => join(out, name)
  const line = (name, data) => appendFileSync(path(name), JSON.stringify({ run, ...data }) + '\n')
  const send = (path, args = {}) => http(path, { timeoutMs: config.timeoutMs, ...args })
  writeFileSync(path('samples.jsonl.gz'), gzipSync(''))
  writeFileSync(path('windows.jsonl'), '')
  writeFileSync(path('environment.json'), JSON.stringify({
    run, date: new Date().toISOString(), config, clock: env.clock, sourceBase: env.sourceBase, jarSha256: env.jarSha256,
    node: process.version, mysql: env.mysqlVersion, java: env.javaVersion,
    mysqlServerPid: mysqlPid, mysqlLauncherPid: env.mysqlLauncherPid,
    os: platform() + ' ' + release(), cpu: cpus()[0]?.model, logicalCpus: cpus().length,
    availableParallelism: availableParallelism(), memoryBytes: totalmem(), topology: 'same-host/native',
    poolMaximum: 10, confirmation: false, visitCache: env.cacheSides ?? false, admissionLimit: 0,
    redisStarted: !!env.redisPid, redis: env.redisVersion,
    readConnection: 'one keep-alive HTTP/1.1 agent per round, one outstanding request per client',
    writeConnection: 'new HTTP connection per request', metricsIntervalMs
  }, null, 2) + '\n')
  let interrupted = false
  let interruptedAt = Infinity
  const interrupt = () => {
    interrupted = true
    interruptedAt = Math.min(interruptedAt, now())
  }
  process.on('SIGINT', interrupt)
  process.on('SIGTERM', interrupt)

  async function metrics(key, point) {
    const offsetMs = now()
    const load = process.cpuUsage()
    const client = { cpuMs: (load.user + load.system) / 1000, rssBytes: process.memoryUsage.rss() }
    const pids = [key.side === 'B' ? env.secondPid : apiPid, mysqlPid]
    if (env.redisPid) pids.push(env.redisPid)
    const [processes, databaseMetrics] = await Promise.allSettled([processMetrics(pids), mysqlMetrics(mysql, db)])
    const [api, mysqlProcess, redis] = processes.status === 'fulfilled' ? processes.value : [null, null]
    line('resources.jsonl', { ...key, point, offsetMs, collectionMs: now() - offsetMs, client, api, mysqlProcess, redis,
      mysql: databaseMetrics.status === 'fulfilled' ? databaseMetrics.value : null })
  }

  async function measure(key, target, classifyAs, args) {
    const offsetMs = now()
    const response = await send(target, args)
    const elapsed = now() - offsetMs
    return { sample: {
      run, ...key, offsetMs, durationMs: elapsed, status: response.status, code: response.body?.code ?? null,
      retryAfter: response.retryAfter ?? null, ...classify(response, classifyAs)
    }, body: response.body }
  }

  function save(key, samples, window) {
    if (samples.length) {
      appendFileSync(path('samples.jsonl.gz'), gzipSync(samples.map(row => JSON.stringify(row)).join('\n') + '\n',
        { level: 1 }))
    }
    line('windows.jsonl', { ...key, ...window })
    assert.equal(samples.length, window.count, '发出数与收回样本数不符')
  }

  async function readWindow(key, lengthMs, baseline, token, target, agent) {
    assert.ok(!interrupted, '收到中止信号')
    const samples = []
    const start = now()
    const deadline = start + lengthMs
    let cutoff = deadline
    let contentMismatch = false
    let unhealthy = false
    const checkHealth = readHealth(config)
    let issued = 0
    let finished = 0
    let anomalies = 0
    const stop = () => { cutoff = Math.min(cutoff, now()) }
    const checkInterval = (final = false) => {
      unhealthy = checkHealth(finished, anomalies, final)
      line('health.jsonl', { ...key, offsetMs: now(), finished, anomalies, final, unhealthy })
      if (unhealthy || interrupted) stop()
      finished = 0
      anomalies = 0
    }
    const threshold = setInterval(checkInterval, config.stop.windowMs)
    let inFlightMetrics = Promise.resolve()
    let sampling = false
    const observation = setInterval(() => {
      if (sampling) return
      sampling = true
      inFlightMetrics = metrics(key, 'during').finally(() => { sampling = false })
    }, metricsIntervalMs)
    let drainedAt
    try {
      await Promise.all(Array.from({ length: key.level }, async (_, index) => {
        while (now() < cutoff && !interrupted) {
          issued++
          const { sample, body } = await measure({ ...key, client: index + 1 }, target,
            { scenario: key.scenario, baseline }, { token, agent, second: key.side === 'B' })
          samples.push(sample)
          finished++
          anomalies += Number(sample.anomaly)
          if (sample.reason === 'content_mismatch') {
            contentMismatch = true
            line('diagnostics.jsonl', { ...key, reason: sample.reason, expectedRows: baseline.rows,
              actualRows: Array.isArray(body?.data) ? body.data.length : null })
            stop()
          }
        }
      }))
      drainedAt = now()
      checkInterval(true)
    } finally {
      clearInterval(threshold)
      clearInterval(observation)
      await inFlightMetrics
    }
    const complete = cutoff === deadline && !interrupted && !unhealthy && !contentMismatch
    const stoppedAt = Math.min(cutoff, interruptedAt)
    save(key, samples, { count: issued, offsetMs: start, durationMs: stoppedAt - start,
      drainMs: Math.max(0, drainedAt - stoppedAt), complete: complete && samples.length > 0 })
    assert.ok(samples.length, '读阶段没有收到客户端样本')
    assert.ok(!contentMismatch, '查询内容断言失败，见 diagnostics.jsonl')
    assert.ok(complete, '读阶段达到停止条件或收到中止信号，未继续升档')
    return issued
  }

  function close(status) {
    process.off('SIGINT', interrupt)
    process.off('SIGTERM', interrupt)
    writeFileSync(path('status.json'), JSON.stringify({ run, ...status }, null, 2) + '\n')
  }
  return { now, line, send, metrics, measure, save, readWindow, close, get interrupted() { return interrupted } }
}

export async function runLoad(config, env) {
  const { out, db, jwt, demo, sql } = env
  const sampler = createSampler(config, env)
  const { now, line, send, metrics, measure, save, readWindow } = sampler
  let stage = 'ownership'
  let context = {}
  let outcome = 'failed'
  try {
    assert.equal(db, config.database, '本地运行器数据库与参数不一致')
    assert.equal(sql('SELECT DATABASE()'), db, '未连接本轮专用库')
    assert.equal((await send('/ready')).status, 200, '本轮 API 未就绪')
    const admin = ok(await send('/api/staff/login', { body: { username: 'admin', password: demo } }), '管理员登录').token
    const reader = ok(await send('/api/user/login', { body: { demoAccount: 'demo-a' } }), '患者演示登录')
    assert.ok(Number.isSafeInteger(reader.userId) && reader.userId > 0)
    const marker = 'Q-' + randomUUID().slice(0, 12)
    const markerId = Number(sql(`INSERT INTO patient_profile(owner_user_id,display_name)
      SELECT id,'${marker}' FROM user_account WHERE id=${reader.userId} AND openid='demo:demo-a';
      SELECT LAST_INSERT_ID();`))
    assert.ok(markerId > 0, '独立库缺少本轮读账号')
    const owned = ok(await send('/api/user/patients', { token: reader.token }), '验证 API 与数据库归属')
    assert.ok(owned.some(row => row.id === markerId && row.displayName === marker), 'API 未读到本轮专用库标记')
    const doctor = ok(await send('/api/admin/doctors', { token: admin }), '读取演示医生')[0]
    assert.ok(Number.isSafeInteger(doctor.id) && doctor.id > 0 &&
      Number.isSafeInteger(doctor.departmentId) && doctor.departmentId > 0)
    const publish = async (date, period, capacity) => {
      const slot = ok(await send('/api/admin/slots', {
        token: admin, body: { doctorId: doctor.id, date, period, capacity }
      }), '发布排班')
      assert.ok(Number.isSafeInteger(slot.id) && slot.id > 0)
      return slot
    }
    const date = '2035-01-02'
    const published = []
    for (const period of ['AM', 'PM']) published.push(await publish(date, period, 3))
    const target = `/api/user/slots?departmentId=${doctor.departmentId}&date=${date}`
    const initial = ok(await send(target, { token: reader.token }), '读取查询基线')
    assert.deepEqual(initial, published.map(slot => ({ ...slot, confirmationRequired: false })), '基线与已发布排班不一致')
    line('fixture.jsonl', { scenario: 'read', departmentId: doctor.departmentId, date, slots: initial })
    const baseline = { rows: config.readRows, json: JSON.stringify(initial) }

    stage = 'read'
    for (const level of config.levels) {
      for (let round = 1; round <= config.rounds; round++) {
        const key = { scenario: 'read', level, round, batch: null }
        const agent = new Agent({ keepAlive: true, maxSockets: level, maxFreeSockets: level })
        try {
          context = key
          await metrics(key, 'before')
          await readWindow({ ...key, warmup: true }, config.warmupMs, baseline, reader.token, target, agent)
          await readWindow({ ...key, warmup: false }, config.measureMs, baseline, reader.token, target, agent)
          await metrics(key, 'after')
          console.log('Q2', level, 'round', round)
        } finally {
          agent.destroy()
        }
      }
    }

    stage = 'write_prepare'
    const contenders = []
    for (let index = 1; index <= config.levels.at(-1); index++) {
      const openid = 'q17:' + marker + ':' + index
      const [userId, patientId] = sql(`INSERT INTO user_account(openid) VALUES('${openid}');
        SET @owner=LAST_INSERT_ID();
        INSERT INTO patient_profile(owner_user_id,display_name) VALUES(@owner,'竞测${index}');
        SELECT @owner, LAST_INSERT_ID();`).split('\t').map(Number)
      assert.ok(userId > 0 && patientId > 0)
      const token = fixtureToken(userId, jwt)
      const patients = ok(await send('/api/user/patients', { token }), '验证虚构会话和归属')
      assert.deepEqual(patients.map(row => row.id), [patientId])
      contenders.push({ userId, patientId, token })
    }
    assert.equal(new Set(contenders.map(row => row.userId)).size, contenders.length)
    let day = Date.UTC(2035, 0, 3)
    const readSlotState = slotId => sql(`SELECT capacity,remaining FROM clinic_slot WHERE id=${slotId}`).split('\t').map(Number)
    stage = 'write'
    for (const level of config.levels) {
      for (let round = 1; round <= config.rounds; round++) {
        for (let batch = 0; batch < config.warmupBatches + config.batches; batch++) {
          assert.ok(!sampler.interrupted, '收到中止信号')
          const key = { scenario: 'write', level, round, batch, warmup: batch < config.warmupBatches }
          context = key
          const setup = now()
          const slot = await publish(new Date(day).toISOString().slice(0, 10), 'AM', 1)
          day += 86400000
          const before = readSlotState(slot.id)
          assert.deepEqual(before, [1, 1], '写入预检发现余号不符')
          assert.equal(sql(`SELECT COUNT(*) FROM appointment WHERE slot_id=${slot.id}`), '0')
          const payloads = contenders.slice(0, level).map(person => ({
            ...person, body: { patientId: person.patientId, slotId: slot.id, requestId: randomUUID() }
          }))
          const prepMs = now() - setup
          await metrics(key, 'before')
          let release
          const gate = new Promise(resolve => { release = resolve })
          const waiting = payloads.map(async ({ token, body }, index) => {
            await gate
            return measure({ ...key, client: index + 1, slotId: slot.id }, bookingPath,
              { scenario: 'write', patientId: body.patientId, slotId: slot.id }, { token, body })
          })
          const started = now()
          release()
          const responses = await Promise.all(waiting)
          const durationMs = now() - started
          const latestMetrics = metrics(key, 'after')
          const audit = now()
          const samples = responses.map(response => response.sample)
          const counts = Object.fromEntries(['success', 'conflict', 'admission', 'timeout', 'error'].map(result =>
            [result, samples.filter(row => row.result === result).length]))
          let complete = false
          try {
            const after = readSlotState(slot.id)
            const rows = sql(`SELECT id,owner_user_id,patient_id,status,active_patient_id,request_id
              FROM appointment WHERE slot_id=${slot.id} ORDER BY id`)
              .split('\n').filter(Boolean).map(row => row.split('\t'))
            const winner = responses.findIndex(row => row.sample.result === 'success')
            const selected = payloads[winner]
            const requestMatches = rows.length === 1 && rows[0][5] === selected?.body.requestId
            line('ledger.jsonl', { ...key, slotId: slot.id, before, after, counts, requestMatches,
              appointments: rows.map(([id, ownerId, patientId, status, activePatientId]) =>
                ({ id: Number(id), ownerId: Number(ownerId), patientId: Number(patientId), status, activePatientId: Number(activePatientId) }))
            })
            assert.deepEqual(after, [1, 0], '余号核账失败')
            assert.equal(rows.length, 1, '预约行数核账失败')
            assert.equal(counts.success, 1, '成功响应数核账失败')
            assert.equal(counts.conflict, level - 1, '争抢响应分布异常')
            assert.ok(requestMatches, '获胜的请求键核账失败')
            assert.deepEqual(rows[0].slice(0, 5), [
              responses[winner].body.data.id, selected.userId, selected.patientId, 'BOOKED', selected.patientId
            ].map(String), '获胜人、状态或占号核账失败')
            complete = true
          } finally {
            save(key, samples, { count: payloads.length, offsetMs: started, durationMs, prepMs, auditMs: now() - audit, complete })
            await latestMetrics
          }
        }
        console.log('Q3', level, 'round', round)
      }
    }
    stage = 'complete'
    if (sampler.interrupted) throw Error('收到中止信号')
    outcome = 'complete'
  } catch (error) {
    line('diagnostics.jsonl', { ...context, stage, message: error.message })
    throw error
  } finally {
    sampler.close({ outcome, stage, context })
    await writeSummary(out)
  }
}
