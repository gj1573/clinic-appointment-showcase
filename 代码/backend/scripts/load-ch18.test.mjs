import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify } from './load-ch17.mjs'
import { queueOptions, verifyPath } from './load-ch18.mjs'
import { queuePairs, queuePlan } from './summarize-ch17.mjs'

test('BA pairs use the disabled baseline and omit division by zero', () => {
  const row = { run: 'test', size: 10, level: 20, round: 2, complete: true, anomalyRate: 0,
    groups: { success: { p50: 1, p95: 2, p99: 3 } } }
  const a = { ...row, side: 'A', successRps: 80 }
  const b = { ...row, side: 'B', successRps: 60 }
  const pairs = queuePairs([b, a])
  assert.deepEqual(pairs[0].slice(4), ['successRps', 80, 60, -20, -25])
  assert.deepEqual(pairs.at(-1).slice(4), ['anomalyRate', 0, 0, 0, null])
  assert.throws(() => queuePairs([a]))
  assert.throws(() => queuePairs([a, b, b]))
})

test('only the isolated targets and paired load plan are allowed', () => {
  for (const arg of ['--api=http://127.0.0.1:8091', '--database=clinic_appointment', '--levels=51',
    '--chapter17', '--rounds=1', '--mode=no', '--measure-ms=0']) {
    assert.throws(() => queueOptions(['--chapter18', arg]))
  }
  const config = queueOptions(['--chapter18', '--mode=full'])
  const plan = [...queuePlan(config)]
  assert.equal(plan.length, 36)
  for (const size of [10, 50, 100]) {
    for (const level of [1, 20]) {
      const rows = plan.filter(row => row.size === size && row.level === level)
      assert.equal(rows.map(row => row.side + row.round).join(' '), 'A1 B1 B2 A2 A3 B3')
    }
  }
})

test('full queue comparison rejects a stale current, wrong order or missing missed row', () => {
  const data = { current: 3, waiting: [4, 1], missed: [2] }
  const check = changes => classify({ status: 200, body: { code: 1, data: { ...data, ...changes } } },
    { scenario: 'queue', baseline: { json: JSON.stringify(data) } })
  assert.equal(check({}).result, 'success')
  for (const change of [{ current: null }, { waiting: [1, 4] }, { missed: [] }]) {
    assert.equal(check(change).reason, 'content_mismatch')
  }
})

test('hot reads require version and ZSet reads without rebuild, disabled side requires zero traffic', () => {
  const hot = { versions: 5, rebuilds: 0, locks: 0, selects: 15, get: 5, zrange: 5,
    set: 0, del: 0, evalsha: 5, eval: 0, zadd: 0, expire: 0 }
  verifyPath(hot, 'B', 5)
  verifyPath({ ...hot, versions: 4 }, 'B', 5, false, 20)
  for (const change of [{ selects: 14 }, { get: 4 }, { zrange: 4 }, { versions: 0 }]) {
    assert.throws(() => verifyPath({ ...hot, ...change }, 'B', 5, false, 20))
  }
  assert.throws(() => verifyPath(hot, 'A', 5))
  for (const change of [{ zrange: 4 }, { locks: 1 }, { rebuilds: 1 }, { versions: 4 }]) {
    assert.throws(() => verifyPath({ ...hot, ...change }, 'B', 5))
  }
})
