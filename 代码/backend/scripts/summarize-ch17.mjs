import assert from 'node:assert/strict'
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createGunzip } from 'node:zlib'

export const results = ['success', 'conflict', 'admission', 'timeout', 'error']

function percentile(sorted, p) {
  return sorted[Math.ceil(sorted.length * p) - 1] ?? null
}

const roundKey = row => JSON.stringify([row.run, row.scenario, row.level, row.round])
const windowKey = row => JSON.stringify([roundKey(row), row.warmup, row.batch])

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
        run, scenario, level, round, durationMs: 0, batches: 0,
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

export async function writeSummary(directory) {
  const summary = await summarize(directory)
  writeFileSync(join(directory, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  const header = ['run', 'scenario', 'level', 'round', 'complete', 'result', 'count', 'durationMs',
    'groupRps', 'allRps', 'successRps', 'p50Ms', 'p95Ms', 'p99Ms', 'anomalies', 'anomalyRate']
  const rows = summary.flatMap(row => Object.entries(row.groups).map(([result, group]) => [
    row.run, row.scenario, row.level, row.round, row.complete, result, group.count, row.durationMs,
    group.rps, row.rps, row.successRps, group.p50, group.p95, group.p99, row.anomalies, row.anomalyRate
  ]))
  writeFileSync(join(directory, 'summary.tsv'), [header, ...rows].map(row => row.join('\t')).join('\n') + '\n')
  return summary.length
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  assert.equal(process.argv.length, 3, '用法: node scripts/summarize-ch17.mjs <样本目录>')
  const count = await writeSummary(resolve(process.argv[2]))
  console.log(`已复算 ${count} 个实测轮次`)
}
