import assert from 'node:assert/strict'
import { readdirSync,readFileSync } from 'node:fs'
import { schema } from './regression/reschedule/schema.mjs'

if (import.meta.main) {
  process.argv.push('--chapter23')
  import('./run-ch11.mjs')
}

const groups = {
  US1: ['options','submit','selection-web'],
  US2: ['windows-web','startup-web','outcome','races','rollback','interruptions','recovery-web'],
  US3: ['waitlist','offers','waitlist-web'],
  US4: ['history','visits','conflicts','history-web']
}
export async function verifyReschedule(ctx) {
  const {requireSandbox}=await import('./acceptance.mjs')
  requireSandbox('23')
  const ready=async status=>{
    const response=await fetch(process.env.CLINIC_TEST_API+'/ready')
    assert.equal(response.status,status)
    assert.equal(await response.text(),'')
    ctx.log({ready:status})
  }
  await schema({...ctx,ready})
  if(process.argv.includes('--schema')) return
  const story=process.argv.find(s=>s.startsWith('--story='))?.split('=')[1]
  const pauseOnly=process.argv.includes('--pause')
  const tests=story ? groups[story] : pauseOnly ? ['pause'] : [...Object.values(groups).flat(),'pause']
  const files=readdirSync(new URL('./regression/reschedule/',import.meta.url))
  assert.ok(tests.length)
  for(const name of tests) assert.ok(files.includes(name+'.mjs'),'缺少用例 '+name)
  await ctx.previews()
  const {fixtures}=await import('./regression/reschedule/fixtures.mjs')
  const f=await fixtures(ctx)
  const covered=new Set()
  for(const name of tests) {
    const mod=await import('./regression/reschedule/'+name+'.mjs')
    assert.ok((name==='pause' || groups[mod.story]?.includes(name)) && mod.cases.length)
    let timer
    const start=Date.now()
    try {
      console.log('W',name)
      await Promise.race([mod.run(f),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('超时 '+name)),300000)
      })])
      ctx.log({name,cases:mod.cases,elapsed:Date.now()-start})
      mod.cases.forEach(id=>covered.add(id))
    } finally { clearTimeout(timer) }
  }
  if(!story && !pauseOnly){
    assert.deepEqual(covered,new Set(Array.from({length:24},(_,i)=>'W'+(i+1))))
    const sql=readFileSync(new URL('./regression/reschedule/check-ledger.sql',import.meta.url),'utf8')
    const ledger=f.sql(sql).trim().split(/\s+/)
    ctx.log({covered:[...covered],ledger})
    assert.deepEqual(ledger,Array(6).fill('0'))
  }
}
