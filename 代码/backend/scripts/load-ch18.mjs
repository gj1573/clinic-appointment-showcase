import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Agent } from 'node:http'
import { createSampler, loadOptions } from './load-ch17.mjs'
import { queuePlan, writeSummary } from './summarize-ch17.mjs'

const dbName = 'clinic_ch18_k11_r'
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const date = day => '2035-01-' + String(day).padStart(2, '0')
const clock = day => date(day) + 'T09:30:00+08:00'

export function queueOptions(args) {
  const options = args.filter(arg => arg !== '--chapter18')
  assert.ok(options.every(arg => /^--(mode|warmup-ms|measure-ms|timeout-ms)=/.test(arg)), '候诊实验仅允许调整模式及时间')
  const { mode, warmupMs, measureMs, timeoutMs, stop, api } = loadOptions(options)
  const full = mode === 'full'
  return { mode, sizes: full ? [10, 50, 100] : [10], levels: [1, 20], rounds: full ? 3 : 1,
    warmupMs, measureMs, timeoutMs, stop, database: dbName, api, secondApi: 'http://127.0.0.1:18618', redisPort: 16618 }
}

// 应用账号的 SELECT 总量排除采样连接。单独核对查版本、重建读和锁语句的摘要。
// Redis 计数区间内禁止探针读键，INFO 本身不计入业务命令。
function counters({ sql, redis }) {
  const [selects, versions, rebuilds, locks] = sql(`
    SELECT COUNT_STAR FROM performance_schema.events_statements_summary_by_user_by_event_name
      WHERE USER='app' AND EVENT_NAME='statement/sql/select';
    SELECT COALESCE(SUM(IF(t LIKE 'select queue_version from clinic_slot%',n,0)),0),
           COALESCE(SUM(IF(t LIKE 'select appointment_id%,%sort_seq from visit_queue%',n,0)),0),
           COALESCE(SUM(IF(t LIKE 'select id from clinic_slot%for update%',n,0)),0)
      FROM (SELECT LOWER(REPLACE(DIGEST_TEXT,CHAR(96),'')) t, COUNT_STAR n
        FROM performance_schema.events_statements_summary_by_digest WHERE SCHEMA_NAME=DATABASE()) counts;
    `).split(/\s+/).map(Number)
  const info = redis('INFO', 'commandstats')
  assert.match(info, /Commandstats/i)
  const commands = Object.fromEntries([...info.matchAll(/cmdstat_(\w+):calls=(\d+)/g)].map(m => [m[1], Number(m[2])]))
  return { selects, versions, rebuilds, locks, ...Object.fromEntries(
    ['evalsha', 'eval', 'get', 'zrange', 'del', 'zadd', 'set', 'expire'].map(k => [k, commands[k] ?? 0])) }
}

export function verifyPath(ops, side, count, cold = false, level = 1) {
  const reads = side === 'B' ? count : 0
  const rebuilds = Number(cold && side === 'B')
  // 并发时共享 digest 的 COUNT_STAR 可能低于实际执行数，保留原值作诊断。
  // 串行探针精确匹配语句摘要。所有窗口逐次核对 app 账号总量和 Redis 命令数。
  if (level === 1 || !reads) assert.equal(ops.versions, reads + rebuilds)
  else assert.ok(ops.versions > 0 && ops.versions <= reads)
  assert.equal(ops.rebuilds, rebuilds)
  assert.equal(ops.locks, rebuilds)
  assert.equal(ops.selects, count * 2 + reads + 3 * rebuilds)
  assert.equal(ops.get, reads)
  assert.equal(ops.zrange, reads - rebuilds)
  assert.equal(ops.set, rebuilds)
  assert.equal(ops.del, rebuilds)
  assert.equal(ops.expire, rebuilds)
  if (!rebuilds) {
    assert.equal(ops.evalsha + ops.eval, reads)
    assert.equal(ops.zadd, 0)
  }
}

// 预约 1 曾过号，保留原号进入第 2 轮。另留 2 号过号、3 号当前人。
// 写入对照用独立场次，前 size 人已签到，最后一人待签到。
function seed(sql, owner, doctor, day, size, writing) {
  const count = size + (writing ? 1 : 2)
  const version = writing ? size : count + 6
  const slot = Number(sql(`INSERT INTO clinic_slot(doctor_id,service_date,period,capacity,remaining,queue_version)
      VALUES(${doctor},'${date(day)}','AM',${count},0,${version});
    SET @slot=LAST_INSERT_ID();
    INSERT INTO appointment(owner_user_id,patient_id,slot_id,status,request_id)
      SELECT ${owner},id,@slot,'BOOKED',UUID() FROM patient_profile WHERE owner_user_id=${owner} ORDER BY id LIMIT ${count};
    INSERT INTO visit_queue(appointment_id,slot_id,queue_no,sort_seq,round_no,status,checked_in_at,called_at)
      SELECT id,@slot,n,${writing ? 'n,1,\'WAITING\'' : `IF(n=1,${count+1},n),IF(n=1,2,1),
         CASE n WHEN 2 THEN 'MISSED' WHEN 3 THEN 'CALLED' ELSE 'WAITING' END`},
         '${date(day)} 09:00:00',${writing ? 'NULL' : `IF(n IN (2,3),'${date(day)} 09:05:00',NULL)`}
      FROM (SELECT id,ROW_NUMBER() OVER (ORDER BY id) n FROM appointment WHERE slot_id=@slot) a
      WHERE n<=${writing ? size : count};
    SELECT @slot;`))
  assert.ok(Number.isSafeInteger(slot) && slot > 0)
  return slot
}

function snapshot(sql, slot) {
  const [meta, ...rows] = sql(`SELECT queue_version,capacity,remaining,COUNT(*),COUNT(DISTINCT patient_id)
    FROM clinic_slot s JOIN appointment a ON a.slot_id=s.id WHERE s.id=${slot} AND a.status='BOOKED'
    GROUP BY s.id;
    SELECT q.appointment_id,q.status,q.queue_no,q.round_no,q.sort_seq FROM visit_queue q
    WHERE q.slot_id=${slot} ORDER BY q.sort_seq,q.id`).split('\n')
  const [version, capacity, remaining, booked, patients] = meta.split('\t').map(Number)
  assert.deepEqual([remaining, booked, patients], [0, capacity, capacity])
  const view = { current: null, waiting: [], missed: [] }
  const scores = []
  for (const row of rows) {
    const [id, status, number, round, seq] = row.split('\t')
    const ticket = [+id, status, +number, +round]
    if (status === 'WAITING') {
      view.waiting.push(ticket)
      scores.push(+id, +seq)
    } else if (status === 'MISSED') view.missed.push(ticket)
    else {
      assert.equal(status, 'CALLED')
      assert.equal(view.current, null)
      view.current = ticket
    }
  }
  return { version, capacity, remaining, booked, view, scores }
}

const ticket = row => [row.id, row.queue.status, row.queue.number, row.queue.round]
function checkView(data, expected) {
  assert.deepEqual({ current: data.current && ticket(data.current),
    waiting: data.waiting.map(ticket), missed: data.missed.map(ticket) }, expected.view)
}

function keys(slot) {
  const prefix = dbName + ':visits:{' + slot + '}:'
  return [prefix + 'waiting', prefix + 'version']
}

function compareCache(redis, slot, side, expected) {
  const [z, v] = keys(slot)
  const version = redis('GET', v)
  const scores = redis('ZRANGE', z, 0, -1, 'WITHSCORES')
  const actual = { version, scores: scores ? scores.split('\n').map(Number) : [] }
  assert.deepEqual(actual, side === 'A' ? { version: '', scores: [] }
    : { version: String(expected.version), scores: expected.scores })
  return actual
}

export async function runQueues(config, env) {
  const { redis, sql, cacheSides, setClock } = env
  assert.equal(env.db, dbName)
  assert.equal(sql('SELECT DATABASE()'), dbName)
  assert.deepEqual(cacheSides, { A: false, B: true })
  const server = redis('INFO', 'server')
  assert.equal(Number(/process_id:(\d+)/.exec(server)?.[1]), env.redisPid)
  assert.equal(redis('DBSIZE'), '0')
  setClock(clock(1))
  const sampler = createSampler(config, { ...env, clock: clock(1), redisVersion: /redis_version:(\S+)/.exec(server)[1] })
  const { send, line, now, metrics, readWindow } = sampler
  let outcome = 'failed'
  let context = {}
  const request = async (side, path, token, body, status = 200) => {
    const start = now()
    const response = await send(path, { second: side === 'B', token, body })
    const durationMs = now() - start
    assert.equal(response.status, status, path + ' HTTP ' + response.status)
    assert.equal(response.body.code, status === 200 ? 1 : 0)
    return { data: response.body.data, durationMs }
  }
  async function observe(key, action) {
    const before = counters(env)
    const result = await action()
    const after = counters(env)
    const ops = Object.fromEntries(Object.keys(before).map(k => [k, after[k] - before[k]]))
    line('operations.jsonl', { ...key, ops, ...(typeof result === 'number'
      ? { count: result } : { count: 1, durationMs: result.durationMs }) })
    return { result, ops }
  }
  try {
    const login = async username => (await request('A', '/api/staff/login', null, { username, password: env.demo })).data
    const doctor = await login('doctor-a')
    const other = await login('doctor-b')
    const patient = (await request('A', '/api/user/login', null, { demoAccount: 'demo-a' })).data
    assert.ok([doctor.staffId, patient.userId].every(n => Number.isSafeInteger(n) && n > 0))
    const marker = 'R-' + randomUUID().slice(0, 12)
    sql(`INSERT INTO patient_profile(owner_user_id,display_name)
      SELECT id,'${marker}' FROM user_account WHERE id=${patient.userId} AND openid='demo:demo-a'`)
    for (const side of 'AB') {
      const { data } = await request(side, '/api/user/patients', patient.token)
      assert.equal(data.length, 1)
      assert.equal(data[0].displayName, marker, 'API 未读到本轮独立库')
    }
    sql(`UPDATE patient_profile SET display_name='候诊1' WHERE owner_user_id=${patient.userId};
      INSERT INTO patient_profile(owner_user_id,display_name) VALUES ` +
      Array.from({ length: 101 }, (_, i) => `(${patient.userId},'候诊${i + 2}')`).join(','))
    const fixtures = new Map()
    for (const [index, size] of config.sizes.entries()) {
      const slot = seed(sql, patient.userId, doctor.staffId, index + 1, size, false)
      const expected = snapshot(sql, slot)
      assert.equal(expected.view.waiting.length, size)
      assert.equal(expected.view.waiting.at(-1)[3], 2)
      fixtures.set(size, { slot, expected, day: index + 1 })
      line('fixtures.jsonl', { size, slot, doctor: doctor.staffId, clock: clock(index + 1), ...expected })
    }
    for (const key of queuePlan(config)) {
      const { size, side, level, round } = key
      const { slot, expected, day } = fixtures.get(size)
      context = { ...key, slot }
      setClock(clock(day))
      const path = '/api/doctor/slots/' + slot + '/queue'
      await request(side, path, other.token, undefined, 404)
      assert.deepEqual(snapshot(sql, slot), expected)
      redis('DEL', ...keys(slot))
      compareCache(redis, slot, 'A', expected)
      const read = () => request(side, path, doctor.token)
      const baseline = {}
      for (const phase of ['cold', 'hot']) {
        const { result, ops } = await observe({ ...context, phase }, read)
        verifyPath(ops, side, 1, phase === 'cold')
        assert.equal(ops.zadd, ops.rebuilds * size)
        checkView(result.data, expected)
        const fixture = fixtures.get(size)
        // 两个 JVM 的对象字段输出次序可能不同。跨进程按对象比较，数组仍按顺序逐项比较。
        fixture.data ??= result.data
        assert.deepEqual(result.data, fixture.data, '队列字段或顺序不一致')
        baseline.json = JSON.stringify(result.data)
      }
      const cached = compareCache(redis, slot, side, expected)
      const agent = new Agent({ keepAlive: true, maxSockets: level, maxFreeSockets: level })
      try {
        for (const warmup of [true, false]) {
          const window = { ...key, warmup }
          if (!warmup) await metrics(window, 'before')
          const { result, ops } = await observe({ ...context, phase: warmup ? 'warmup' : 'measure' },
            () => readWindow(window, warmup ? config.warmupMs : config.measureMs,
              baseline, doctor.token, path, agent))
          verifyPath(ops, side, result, false, level)
          if (!warmup) await metrics(window, 'after')
        }
      } finally {
        agent.destroy()
      }
      assert.deepEqual(snapshot(sql, slot), expected)
      compareCache(redis, slot, side, expected)
      line('checks.jsonl', { ...context, crossDoctor: 404, version: expected.version,
        responseSha256: digest(fixtures.get(size).data), cached })
      console.log('R1/R2', size, level, round, side)
    }
    let day = 3
    for (const { size, side, level, round } of queuePlan(config)) {
      if (level !== 1) continue
      setClock(clock(++day))
      const slot = seed(sql, patient.userId, doctor.staffId, day, size, true)
      context = { size, side, round, slot }
      const [head, last] = sql(`SELECT MIN(id),MAX(id) FROM appointment WHERE slot_id=${slot}`).split('\t').map(Number)
      const user = '/api/user/appointments/'
      const staff = '/api/doctor/slots/' + slot
      const steps = [
        ['check-in', user + last + '/check-in', patient.token, {}, [last, 'WAITING', size + 1, 1]],
        ['call-next', staff + '/call-next', doctor.token, { requestId: randomUUID() }, [head, 'CALLED', 1, 1]],
        ['miss', '/api/doctor/appointments/' + head + '/miss', doctor.token, { requestId: randomUUID(), round: 1 }, [head, 'MISSED', 1, 1]],
        ['requeue', user + head + '/requeue', patient.token, { requestId: randomUUID(), round: 1 }, [head, 'WAITING', 1, 2]]
      ]
      let version = size
      for (const [phase, path, token, body, expected] of steps) {
        assert.ok(!sampler.interrupted)
        const { result, ops } = await observe({ ...context, phase }, () => request(side, path, token, body))
        assert.deepEqual(ticket(result.data), expected)
        const state = snapshot(sql, slot)
        assert.equal(state.version, ++version)
        assert.equal(ops.rebuilds, Number(side === 'B'))
        assert.equal(ops.locks, 1 + ops.rebuilds)
        assert.equal(ops.versions, 1 + ops.rebuilds)
        assert.equal(ops.evalsha + ops.eval, ops.rebuilds)
        assert.equal(ops.set, ops.rebuilds)
        assert.equal(ops.zadd, side === 'B' ? state.view.waiting.length : 0)
        compareCache(redis, slot, side, state)
        const view = await request(side, staff + '/queue', doctor.token)
        checkView(view.data, state)
        if (phase === 'requeue') {
          assert.deepEqual(state.view.waiting.at(-1), expected)
          assert.equal(state.scores.at(-1), size + 2)
        }
        line('writes.jsonl', { ...context, phase, version, ticket: expected, waiting: state.view.waiting.length,
          tail: state.view.waiting.at(-1), score: state.scores.at(-1), remaining: state.remaining })
      }
      console.log('R3', size, round, side)
    }
    assert.ok(!sampler.interrupted)
    outcome = 'complete'
  } finally {
    sampler.close({ outcome, context })
  }
  await writeSummary(env.out)
}
