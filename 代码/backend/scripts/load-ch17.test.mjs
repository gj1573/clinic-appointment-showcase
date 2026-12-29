import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { classify, http, loadOptions } from './load-ch17.mjs'
import { summarize } from './summarize-ch17.mjs'

test('guards reject unsafe targets and levels before starting services', () => {
  for (const option of [
    '--api=http://192.0.2.1:18617', '--api=http://127.0.0.1:8091',
    '--database=clinic_appointment', '--levels=1,51', '--levels=5,1', '--timeout-ms=0'
  ]) {
    assert.throws(() => loadOptions(['--chapter17', option]))
  }
  assert.deepEqual(loadOptions(['--chapter17', '--mode=full']).levels, [1, 5, 10, 20, 50])
})

test('write results distinguish slot conflicts, rate admission and unrelated failures', () => {
  const classifyWrite = (status, msg, retryAfter) => classify({
    status, retryAfter, body: { code: 0, data: null, msg }
  }, { scenario: 'write' })
  const busy = '挂号请求较多，请稍后重试'
  assert.equal(classifyWrite(409, '该排班已约满或已开始，请重新选择').result, 'conflict')
  assert.equal(classifyWrite(409, '同一请求键不能用于不同的预约').result, 'error')
  assert.deepEqual(classifyWrite(503, busy, '1'), {
    result: 'admission', anomaly: true, reason: 'unexpected_admission_with_limit_off'
  })
  assert.equal(classifyWrite(503, busy, null).result, 'error')
  assert.equal(classifyWrite(503, '其他服务不可用', '1').result, 'error')
})

test('a real loopback request aborted before the body finishes is a timeout', async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.write('{')
  })
  server.listen(18617, '127.0.0.1')
  await once(server, 'listening')
  try {
    const response = await http('/delayed', { timeoutMs: 1000 })
    assert.equal(response.status, 200)
    assert.deepEqual(classify(response, { scenario: 'read' }), {
      result: 'timeout', anomaly: true, reason: 'timeout'
    })
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('summary excludes warmup, counts timeouts and keeps rounds and result groups separate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clinic17-summary-'))
  const windowsPath = join(dir, 'windows.jsonl')
  const samplesPath = join(dir, 'samples.jsonl.gz')
  const key = { run: 'fixture', scenario: 'read', level: 5, batch: null }
  const rows = (array) => array.map(row => JSON.stringify(row)).join('\n') + '\n'
  const window = (round, warmup, count) => ({ ...key, round, warmup, count, durationMs: 1000, complete: true })
  const sample = (round, warmup, durationMs, result = 'success') =>
    ({ ...key, round, warmup, durationMs, result, anomaly: result === 'timeout' })
  writeFileSync(windowsPath, rows([window(1, true, 1), window(1, false, 4), window(2, false, 1)]))
  writeFileSync(samplesPath, gzipSync(rows([
    sample(1, true, 999), sample(1, false, 3), sample(1, false, 1),
    sample(1, false, 2), sample(1, false, 1000, 'timeout'), sample(2, false, 9)
  ])))
  try {
    const [first, second] = await summarize(dir)
    assert.deepEqual(first.groups.success, { count: 3, rps: 3, p50: 2, p95: 3, p99: 3 })
    assert.equal(first.groups.timeout.p99, 1000)
    assert.deepEqual([first.count, first.rps, first.anomalyRate], [4, 4, .25])
    assert.equal(second.groups.success.p50, 9)
  } finally {
    unlinkSync(windowsPath)
    unlinkSync(samplesPath)
    rmdirSync(dir)
  }
})
