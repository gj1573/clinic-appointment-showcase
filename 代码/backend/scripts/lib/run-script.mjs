import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

// 作为主模块运行，保留 import.meta.main、调用方工作目录和逐项参数。
export function runScript(file, ...prefix) {
  const entry = resolve(import.meta.dirname, '..', file)
  const result = spawnSync(process.execPath, [entry, ...prefix, ...process.argv.slice(2)],
    { stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.signal) console.error(file, '异常结束', result.signal)
  process.exitCode = result.status ?? 1
}
