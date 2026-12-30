import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

export function config() {
  return readFileSync(new URL('../.env.example',import.meta.url),'utf8')
    .replace(/^([A-Z_]+)=$/gm,(_,key)=>key+'='+randomBytes(24).toString('hex'))
    .replace('DEMO_ENABLED=false','DEMO_ENABLED=true')
}
if (import.meta.main) {
  if (process.argv.length !== 2) throw Error('创建演示配置不接受参数')
  writeFileSync(new URL('../.env',import.meta.url),config(),{flag:'wx',mode:0o600})
  console.log('已创建本地隔离演示配置 .env，员工共用其中的 DEMO_PASSWORD。保留此文件以便重启。')
}
