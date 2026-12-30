import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import test from 'node:test'

// 即使子任务根本没启动也可能得到非零退出码，必须同时看到目标脚本自己的诊断。
const cases = [
  ['regression/run-regression', 'run-ch11', [], ['C', '--typo'], /未知回归组/],
  ['regression/verify-visit-sync', 'verify-ch12', [], ['--cache', '--push'], /冲突的回归参数/],
  ['regression/verify-reminders', 'verify-ch13', [], ['--web'], /一次只能选择/],
  ['regression/verify-waitlist', 'verify-ch14', [], ['--typo'], /冲突的回归参数/],
  ['regression/verify-offer-delivery', 'verify-ch15', [], ['--typo'], /冲突的回归参数/],
  ['regression/verify-ahead-count', 'verify-ch19', [], ['C'], /冲突的回归参数/],
  ['performance/run-booking-load', 'run-ch11', ['--chapter17'], ['--database=clinic_appointment'], /仅允许第 17 章独立库/],
  ['performance/run-queue-load', 'run-ch11', ['--chapter18'], ['--mode=wrong'], /mode 必须/],
  ['performance/summarize-load', 'summarize-ch17', [], [], /样本目录/],
  ['demo/create-config', 'config-ch11', [], ['--typo'], /创建演示配置不接受参数/],
  ['demo/verify-demo', 'verify-ch16', [], ['--typo'], /演示验收不接受参数/],
  ['demo/verify-upgrade', 'compose-ch11', [], ['--typo'], /升级验收不接受参数/]
]
for (const [entry, original, prefix, args, diagnostic] of cases) {
  test(entry + ' 转发参数并保留失败状态', () => {
    for (const [file, flags] of [[original, prefix], [entry, []]]) {
      const path = resolve(import.meta.dirname, '..', file + '.mjs')
      const result = spawnSync(process.execPath, [path, ...flags, ...args],
        { encoding: 'utf8', timeout: 10000, windowsHide: true })
      assert.ifError(result.error)
      assert.equal(result.status, 1, result.stderr)
      assert.match(result.stderr, diagnostic)
      assert.equal(result.stdout, '')
    }
  })
}
