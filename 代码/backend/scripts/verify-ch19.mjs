import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

if (import.meta.main) {
  process.argv.push('--chapter19')
  import('./run-ch11.mjs')
}

export async function verifyAhead({ out, demo, write, enableCache, cached, offline }) {
  const { browserAhead } = await import('./browser-ch19.mjs')
  const { requireSandbox, db, mysql, staff, patient, setClock, get, post, expect, patientPath,
    doctorPath, see, bookConfirmed, doctorView } = await import('./acceptance.mjs')
  requireSandbox('19')
  assert.equal(db, 'clinic_ch19_k11_s')
  const admin = (await staff('admin')).token
  const doctor = await staff('doctor-a'), other = await staff('doctor-b')
  const a = await patient('demo-a'), b = await patient('demo-b')
  const ok = async response => expect(await response, 200)
  const list = token => ok(get(patientPath, token))
  const detail = (id, token) => ok(get(patientPath + '/' + id, token))
  const check = (id, token) => ok(post(patientPath + '/' + id + '/check-in', token))
  const input = () => ({ requestId: randomUUID(), round: 1 })

  // 只在无浏览器请求、无定时扫描的独立实例上测 app 账号的 SELECT 增量。
  const selects = () => Number(mysql(`SELECT COUNT_STAR FROM performance_schema.events_statements_summary_by_user_by_event_name
    WHERE USER='app' AND EVENT_NAME='statement/sql/select'`))
  async function probe(name, read) {
    const before = selects()
    const result = await read()
    const count = selects() - before
    assert.equal(count, 1)
    const query = mysql(`SELECT REGEXP_REPLACE(h.SQL_TEXT,'[[:space:]]+',' ')
      FROM performance_schema.events_statements_history h JOIN performance_schema.threads t USING(THREAD_ID)
      WHERE t.PROCESSLIST_USER='app' AND h.SQL_TEXT LIKE 'SELECT a.id,%ahead_count%'
      ORDER BY TIMER_START DESC LIMIT 1`)
    assert.match(query, /a.owner_user_id = \d+/)
    assert.equal(query.includes('ORDER BY a.created_at'), Array.isArray(result))
    const plan = mysql('EXPLAIN ' + query).split('\n').find(line => line.includes('\tahead\t'))
    assert.equal(plan?.split('\t')[6], 'idx_queue_head')
    write('S4 ' + name, { rows: Array.isArray(result) ? result.length : 1, selects: count, plan })
  }

  for (const reordering of [false, true]) {
    const date = reordering ? '2035-01-02' : '2035-01-01'
    setClock(date, '08:50:00')
    if (reordering) await enableCache()
    const publish = (doctorId, capacity) => ok(post('/api/admin/slots', admin, { date, doctorId, capacity, period: 'AM' }))
    const slot = (await publish(doctor.staffId, 3)).id
    const noise = (await publish(other.staffId, 1)).id
    const book = async (token, displayName, slotId = slot) => {
      const patientId = (await ok(post('/api/user/patients', token, { displayName }))).id
      return (await ok(bookConfirmed(token, { patientId, slotId, requestId: randomUUID() }))).id
    }
    const A = await book(a, '小禾'), B = await book(b, '小雨'), C = await book(a, '小溪')
    const D = await book(a, '小林', noise)
    const ids = [A, B, C]
    const owner = id => id === B ? b : a
    const doctorSlot = '/api/doctor/slots/' + slot
    const call = () => ok(post(doctorSlot + '/call-next', doctor.token, { requestId: randomUUID() }))
    const reorder = body => ok(post(patientPath + '/' + A + '/requeue', a, body))

    async function audit(label, expected, ended = false) {
      const queue = await ok(get(doctorSlot + '/queue', doctor.token))
      const order = queue.waiting.map(row => row.id)
      const sql = mysql(`SELECT appointment_id,queue_no,round_no,sort_seq,status FROM visit_queue
        WHERE slot_id=${slot} ORDER BY sort_seq,id`).split('\n').map(line => line.split('\t'))
      assert.deepEqual(order, sql.filter(row => row[4] === 'WAITING').map(row => Number(row[0])))
      const lists = [await list(a), await list(b)]
      const counts = []
      for (const id of ids) {
        const row = await detail(id, owner(id))
        const index = order.indexOf(id)
        assert.equal(row.ended, ended)
        assert.equal(row.queue.aheadCount, ended || index < 0 ? null : index)
        assert.deepEqual(Object.keys(row.queue).sort(), ['aheadCount','checkedInAt','number','round','status'])
        assert.deepEqual(lists[Number(id === B)].find(item => item.id === id), row)
        assert.ok(!lists[Number(id !== B)].some(item => item.id === id))
        if (index >= 0) assert.deepEqual(queue.waiting[index], doctorView(row))
        counts.push(row.queue.aheadCount)
      }
      assert.deepEqual(counts, expected)
      write(label, { slot, ids, sql, order, counts, ended })
    }

    assert.equal((await detail(A, a)).queue, null)
    setClock(date, '09:00:00')
    assert.equal((await check(D, a)).queue.aheadCount, 0)
    for (const [index, id] of ids.entries()) {
      const row = await check(id, owner(id))
      assert.equal(row.queue.aheadCount, index)
      assert.deepEqual(await check(id, owner(id)), row)
    }
    await audit('S1 缓存' + (reordering ? '开' : '关'), [0,1,2])
    if (!reordering) {
      for (const [token, status] of [[null,401],[doctor.token,403],[b,404]]) {
        assert.equal(expect(await get(patientPath + '/' + A, token), status), null)
      }
      const rows = await list(b)
      assert.deepEqual(rows.map(r => r.id), [B])
      assert.doesNotMatch(JSON.stringify(rows), /小禾|小溪|小林|sortSeq|sort_seq|waiting|ownerUserId/)
      write('S4 访问限制', [401,403,404])
      await probe('列表 B', () => list(b))
      await probe('列表 A', () => list(a))
      await probe('详情 C', () => detail(C, a))
    } else {
      assert.deepEqual(cached(slot).split(/\s+/).map(Number), ids)
    }

    await browserAhead({ out, demo, date, write, reordering, A, B, slot,
      afterCall: async () => {
        await audit('S2 叫 A', [null,0,1])
        if (!reordering) {
          await ok(see(doctor.token, A))
          await audit('S2 接诊', [null,0,1])
          await ok(post(doctorPath + '/' + A + '/complete', doctor.token))
          await audit('S2 完成', [null,0,1])
          return
        }
        await ok(post(doctorPath + '/' + A + '/miss', doctor.token, input()))
        await audit('S3 过号', [null,0,1])
      },
      returnToQueue: async () => {
        const key = input()
        const row = await reorder(key)
        assert.deepEqual([row.queue.number,row.queue.round,row.queue.aheadCount], [1,2,2])
        assert.deepEqual(await reorder(key), row)
        await audit('S3 重排', [2,0,1])
        assert.deepEqual(cached(slot).split(/\s+/).map(Number), [B,C,A])
      },
      callOffline: async () => {
        await offline()
        assert.equal((await call()).id, B)
        await audit('S5 Redis 离线叫 B', [1,null,0])
      },
      close: async () => {
        setClock(date, '12:00:00')
        await audit('S3 收诊', [null,null,null], true)
        assert.equal(mysql('SELECT closed_at IS NULL FROM clinic_slot WHERE id=' + slot), '1')
        assert.equal((await check(A, a)).queue.aheadCount, null)
      }
    })
  }
}
