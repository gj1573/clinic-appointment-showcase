import assert from 'node:assert/strict'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { classify, http, loadOptions, readHealth } from './load-ch17.mjs'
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

test('short smoke checks the final drained interval and full mode stops on consecutive bad intervals', () => {
  const smoke = readHealth(loadOptions([]))
  assert.equal(smoke(100, 0), false)
  assert.equal(smoke(100, 1, true), true)
  const full = readHealth(loadOptions(['--mode=full']))
  assert.equal(full(100, 6), false)
  assert.equal(full(100, 5), false)
  assert.equal(full(100, 6), false)
  assert.equal(full(10, 1, true), true)
  assert.equal(readHealth(loadOptions(['--mode=full']))(1, 1, true), true)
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
    writeFileSync(samplesPath, gzipSync(rows([sample(1, true, 2)])))
    await assert.rejects(summarize(dir), /请求数与采样窗口不一致/)
  } finally {
    unlinkSync(windowsPath)
    unlinkSync(samplesPath)
    rmdirSync(dir)
  }
})

test('a missing batch invalidates a completed run and marks an interrupted round incomplete', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'clinic17-partial-'))
  const run = 'partial'
  const key = { run, scenario: 'write', level: 1, round: 1 }
  const writes = [0, 1].map(batch => ({
    ...key, batch, warmup: batch === 0, durationMs: 12, count: 1, complete: true
  }))
  const windows = [...writes.map(row => ({ ...row, scenario: 'read', batch: null })), ...writes]
  const jsonl = rows => rows.map(row => JSON.stringify(row) + '\n').join('')
  const config = loadOptions(['--levels=1', '--batches=2'])
  const status = outcome => writeFileSync(join(dir, 'status.json'), JSON.stringify({ run, outcome }))
  try {
    writeFileSync(join(dir, 'environment.json'), JSON.stringify({ run, config }))
    writeFileSync(join(dir, 'windows.jsonl'), jsonl(windows))
    writeFileSync(join(dir, 'samples.jsonl.gz'), gzipSync(jsonl(windows.map(row => ({
      ...row, result: 'success', anomaly: false
    })))))
    status('failed')
    const [read, round] = await summarize(dir)
    assert.equal(read.complete, true)
    assert.equal(round.complete, false)
    assert.equal(round.count, 1)
    status('complete')
    await assert.rejects(summarize(dir), /缺少完整采样窗口/)
  } finally {
    for (const file of ['environment.json', 'status.json', 'windows.jsonl', 'samples.jsonl.gz']) {
      unlinkSync(join(dir, file))
    }
    rmdirSync(dir)
  }
})
