import assert from 'node:assert/strict'
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createGunzip } from 'node:zlib'

export const results = ['success', 'conflict', 'admission', 'timeout', 'error']

function percentile(sorted, p) {
  return sorted[Math.ceil(sorted.length * p) - 1] ?? null
}

const roundKey = row => JSON.stringify([row.run, row.scenario, row.level, row.round, row.size, row.side])
const windowKey = row => JSON.stringify([roundKey(row), row.warmup, row.batch])

export function *queuePlan(config) {
  for (const size of config.sizes) {
    for (const level of config.levels) {
      for (let round = 1; round <= config.rounds; round++) {
        for (const side of round % 2 ? 'AB' : 'BA') {
          yield { scenario: 'queue', size, level, round, side, batch: null }
        }
      }
    }
  }
}

// 已中止的运行也能复算已收样本，但不能把抢号前几批当作完整一轮。
function checkPlan(directory, byWindow, rounds) {
  const read = name => JSON.parse(readFileSync(join(directory, name), 'utf8'))
  const { run, config } = read('environment.json')
  const status = read('status.json')
  assert.equal(status.run, run, '运行标识不匹配')
  const remaining = new Set(byWindow.keys())
  if (config.sizes) {
    assert.equal(status.outcome, 'complete', '候诊实验未完成，不输出成对统计')
    const expected = []
    for (const key of queuePlan(config)) {
      for (const warmup of [true, false]) {
        const id = windowKey({ run, ...key, warmup })
        expected.push(id)
        const row = byWindow.get(id)?.row
        assert.ok(row?.complete && row.count > 0, '缺少完整候诊窗口')
        assert.ok(Math.abs(row.durationMs - (warmup ? config.warmupMs : config.measureMs)) < 0.01)
      }
    }
    assert.deepEqual([...remaining], expected, '候诊顺序不符')
    return
  }
  for (const scenario of ['read', 'write']) {
    for (const level of config.levels) {
      for (let round = 1; round <= config.rounds; round++) {
        const key = { run, scenario, level, round }
        const entry = rounds.get(roundKey(key))
        const readOnly = scenario === 'read'
        const total = readOnly ? 2 : config.warmupBatches + config.batches
        for (let i = 0; i < total; i++) {
          const warmup = readOnly ? i === 0 : i < config.warmupBatches
          const id = windowKey({ ...key, warmup, batch: readOnly ? null : i })
          const row = byWindow.get(id)?.row
          remaining.delete(id)
          if (!row?.complete) {
            assert.notEqual(status.outcome, 'complete', '已完成的运行缺少完整采样窗口')
            if (entry) entry.complete = false
          } else {
            assert.ok(readOnly ? row.count > 0 : row.count === level, '窗口发出数与负载计划不符')
          }
        }
      }
    }
  }
  assert.equal(remaining.size, 0, '存在计划外窗口')
}

export async function summarize(directory) {
  const windows = readFileSync(join(directory, 'windows.jsonl'), 'utf8').trim().split('\n')
    .filter(Boolean).map(line => JSON.parse(line))
  const byWindow = new Map(windows.map(row => [windowKey(row), { row, count: 0 }]))
  assert.equal(byWindow.size, windows.length, '有重复的采样窗口')
  const rounds = new Map()
  for (const row of windows) {
    if (row.warmup) continue
    assert.ok(row.durationMs > 0 && Number.isFinite(row.durationMs))
    const { run, scenario, level, round } = row
    const key = roundKey(row)
    if (!rounds.has(key)) {
      rounds.set(key, {
        run, scenario, level, round, ...(scenario === 'queue' ? { size: row.size, side: row.side } : {}),
        durationMs: 0, batches: 0,
        prepMs: 0, auditMs: 0, complete: true, anomalies: 0,
        groups: Object.fromEntries(results.map(result => [result, []]))
      })
    }
    const entry = rounds.get(key)
    entry.durationMs += row.durationMs
    entry.prepMs += row.prepMs || 0
    entry.auditMs += row.auditMs || 0
    entry.batches++
    entry.complete &&= row.complete
  }
  if (existsSync(join(directory, 'environment.json'))) checkPlan(directory, byWindow, rounds)
  const source = createReadStream(join(directory, 'samples.jsonl.gz'))
  const decoded = createGunzip()
  source.on('error', error => decoded.destroy(error))
  source.pipe(decoded)
  for await (const line of createInterface({ input: decoded, crlfDelay: Infinity })) {
    const row = JSON.parse(line)
    const window = byWindow.get(windowKey(row))
    assert.ok(window && results.includes(row.result) && Number.isFinite(row.durationMs)
      && row.durationMs >= 0 && typeof row.anomaly === 'boolean', '样本内容或窗口无效')
    window.count++
    if (row.warmup) continue
    const entry = rounds.get(roundKey(row))
    entry.groups[row.result].push(row.durationMs)
    entry.anomalies += Number(row.anomaly)
  }
  for (const { row, count } of byWindow.values()) {
    assert.equal(count, row.count, '请求数与采样窗口不一致')
  }
  return [...rounds.values()].map(entry => {
    let count = 0
    const group = Object.fromEntries(Object.entries(entry.groups).map(([name, times]) => {
      times.sort((left, right) => left - right)
      count += times.length
      return [name, {
        count: times.length, rps: times.length * 1000 / entry.durationMs,
        p50: percentile(times, .50), p95: percentile(times, .95), p99: percentile(times, .99)
      }]
    }))
    return {
      ...entry, count, rps: count * 1000 / entry.durationMs, successRps: group.success.rps,
      anomalyRate: count ? entry.anomalies / count : null, groups: group
    }
  })
}

// 按轮次匹配 A/B，避免把 BA 顺序的轮次算反。基线为零时变化率留空。
export function queuePairs(summary) {
  const pairs = new Map()
  for (const row of summary) {
    const { run, size, level, round, side, complete } = row
    const key = JSON.stringify([run, size, level, round])
    if (!pairs.has(key)) pairs.set(key, { run, size, level, round })
    const pair = pairs.get(key)
    assert.ok(complete && ['A', 'B'].includes(side) && !pair[side], '重复或未完成的候诊组')
    const { p50, p95, p99 } = row.groups.success
    pair[side] = { successRps: row.successRps, p50, p95, p99, anomalyRate: row.anomalyRate }
  }
  const rows = []
  for (const { run, size, level, round, A, B } of pairs.values()) {
    assert.ok(A && B, '同一轮缺少对照组')
    for (const metric of Object.keys(A)) {
      const a = A[metric], b = B[metric]
      const delta = a === null || b === null ? null : b - a
      rows.push([run, size, level, round, metric, a, b, delta, a && delta !== null ? 100 * delta / a : null])
    }
  }
  return rows
}

export async function writeSummary(directory) {
  const summary = await summarize(directory)
  writeFileSync(join(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  const columns = summary[0]?.scenario === 'queue' ? ['size', 'side'] : []
  const header = ['run', 'scenario', ...columns, 'level', 'round', 'complete', 'result', 'count', 'durationMs',
    'groupRps', 'allRps', 'successRps', 'p50Ms', 'p95Ms', 'p99Ms', 'anomalies', 'anomalyRate']
  const rows = summary.flatMap(row => Object.entries(row.groups).map(([result, group]) => [
    row.run, row.scenario, ...columns.map(key => row[key]), row.level, row.round, row.complete, result, group.count, row.durationMs,
    group.rps, row.rps, row.successRps, group.p50, group.p95, group.p99, row.anomalies, row.anomalyRate
  ]))
  writeFileSync(join(directory, 'summary.tsv'), [header, ...rows].map(row => row.join('\t')).join('\n') + '\n')
  if (summary[0]?.scenario === 'queue') {
    const fields = ['run', 'size', 'level', 'round', 'metric', 'A', 'B', 'B-A', 'changePercent']
    writeFileSync(join(directory, 'pairs.tsv'), [fields, ...queuePairs(summary)]
      .map(row => row.map(value => value ?? 'NA').join('\t')).join('\n') + '\n')
  }
  return summary.length
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  assert.equal(process.argv.length, 3, '用法: node scripts/summarize-ch17.mjs <样本目录>')
  const count = await writeSummary(resolve(process.argv[2]))
  console.log(`已复算 ${count} 个实测轮次`)
}
